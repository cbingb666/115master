import type { Actor, NfoMovie, UniqueId } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  CINEMETA_API_ORIGIN,
  CINEMETA_IMAGE_ORIGIN,
  CINEMETA_WEB_ORIGIN,
  IMDB_WEB_ORIGIN,
} from '../../registry/index.ts'
import {
  extractSequelNumber,
  hasSufficientTitleEvidence,
  isLowInformationQuery,
  scoreTitleMatch,
  stripHtmlSummary,
  toProviderHttpError,
} from '../matching.ts'
import { filterTrustedImageOriginUrl, parsePremiered, parseRuntime } from '../shared.ts'

type CinemetaMediaType = 'movie' | 'series'

const searchItemSchema = z.object({
  id: z.string().trim().min(1),
  type: z.string().nullish(),
  name: z.string().trim().min(1),
  releaseInfo: z.union([z.string(), z.number()]).nullish(),
  poster: z.string().nullish(),
  background: z.string().nullish(),
})

const searchResponseSchema = z.object({
  metas: z.array(z.unknown()).nullish(),
})

const metaSchema = z.object({
  imdb_id: z.string().trim().nullish(),
  id: z.string().trim().nullish(),
  type: z.string().trim().nullish(),
  name: z.string().trim().min(1),
  description: z.string().nullish(),
  cast: z.array(z.string()).optional(),
  director: z.array(z.string()).optional(),
  writer: z.array(z.string()).optional(),
  genre: z.array(z.string()).optional(),
  genres: z.array(z.string()).optional(),
  country: z.string().nullish(),
  imdbRating: z.union([z.string(), z.number()]).nullish(),
  released: z.string().nullish(),
  year: z.union([z.string(), z.number()]).nullish(),
  runtime: z.string().nullish(),
  poster: z.string().nullish(),
  background: z.string().nullish(),
  moviedb_id: z.union([z.number(), z.string()]).nullish(),
  tvdb_id: z.union([z.number(), z.string()]).nullish(),
})

const videoSchema = z.object({
  name: z.string().nullish(),
  season: z.number().int().nullish(),
  number: z.number().int().nullish(),
  overview: z.string().nullish(),
})

const metaResponseSchema = z.object({
  meta: metaSchema.extend({
    videos: z.array(videoSchema).optional(),
  }).nullish(),
})

export interface CinemetaClientOptions {
  transport: MovieTransport
}

function extractYear(raw: string | number | null | undefined): number | undefined {
  if (typeof raw === 'number')
    return Number.isInteger(raw) && raw >= 1900 && raw <= 2099 ? raw : undefined
  const match = raw?.match(/\b(19\d{2}|20\d{2})\b/)
  return match ? Number(match[1]) : undefined
}

function parseRating(raw: string | number | null | undefined): number | undefined {
  const value = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(value) && value > 0 && value <= 10 ? value : undefined
}

function upgradePosterUrl(raw: string | null | undefined): string | undefined {
  if (!raw?.trim())
    return undefined
  return raw.trim().replace(/(\/poster\/)(?:small|medium)(?=\/)/, '$1large')
}

function trimStrings(items: readonly string[] | undefined): string[] {
  return [...new Set((items ?? []).map(item => item.trim()).filter(Boolean))]
}

function hasRequestedSeason(
  meta: NonNullable<z.infer<typeof metaResponseSchema>['meta']>,
  query: MediaLookupQuery,
): boolean {
  if (query.season === undefined || meta.videos === undefined)
    return true
  return meta.videos.some(video => video.season === query.season)
}

