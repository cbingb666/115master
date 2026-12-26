import type { NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  ANILIST_API_ORIGIN,
  ANILIST_IMAGE_ORIGIN,
  ANILIST_WEB_ORIGIN,
} from '../../registry/index.ts'
import {
  hasSufficientCandidateEvidence,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  resolveQuerySeason,
  scoreTitleMatch,
  seasonMatchBonus,
  stripHtmlSummary,
  toProviderHttpError,
} from '../matching.ts'
import { filterTrustedImageOriginUrl } from '../shared.ts'

const ANILIST_SEARCH_QUERY = `
query SearchAnime($search: String, $id: Int) {
  Page(perPage: 5) {
    media(search: $search, id: $id, type: ANIME, sort: SEARCH_MATCH) {
      id
      format
      title {
        romaji
        english
        native
      }
      startDate {
        year
        month
        day
      }
      episodes
      duration
      averageScore
      description(asHtml: false)
      genres
      coverImage {
        extraLarge
        large
      }
      bannerImage
      siteUrl
    }
  }
}
`

const mediaSchema = z.object({
  id: z.number().int().positive(),
  format: z.string().nullish(),
  title: z.object({
    romaji: z.string().nullish(),
    english: z.string().nullish(),
    native: z.string().nullish(),
  }),
  startDate: z.object({
    year: z.number().int().nullish(),
    month: z.number().int().nullish(),
    day: z.number().int().nullish(),
  }).nullish(),
  episodes: z.number().int().positive().nullish(),
  duration: z.number().int().positive().nullish(),
  averageScore: z.number().min(0).max(100).nullish(),
  description: z.string().nullish(),
  genres: z.array(z.string()).nullish(),
  coverImage: z.object({
    extraLarge: z.string().nullish(),
    large: z.string().nullish(),
  }).nullish(),
  bannerImage: z.string().nullish(),
  siteUrl: z.string().nullish(),
})

const responseSchema = z.object({
  data: z.object({
    Page: z.object({
      media: z.array(mediaSchema),
    }).nullish(),
  }).nullish(),
})

export interface AniListRateLimitInfo {
  limit?: number
  remaining?: number
  resetAt?: number
}

export interface AniListClientOptions {
  transport: MovieTransport
  /** 响应限流头回调，便于外部调度器动态避让 */
  onRateLimit?: (info: AniListRateLimitInfo) => void
}

function formatDate(startDate?: { year?: number | null, month?: number | null, day?: number | null } | null): string | undefined {
  if (!startDate?.year || !startDate.month || !startDate.day)
    return undefined
  return `${String(startDate.year).padStart(4, '0')}-${String(startDate.month).padStart(2, '0')}-${String(startDate.day).padStart(2, '0')}`
}

function pickBestAnime(
  items: readonly z.infer<typeof mediaSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof mediaSchema> | undefined {
  const queryTitles = [query.altTitle, query.title].filter(Boolean)
  let best: { item: z.infer<typeof mediaSchema>, score: number } | undefined

  for (const item of items) {
    const titles = [item.title.romaji, item.title.english, item.title.native]
    if (!isSeasonCompatible(titles, query))
      continue
    if (!isYearCompatibleForQuery(item.startDate?.year, query, titles))
      continue
    if (query.episode !== undefined && item.episodes !== undefined && item.episodes !== null && query.episode > item.episodes)
      continue

    const score = scoreTitleMatch(titles, queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, item.startDate?.year))
      continue

    let finalScore = score + seasonMatchBonus(titles, query)
    if (query.year !== undefined && item.startDate?.year === query.year)
      finalScore += 15
    if (item.averageScore && item.averageScore > 0)
      finalScore += 3

    if (!best || finalScore > best.score)
      best = { item, score: finalScore }
  }

  return best && best.score >= 55 ? best.item : undefined
}

