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
  hasSequelMismatch,
  hasSufficientCandidateEvidence,
  isLowInformationQuery,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  LOW_INFORMATION_TITLE_MIN_SCORE,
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

const DERIVATIVE_SUGGESTION_PATTERN = /\b(?:making of|behind the scenes|featurettes?|documentary|specials?|bloopers?|outtakes?|cast interviews?|trailers?|teasers?|previews?|recaps?|reactions?|extras?|bonus)\b|幕后|特辑|花絮|纪录片|制作特辑|番外|特别篇|预告|解说/i

function pickBestSuggestion(
  items: readonly z.infer<typeof suggestionItemSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof suggestionItemSchema> | undefined {
  const titleItems = items.filter(item => /^tt\d+$/.test(item.id))
  if (!titleItems.length)
    return undefined

  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const hasAsciiQuery = queryTitles.some(text => text && /[a-z]/i.test(text))
  const lowInformation = isLowInformationQuery(query)
  const expectTv = query.category !== 'movie'
  let best: { item: z.infer<typeof suggestionItemSchema>, score: number } | undefined
  let expectedTypeTopIndex: number | undefined

  for (const [index, item] of titleItems.entries()) {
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
    const matchesExpectedType = expectTv ? tv : !tv
    if (matchesExpectedType)
      expectedTypeTopIndex ??= index

    let score = scoreTitleMatch([item.l], queryTitles)
    let crossLanguageFallback = false
    if (lowInformation) {
      // 低信息量/泛化片名只能由候选标题精确命中，禁用排首位兜底与模糊包含
      if (score < LOW_INFORMATION_TITLE_MIN_SCORE)
        continue
    }
    else if (score === 0) {
      // 有年份时允许任意脚本查询命中首位同类型同年候选；无年份仅保留非 ASCII 查询的安全兜底
      if (index !== expectedTypeTopIndex || !matchesExpectedType)
        continue
      if (DERIVATIVE_SUGGESTION_PATTERN.test(item.l) || hasSequelMismatch([item.l], queryTitles))
        continue
      if (query.year !== undefined) {
        if (item.y !== query.year)
          continue
        score = 70
      }
      else {
        if (hasAsciiQuery)
          continue
        score = 58
      }
      crossLanguageFallback = true
    }
    if (!crossLanguageFallback && !hasSufficientCandidateEvidence(score, query, item.y))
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
): Promise<MovieSourceResult | undefined> {
  const keywords = query.explicitIds?.imdb
    ? [query.explicitIds.imdb]
    : [query.altTitle?.trim(), query.title.trim()].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index)
  if (!keywords.length)
    return undefined

  for (const keyword of keywords) {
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
    const parsed = suggestionResponseSchema.safeParse(raw)
    if (!parsed.success || !parsed.data.d?.length)
      continue

    const matched = pickBestSuggestion(parsed.data.d, query)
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
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'IMDb',
    baseUrl: IMDB_SUGGEST_ORIGIN,
    lookup,
    findMedia,
  }
}