function pickBestSearchItem(
  items: readonly z.infer<typeof searchItemSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof searchItemSchema> | undefined {
  const queryTitles = [query.title, query.altTitle].map(title => title?.trim()).filter((title): title is string => Boolean(title))
  if (!queryTitles.length)
    return undefined

  const hasAsciiQuery = queryTitles.some(title => /[a-z]/i.test(title))
  const lowInformation = isLowInformationQuery(query)
  const querySequel = queryTitles.map(title => extractSequelNumber(title)).find(sequel => sequel !== undefined)
  let best: { item: z.infer<typeof searchItemSchema>, score: number } | undefined

  for (const [index, item] of items.entries()) {
    if (!/^tt\d+$/i.test(item.id))
      continue
    if (query.explicitIds?.imdb && item.id.toLowerCase() === query.explicitIds.imdb.toLowerCase())
      return item
    const candidateYear = extractYear(item.releaseInfo)
    if (query.year !== undefined && candidateYear !== query.year)
      continue

    let score = scoreTitleMatch([item.name], queryTitles)
    // 中文查询命中时 Cinemeta 返回英文主标题：无英文副标题且非低信息量查询时，仅当查询带年份且候选年份与查询年份一致才允许采纳首位候选
    if (score === 0 && !lowInformation && !hasAsciiQuery && index === 0) {
      const candidateSequel = extractSequelNumber(item.name)
      if ((querySequel !== undefined && candidateSequel !== querySequel) || (querySequel === undefined && candidateSequel !== undefined))
        continue
      if (query.year === undefined || candidateYear !== query.year)
        continue
      score = 70
    }
    if (!hasSufficientTitleEvidence(score, query))
      continue

    if (query.year !== undefined && extractYear(item.releaseInfo) === query.year)
      score += 15
    if (item.poster)
      score += 3

    if (!best || score > best.score)
      best = { item, score }
  }

  return best && best.score >= 55 ? best.item : undefined
}

function toResult(
  meta: NonNullable<z.infer<typeof metaResponseSchema>['meta']>,
  query: MediaLookupQuery,
  fallbackImdbId?: string,
  searchYear?: number,
): MovieSourceResult | undefined {
  const rawImdbId = meta.imdb_id?.trim() || meta.id?.trim() || fallbackImdbId?.trim()
  if (!rawImdbId || !/^tt\d+$/i.test(rawImdbId))
    return undefined

  const year = searchYear ?? extractYear(meta.released) ?? extractYear(meta.year)
  if (query.year !== undefined && year !== query.year)
    return undefined

  const uniqueIds: UniqueId[] = [{ type: 'imdb', value: rawImdbId, default: true }]
  if (meta.moviedb_id !== undefined && meta.moviedb_id !== null && /^\d+$/.test(String(meta.moviedb_id)))
    uniqueIds.push({ type: 'tmdb', value: String(meta.moviedb_id), default: false })
  if (meta.tvdb_id !== undefined && meta.tvdb_id !== null && /^\d+$/.test(String(meta.tvdb_id)))
    uniqueIds.push({ type: 'tvdb', value: String(meta.tvdb_id), default: false })

  const posterUrl = filterTrustedImageOriginUrl(upgradePosterUrl(meta.poster) ?? undefined, [CINEMETA_IMAGE_ORIGIN])
  const backgroundUrl = filterTrustedImageOriginUrl(meta.background ?? undefined, [CINEMETA_IMAGE_ORIGIN])
  const ratingValue = parseRating(meta.imdbRating)
  const genres = trimStrings(meta.genre ?? meta.genres).map(name => ({ name }))
  const directors = trimStrings(meta.director).map(name => ({ name }))
  const writers = trimStrings(meta.writer).map(name => ({ name }))
  const actors: Actor[] = trimStrings(meta.cast).map((name, order) => ({ name, order }))
  const countries = meta.country?.split(',').map(item => item.trim()).filter(Boolean)
  const premieredDate = parsePremiered(meta.released?.slice(0, 10))
  const premiered = premieredDate && (year === undefined || premieredDate.startsWith(String(year))) ? premieredDate : undefined
  const runtime = parseRuntime(meta.runtime ?? undefined)

  const movie: NfoMovie = {
    kind: query.category === 'movie' ? 'movie' : 'tvshow',
    uniqueIds,
    title: meta.name.trim(),
    plot: stripHtmlSummary(meta.description),
    premiered,
    year: year ? String(year) : undefined,
    runtime,
    ratings: ratingValue
      ? [{
          name: 'IMDb',
          value: Number(ratingValue.toFixed(1)),
          max: 10,
          default: true,
        }]
      : undefined,
    genres: genres.length ? genres : undefined,
    directors: directors.length ? directors : undefined,
    writers: writers.length ? writers : undefined,
    actors: actors.length ? actors : undefined,
    countries: countries?.length ? countries : undefined,
    art: (posterUrl || backgroundUrl)
      ? {
          poster: posterUrl ? { url: posterUrl } : undefined,
          landscape: backgroundUrl ? { url: backgroundUrl } : undefined,
          fanart: backgroundUrl ? [{ url: backgroundUrl }] : undefined,
        }
      : undefined,
  }

  return {
    movie,
    provider: {
      id: 'Cinemeta',
      name: 'Cinemeta',
      baseUrl: CINEMETA_WEB_ORIGIN,
      detailUrl: `${IMDB_WEB_ORIGIN}/title/${rawImdbId}/`,
    },
    sources: ['Cinemeta'],
  }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted)
    return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  const raw = await withAbort(response.json(), signal).catch(() => null)
  signal.throwIfAborted()
  return raw
}