function toResult(item: z.infer<typeof mediaSchema>, query: MediaLookupQuery): MovieSourceResult {
  const posterUrl = filterTrustedImageOriginUrl(item.coverImage?.extraLarge ?? item.coverImage?.large, [ANILIST_IMAGE_ORIGIN])
  const bannerUrl = filterTrustedImageOriginUrl(item.bannerImage, [ANILIST_IMAGE_ORIGIN])
  const title = item.title.english || item.title.romaji || item.title.native || String(item.id)
  const originalTitle = item.title.native && item.title.native !== title ? item.title.native : undefined
  const season = item.format === 'MOVIE' ? undefined : resolveQuerySeason(query)

  const movie: NfoMovie = {
    kind: item.format === 'MOVIE' ? 'movie' : 'tvshow',
    uniqueIds: [{ type: 'anilist', value: String(item.id), default: true }],
    title,
    originalTitle,
    plot: stripHtmlSummary(item.description),
    premiered: formatDate(item.startDate),
    year: item.startDate?.year ? String(item.startDate.year) : undefined,
    ...(season !== undefined ? { season } : {}),
    runtime: item.duration ?? undefined,
    ratings: item.averageScore && item.averageScore > 0
      ? [{ name: 'AniList', value: Number((item.averageScore / 10).toFixed(1)), max: 10, default: true }]
      : undefined,
    genres: item.genres?.length ? item.genres.map(name => ({ name })) : undefined,
    art: (posterUrl || bannerUrl)
      ? {
          poster: posterUrl ? { url: posterUrl } : undefined,
          fanart: bannerUrl ? [{ url: bannerUrl }] : undefined,
        }
      : undefined,
  }

  return {
    movie,
    provider: {
      id: 'AniList',
      name: 'AniList',
      baseUrl: ANILIST_WEB_ORIGIN,
      detailUrl: item.siteUrl || `${ANILIST_WEB_ORIGIN}/anime/${item.id}`,
    },
    sources: ['AniList'],
  }
}

export async function findAniListAnime(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: AniListClientOptions,
): Promise<MovieSourceResult | undefined> {
  if (query.category !== 'anime')
    return undefined

  const id = query.animeIds?.anilist
  /** AniList 不支持简中搜索：优先英文/罗马音副标题，若主标题不含英文/日文假名则跳过无效请求 */
  const scriptCandidates = [query.altTitle?.trim(), query.title.trim()].flatMap(text =>
    text && (/[a-z]/i.test(text) || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) ? [text] : [],
  )
  const candidates = id && /^[1-9]\d{0,8}$/.test(id)
    ? [{ id: Number(id) }]
    : [...new Set(scriptCandidates)].map(search => ({ search }))
  if (!candidates.length)
    return undefined

  for (const candidate of candidates) {
    const response = await options.transport(ANILIST_API_ORIGIN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        query: ANILIST_SEARCH_QUERY,
        variables: candidate,
      }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    const limitHeader = response.headers.get('x-ratelimit-limit')
    const remainingHeader = response.headers.get('x-ratelimit-remaining')
    const resetHeader = response.headers.get('x-ratelimit-reset')
    if (options.onRateLimit && (limitHeader || remainingHeader || resetHeader)) {
      options.onRateLimit({
        limit: limitHeader ? Number(limitHeader) : undefined,
        remaining: remainingHeader ? Number(remainingHeader) : undefined,
        resetAt: resetHeader ? Number(resetHeader) * 1000 : undefined,
      })
    }

    if (!response.ok)
      throw toProviderHttpError('AniList', response)

    const raw = await response.json().catch(() => null)
    const parsed = responseSchema.safeParse(raw)
    if (!parsed.success)
      continue

    const media = parsed.data.data?.Page?.media ?? []
    if (!media.length)
      continue

    const matched = 'id' in candidate ? media.find(item => item.id === candidate.id) : pickBestAnime(media, query)
    if (matched)
      return toResult(matched, query)
  }
  return undefined
}

export function createAniListClient(options: AniListClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findAniListAnime(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'AniList',
    baseUrl: ANILIST_API_ORIGIN,
    lookup,
    findMedia,
  }
}
