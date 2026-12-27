import type { NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  IMDB_IMAGE_ORIGINS,
  IMDB_SUGGEST_ORIGIN,
  IMDB_WEB_ORIGIN,
} from '../../registry/index.ts'
import {
  hasSufficientCandidateEvidence,
  isLowInformationTitle,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  normalizeTitleForMatch,
  resolveQuerySeason,
  scoreTitleMatch,
  seasonMatchBonus,
  toProviderHttpError,
} from '../matching.ts'
import { filterTrustedImageOriginUrl } from '../shared.ts'

const suggestionItemSchema = z.object({
  id: z.string().trim().min(1),
  l: z.string().trim().min(1),
  q: z.string().nullish(),
  qid: z.string().nullish(),
  y: z.number().int().nullish(),
  s: z.string().nullish(),
  i: z.object({
    imageUrl: z.string().nullish(),
  }).nullish(),
})

const suggestionResponseSchema = z.object({
  d: z.array(suggestionItemSchema).optional(),
})

export interface ImdbClientOptions {
  transport: MovieTransport
}

function resizeImdbPosterUrl(raw: string | null | undefined): string | undefined {
  if (!raw?.trim())
    return undefined
  const resized = raw.trim().replace(/\._V1_\.(jpg|jpeg|png|webp)$/i, '._V1_UX500_.$1')
  return filterTrustedImageOriginUrl(resized, IMDB_IMAGE_ORIGINS)
}

function resolveSuggestionBucket(keyword: string): string {
  const first = keyword.trim().toLowerCase()[0]
  return first && /^[a-z0-9]$/.test(first) ? first : 'x'
}

function isTvQid(qid: string | null | undefined): boolean {
  if (!qid)
    return false
  return /tv|series|mini/i.test(qid)
}

function pickBestSuggestion(
  items: readonly z.infer<typeof suggestionItemSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof suggestionItemSchema> | undefined {
  const titleItems = items.filter(item => /^tt\d+$/.test(item.id))
  if (!titleItems.length)
    return undefined

  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const expectTv = query.category !== 'movie'
  let best: { item: z.infer<typeof suggestionItemSchema>, score: number } | undefined

  for (const item of titleItems) {
    if (query.explicitIds?.imdb && item.id.toLowerCase() === query.explicitIds.imdb.toLowerCase())
      return item
    if (!isYearCompatibleForQuery(item.y, query, [item.l]))
      continue

    const tv = isTvQid(item.qid)
    if (query.category === 'movie' && tv)
      continue
    if (expectTv && item.qid && !tv)
      continue
    if (expectTv && !isSeasonCompatible([item.l], query))
      continue

    let score = scoreTitleMatch([item.l], queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, item.y))
      continue

    score += seasonMatchBonus([item.l], query)
    if (query.year !== undefined && item.y === query.year)
      score += 15
    if (item.i?.imageUrl)
      score += 4

    if (!best || score > best.score)
      best = { item, score }
  }

  return best && best.score >= 55 ? best.item : undefined
}

function yearFallbackKeyword(query: MediaLookupQuery, keywords: readonly string[]): string | undefined {
  const year = query.year
  if (query.category !== 'movie' || query.explicitIds
    || year === undefined || !Number.isInteger(year) || year < 1900 || year > 2099) {
    return undefined
  }
  const title = keywords.find(value => !isLowInformationTitle(value) && !/\b(?:19|20)\d{2}\s*[)\]]?$/.test(value))
  if (!title)
    return undefined
  const enriched = `${title} ${year}`
  if (keywords.some(value => normalizeTitleForMatch(value) === normalizeTitleForMatch(enriched)))
    return undefined
  return enriched
}

function pickYearFallback(
  items: readonly z.infer<typeof suggestionItemSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof suggestionItemSchema> | undefined {
  const matches = new Map(items
    .filter(item => /^tt\d+$/.test(item.id) && item.qid === 'movie' && item.y === query.year
      && scoreTitleMatch([item.l], [query.title, query.altTitle]) === 100)
    .map(item => [item.id, item]))
  return matches.size === 1 ? matches.values().next().value : undefined
}

function toResult(item: z.infer<typeof suggestionItemSchema>, query: MediaLookupQuery): MovieSourceResult {
  const posterUrl = resizeImdbPosterUrl(item.i?.imageUrl)
  const actors = item.s
    ?.split(',')
    .map(name => name.trim())
    .filter(Boolean)
    .map((name, index) => ({ name, order: index }))
  const tv = isTvQid(item.qid) || query.category !== 'movie'
  const season = tv ? resolveQuerySeason(query) : undefined

  const movie: NfoMovie = {
    kind: isTvQid(item.qid) ? 'tvshow' : 'movie',
    uniqueIds: [{ type: 'imdb', value: item.id, default: true }],
    title: item.l,
    year: item.y ? String(item.y) : undefined,
    ...(season !== undefined ? { season } : {}),
    actors: actors?.length ? actors : undefined,
    art: posterUrl ? { poster: { url: posterUrl } } : undefined,
  }

  return {
    movie,
    provider: {
      id: 'IMDb',
      name: 'IMDb',
      baseUrl: IMDB_WEB_ORIGIN,
      detailUrl: `${IMDB_WEB_ORIGIN}/title/${item.id}/`,
    },
    sources: ['IMDb'],
  }
}

export async function findImdbMedia(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: ImdbClientOptions,
  yearFallback = false,
): Promise<MovieSourceResult | undefined> {
  const keywords = query.explicitIds?.imdb
    ? [query.explicitIds.imdb]
    : [query.altTitle?.trim(), query.title.trim()].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index)
  if (!keywords.length)
    return undefined

  const enriched = yearFallback ? yearFallbackKeyword(query, keywords) : undefined
  let primaryUnavailable = false
  for (const keyword of enriched ? [...keywords, enriched] : keywords) {
    signal.throwIfAborted()
    const supplemental = keyword === enriched
    if (supplemental && primaryUnavailable)
      break
    const bucket = resolveSuggestionBucket(keyword)
    const url = `${IMDB_SUGGEST_ORIGIN}/suggestion/${bucket}/${encodeURIComponent(keyword)}.json`
    const response = await options.transport(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    if (response.status === 404)
      continue
    if (!response.ok)
      throw toProviderHttpError('IMDb', response, { challengeStatuses: [403] })

    const raw = await response.json().catch(() => null)
    signal.throwIfAborted()
    const parsed = suggestionResponseSchema.safeParse(raw)
    if (!parsed.success) {
      primaryUnavailable = true
      continue
    }
    if (!parsed.data.d?.length)
      continue

    const matched = supplemental ? pickYearFallback(parsed.data.d, query) : pickBestSuggestion(parsed.data.d, query)
    if (matched)
      return toResult(matched, query)
  }
  return undefined
}

export function createImdbClient(options: ImdbClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findImdbMedia(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findImdbMedia(query.media, lookupOptions.signal, options, query.imdbYearFallback)
  }

  return {
    id: 'IMDb',
    baseUrl: IMDB_SUGGEST_ORIGIN,
    lookup,
    findMedia,
  }
}