async function fetchResponse(
  url: string,
  signal: AbortSignal,
  options: CinemetaClientOptions,
): Promise<Response> {
  signal.throwIfAborted()
  const response = await withAbort(options.transport(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
    signal,
  }), signal)
  signal.throwIfAborted()
  return response
}

async function fetchSearchItems(
  keyword: string,
  type: CinemetaMediaType,
  signal: AbortSignal,
  options: CinemetaClientOptions,
): Promise<z.infer<typeof searchItemSchema>[]> {
  const response = await fetchResponse(
    `${CINEMETA_API_ORIGIN}/catalog/${type}/top/search=${encodeURIComponent(keyword)}.json`,
    signal,
    options,
  )

  if (response.status === 404)
    return []
  if (!response.ok)
    throw toProviderHttpError('Cinemeta', response, { sourceId: 'Cinemeta' })

  const raw = await readJson(response, signal)
  const parsed = searchResponseSchema.safeParse(raw)
  if (!parsed.success)
    return []
  return (parsed.data.metas ?? []).flatMap((item) => {
    const result = searchItemSchema.safeParse(item)
    return result.success ? [result.data] : []
  })
}

async function fetchMeta(
  imdbId: string,
  type: CinemetaMediaType,
  signal: AbortSignal,
  options: CinemetaClientOptions,
): Promise<NonNullable<z.infer<typeof metaResponseSchema>['meta']> | undefined> {
  const response = await fetchResponse(
    `${CINEMETA_API_ORIGIN}/meta/${type}/${encodeURIComponent(imdbId)}.json`,
    signal,
    options,
  )

  if (response.status === 404)
    return undefined
  if (!response.ok)
    throw toProviderHttpError('Cinemeta', response, { sourceId: 'Cinemeta' })

  const raw = await readJson(response, signal)
  const parsed = metaResponseSchema.safeParse(raw)
  return parsed.success ? parsed.data.meta ?? undefined : undefined
}

export async function findCinemetaMedia(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: CinemetaClientOptions,
): Promise<MovieSourceResult | undefined> {
  if (query.category !== 'movie' && query.category !== 'tv_episode')
    return undefined
  signal.throwIfAborted()
  const type: CinemetaMediaType = query.category === 'movie' ? 'movie' : 'series'

  const explicitImdb = query.explicitIds?.imdb?.trim().toLowerCase()
  if (explicitImdb && /^tt\d+$/.test(explicitImdb)) {
    const meta = await fetchMeta(explicitImdb, type, signal, options)
    return meta && hasRequestedSeason(meta, query) ? toResult(meta, query, explicitImdb) : undefined
  }

  const primary = query.title.trim()
  const alt = query.altTitle?.trim()
  const keywords = [primary, ...(alt && alt.toLowerCase() !== primary.toLowerCase() ? [alt] : [])].filter(Boolean)
  if (!keywords.length)
    return undefined

  for (const keyword of keywords) {
    signal.throwIfAborted()
    const items = await fetchSearchItems(keyword, type, signal, options)
    const matched = pickBestSearchItem(items, query)
    if (!matched)
      continue
    const meta = await fetchMeta(matched.id, type, signal, options)
    if (!meta || !hasRequestedSeason(meta, query))
      continue
    const result = toResult(meta, query, matched.id, extractYear(matched.releaseInfo))
    if (result)
      return result
  }
  return undefined
}

export function createCinemetaClient(options: CinemetaClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findCinemetaMedia(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'Cinemeta',
    baseUrl: CINEMETA_API_ORIGIN,
    lookup,
    findMedia,
  }
}
