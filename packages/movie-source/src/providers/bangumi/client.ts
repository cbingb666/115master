import type { NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  BANGUMI_API_ORIGIN,
  BANGUMI_IMAGE_ORIGIN,
  BANGUMI_WEB_ORIGIN,
} from '../../registry/index.ts'
import {
  hasSufficientCandidateEvidence,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  resolveQuerySeason,
  scoreTitleMatch,
  seasonMatchBonus,
  toProviderHttpError,
} from '../matching.ts'
import { filterTrustedImageOriginUrl } from '../shared.ts'

export const DEFAULT_BANGUMI_USER_AGENT = 'MovieSourceScraper/1.0'

const subjectSchema = z.object({
  id: z.number().int().positive(),
  type: z.number().int().optional(),
  name: z.string().trim().min(1),
  name_cn: z.string().nullish(),
  summary: z.string().nullish(),
  date: z.string().nullish(),
  eps: z.number().int().positive().nullish(),
  total_episodes: z.number().int().positive().nullish(),
  score: z.number().nullish(),
  rating: z.object({
    score: z.number().nullish(),
    total: z.number().nullish(),
  }).nullish(),
  images: z.object({
    large: z.string().nullish(),
    common: z.string().nullish(),
    medium: z.string().nullish(),
  }).nullish(),
  image: z.string().nullish(),
  tags: z.array(z.object({ name: z.string().trim().min(1) })).optional(),
})

const searchResponseSchema = z.object({
  data: z.array(z.unknown()),
})

export interface BangumiClientOptions {
  transport: MovieTransport
  userAgent?: string
}

function pickBestSubject(
  items: readonly z.infer<typeof subjectSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof subjectSchema> | undefined {
  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  let best: { item: z.infer<typeof subjectSchema>, score: number } | undefined

  for (const item of items) {
    if (!isSeasonCompatible([item.name_cn, item.name], query))
      continue
    if (!isYearCompatibleForQuery(item.date, query, [item.name_cn, item.name]))
      continue
    if (query.category !== 'movie' && query.episode !== undefined) {
      const totalEpisodes = item.total_episodes ?? item.eps
      if (totalEpisodes !== undefined && totalEpisodes !== null && query.episode > totalEpisodes)
        continue
    }

    const score = scoreTitleMatch([item.name_cn, item.name], queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, item.date))
      continue

    let finalScore = score + seasonMatchBonus([item.name_cn, item.name], query)
    if (query.category === 'anime' && item.type === 2)
      finalScore += 10
    if (query.category !== 'anime' && item.type === 6)
      finalScore += 10
    if (query.year !== undefined && item.date?.startsWith(String(query.year)))
      finalScore += 15

    if (!best || finalScore > best.score)
      best = { item, score: finalScore }
  }

  return best && best.score >= 55 ? best.item : undefined
}

function toResult(item: z.infer<typeof subjectSchema>, category: MediaLookupQuery['category'], query: MediaLookupQuery): MovieSourceResult {
  const rawCover = item.images?.large ?? item.images?.common ?? item.images?.medium ?? item.image
  const coverUrl = filterTrustedImageOriginUrl(rawCover, [BANGUMI_IMAGE_ORIGIN])
  const scoreValue = item.rating?.score ?? item.score
  const title = item.name_cn?.trim() || item.name
  const originalTitle = item.name !== title ? item.name : undefined
  const premiered = item.date && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : undefined
  const year = item.date?.slice(0, 4)
  const season = category === 'movie' ? undefined : resolveQuerySeason(query)

  const movie: NfoMovie = {
    kind: category === 'movie' ? 'movie' : 'tvshow',
    uniqueIds: [{ type: 'bangumi', value: String(item.id), default: true }],
    title,
    originalTitle,
    plot: item.summary?.trim() || undefined,
    premiered,
    year: year && /^\d{4}$/.test(year) ? year : undefined,
    ...(season !== undefined ? { season } : {}),
    ratings: scoreValue && scoreValue > 0
      ? [{
          name: 'Bangumi',
          value: Number(scoreValue.toFixed(1)),
          max: 10,
          votes: item.rating?.total ?? undefined,
          default: true,
        }]
      : undefined,
    tags: item.tags?.length ? item.tags.slice(0, 10).map(tag => ({ name: tag.name })) : undefined,
    art: coverUrl ? { poster: { url: coverUrl } } : undefined,
  }

  return {
    movie,
    provider: {
      id: 'Bangumi',
      name: 'Bangumi',
      baseUrl: BANGUMI_WEB_ORIGIN,
      detailUrl: `${BANGUMI_WEB_ORIGIN}/subject/${item.id}`,
    },
    sources: ['Bangumi'],
  }
}

export async function findBangumiMedia(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: BangumiClientOptions,
): Promise<MovieSourceResult | undefined> {
  const id = query.category === 'anime' ? query.animeIds?.bangumi : undefined
  if (id && /^[1-9]\d{0,9}$/.test(id)) {
    const response = await options.transport(`${BANGUMI_API_ORIGIN}/v0/subjects/${id}`, {
      headers: { 'Accept': 'application/json', 'User-Agent': options.userAgent ?? DEFAULT_BANGUMI_USER_AGENT },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()
    if (response.status === 404)
      return undefined
    if (!response.ok)
      throw toProviderHttpError('Bangumi', response)
    const detail = subjectSchema.safeParse(await response.json().catch(() => null))
    return detail.success && detail.data.id === Number(id) && detail.data.type === 2
      ? toResult(detail.data, query.category, query)
      : undefined
  }
  const keywords = [query.title.trim(), query.altTitle?.trim()].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index)
  if (!keywords.length)
    return undefined

  const filterTypes = query.category === 'anime' ? [2] : [6, 2]
  for (const keyword of keywords) {
    const response = await options.transport(`${BANGUMI_API_ORIGIN}/v0/search/subjects?limit=5`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': options.userAgent ?? DEFAULT_BANGUMI_USER_AGENT,
      },
      body: JSON.stringify({
        keyword,
        sort: 'match',
        filter: {
          type: filterTypes,
        },
      }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    if (!response.ok)
      throw toProviderHttpError('Bangumi', response)

    const raw = await response.json().catch(() => null)
    const parsed = searchResponseSchema.safeParse(raw)
    if (!parsed.success || !parsed.data.data.length)
      continue

    const subjects = parsed.data.data
      .map(item => subjectSchema.safeParse(item))
      .filter(result => result.success)
      .map(result => result.data)
    if (!subjects.length)
      continue

    const matched = pickBestSubject(subjects, query)
    if (matched)
      return toResult(matched, query.category, query)
  }
  return undefined
}

export function createBangumiClient(options: BangumiClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findBangumiMedia(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'Bangumi',
    baseUrl: BANGUMI_API_ORIGIN,
    lookup,
    findMedia,
  }
}
