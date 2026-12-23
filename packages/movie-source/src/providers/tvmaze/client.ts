import type { NfoMovie, UniqueId } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  TVMAZE_API_ORIGIN,
  TVMAZE_IMAGE_ORIGIN,
  TVMAZE_WEB_ORIGIN,
} from '../../registry/index.ts'
import { hasSufficientCandidateEvidence, isSeasonCompatible, isYearCompatibleForQuery, resolveQuerySeason, scoreTitleMatch, seasonMatchBonus, stripHtmlSummary, toProviderHttpError } from '../matching.ts'
import { filterTrustedImageOriginUrl } from '../shared.ts'

const showSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1),
  url: z.string().nullish(),
  premiered: z.string().nullish(),
  runtime: z.number().positive().nullish(),
  averageRuntime: z.number().positive().nullish(),
  genres: z.array(z.string()).optional(),
  summary: z.string().nullish(),
  rating: z.object({
    average: z.number().nullish(),
  }).nullish(),
  externals: z.object({
    imdb: z.string().nullish(),
  }).nullish(),
  image: z.object({
    original: z.string().nullish(),
    medium: z.string().nullish(),
  }).nullish(),
})

const searchResultSchema = z.array(z.object({
  score: z.number().optional(),
  show: showSchema,
}))

export interface TvMazeClientOptions {
  transport: MovieTransport
}

function pickBestShow(
  items: readonly z.infer<typeof searchResultSchema>[number][],
  query: MediaLookupQuery,
): z.infer<typeof showSchema> | undefined {
  const queryTitles = [query.altTitle, query.title].filter(Boolean)
  let best: { show: z.infer<typeof showSchema>, score: number } | undefined

  for (const { show } of items) {
    if (query.explicitIds?.imdb && show.externals?.imdb?.toLowerCase() === query.explicitIds.imdb.toLowerCase())
      return show
    if (!isSeasonCompatible([show.name], query))
      continue
    if (!isYearCompatibleForQuery(show.premiered, query, [show.name]))
      continue

    const score = scoreTitleMatch([show.name], queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, show.premiered))
      continue
    let finalScore = score + seasonMatchBonus([show.name], query)
    if (query.year !== undefined && show.premiered?.startsWith(String(query.year)))
      finalScore += 15
    if (show.image?.original || show.image?.medium)
      finalScore += 3

    if (!best || finalScore > best.score)
      best = { show, score: finalScore }
  }

  return best && best.score >= 55 ? best.show : undefined
}

function toResult(show: z.infer<typeof showSchema>, query: MediaLookupQuery): MovieSourceResult {
  const uniqueIds: UniqueId[] = [{ type: 'tvmaze', value: String(show.id), default: true }]
  if (show.externals?.imdb)
    uniqueIds.push({ type: 'imdb', value: show.externals.imdb, default: false })

  const posterUrl = filterTrustedImageOriginUrl(show.image?.original ?? show.image?.medium, [TVMAZE_IMAGE_ORIGIN])
  const ratingValue = show.rating?.average
  const season = resolveQuerySeason(query)

  const movie: NfoMovie = {
    kind: 'tvshow',
    uniqueIds,
    title: show.name,
    plot: stripHtmlSummary(show.summary),
    premiered: show.premiered && /^\d{4}-\d{2}-\d{2}$/.test(show.premiered) ? show.premiered : undefined,
    year: show.premiered?.slice(0, 4) || undefined,
    ...(season !== undefined ? { season } : {}),
    runtime: show.averageRuntime ?? show.runtime ?? undefined,
    ratings: ratingValue && ratingValue > 0
      ? [{ name: 'TVmaze', value: Number(ratingValue.toFixed(1)), max: 10, default: true }]
      : undefined,
    genres: show.genres?.length ? show.genres.map(name => ({ name })) : undefined,
    art: posterUrl ? { poster: { url: posterUrl } } : undefined,
  }

  return {
    movie,
    provider: {
      id: 'TVmaze',
      name: 'TVmaze',
      baseUrl: TVMAZE_WEB_ORIGIN,
      detailUrl: show.url || `${TVMAZE_WEB_ORIGIN}/shows/${show.id}`,
    },
    sources: ['TVmaze'],
  }
}

export async function findTvMazeShow(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: TvMazeClientOptions,
): Promise<MovieSourceResult | undefined> {
  if (query.category !== 'tv_episode')
    return undefined
  const keywords = [query.altTitle?.trim(), query.title.trim()].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index)
  if (!keywords.length)
    return undefined

  for (const keyword of keywords) {
    const response = await options.transport(`${TVMAZE_API_ORIGIN}/search/shows?q=${encodeURIComponent(keyword)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    if (!response.ok)
      throw toProviderHttpError('TVmaze', response)

    const raw = await response.json().catch(() => null)
    const parsed = searchResultSchema.safeParse(raw)
    if (!parsed.success || !parsed.data.length)
      continue

    const matched = pickBestShow(parsed.data, query)
    if (matched)
      return toResult(matched, query)
  }
  return undefined
}

export function createTvMazeClient(options: TvMazeClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findTvMazeShow(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'TVmaze',
    baseUrl: TVMAZE_API_ORIGIN,
    lookup,
    findMedia,
  }
}
