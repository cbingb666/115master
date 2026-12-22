import type { Actor, ImageInfo, NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  DOUBAN_IMAGE_ORIGINS,
  DOUBAN_IMAGE_REFERER,
  DOUBAN_REXXAR_ORIGIN,
  DOUBAN_WEB_ORIGIN,
} from '../../registry/index.ts'
import { isYearCompatible, scoreTitleMatch, toProviderHttpError } from '../matching.ts'
import { filterTrustedImageOriginUrl, parsePremiered, parseRuntime } from '../shared.ts'

const suggestItemSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  sub_title: z.string().nullish(),
  year: z.string().nullish(),
  type: z.string().nullish(),
  episode: z.string().nullish(),
  img: z.string().nullish(),
  url: z.string().nullish(),
})

const suggestSchema = z.array(suggestItemSchema)

const personSchema = z.object({
  name: z.string().nullish(),
  roles: z.array(z.string()).optional(),
  character: z.string().nullish(),
  url: z.string().nullish(),
  avatar: z.object({
    large: z.string().nullish(),
    normal: z.string().nullish(),
  }).nullish(),
})

const rexxarDetailSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: z.string().trim().min(1),
  original_title: z.string().nullish(),
  aka: z.array(z.string()).optional(),
  year: z.union([z.string(), z.number()]).transform(String).nullish(),
  pubdate: z.array(z.string()).optional(),
  durations: z.array(z.string()).optional(),
  intro: z.string().nullish(),
  genres: z.array(z.string()).optional(),
  countries: z.array(z.string()).optional(),
  languages: z.array(z.string()).optional(),
  episodes_count: z.number().int().nonnegative().nullish(),
  type: z.string().nullish(),
  url: z.string().nullish(),
  rating: z.object({
    value: z.number().nullish(),
    max: z.number().nullish(),
    count: z.number().nullish(),
  }).nullish(),
  pic: z.object({
    large: z.string().nullish(),
    normal: z.string().nullish(),
  }).nullish(),
  cover_url: z.string().nullish(),
  directors: z.array(personSchema).optional(),
  actors: z.array(personSchema).optional(),
})

const rexxarPhotosSchema = z.object({
  photos: z.array(z.object({
    image: z.object({
      large: z.object({ url: z.string().nullish() }).nullish(),
      normal: z.object({ url: z.string().nullish() }).nullish(),
    }).nullish(),
  })).optional(),
})

export interface DoubanClientOptions {
  transport: MovieTransport
  /** 是否并发获取剧照列表（默认 true） */
  includePhotos?: boolean
}

const DOUBAN_CHALLENGE_STATUSES = [403, 418] as const
const DOUBAN_SEC_REDIRECT = /sec\.douban\.com/i

/** 过滤过期签名图床（如 qnmob3-sign），仅保留稳定豆瓣白名单图床并附带 Referer。 */
function filterStableDoubanImage(raw: string | null | undefined): ImageInfo | undefined {
  const url = filterTrustedImageOriginUrl(raw, DOUBAN_IMAGE_ORIGINS)
  return url ? { url, referer: DOUBAN_IMAGE_REFERER } : undefined
}

function pickBestSuggest(
  items: readonly z.infer<typeof suggestItemSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof suggestItemSchema> | undefined {
  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const expectTv = query.category === 'tv_episode'
  let best: { item: z.infer<typeof suggestItemSchema>, score: number } | undefined

  for (const item of items) {
    if (item.type && item.type !== 'movie')
      continue
    if (!isYearCompatible(item.year, query.year, 1))
      continue

    let score = scoreTitleMatch([item.title, item.sub_title], queryTitles)
    if (score === 0)
      continue

    const isEpisodeItem = Boolean(item.episode?.trim())
    if (expectTv && isEpisodeItem)
      score += 12
    else if (query.category === 'movie' && !isEpisodeItem)
      score += 8
    else if (query.category === 'movie' && isEpisodeItem)
      score -= 10

    if (query.year !== undefined && item.year && Number(item.year) === query.year)
      score += 15

    if (!best || score > best.score)
      best = { item, score }
  }

  return best && best.score >= 55 ? best.item : undefined
}

function parseDoubanPubdate(pubdates?: readonly string[]): string | undefined {
  if (!pubdates?.length)
    return undefined
  for (const raw of pubdates) {
    const parsed = parsePremiered(raw)
    if (parsed)
      return parsed
  }
  return undefined
}

function toResult(
  detail: z.infer<typeof rexxarDetailSchema>,
  rexxarType: 'movie' | 'tv',
  photos: readonly ImageInfo[],
): MovieSourceResult {
  const poster = filterStableDoubanImage(detail.pic?.large ?? detail.pic?.normal ?? detail.cover_url)
  const ratingValue = detail.rating?.value
  const ratingMax = detail.rating?.max || 10
  const ratings = ratingValue && ratingValue > 0 && ratingMax > 0
    ? [{
        name: '豆瓣',
        value: Number(ratingValue.toFixed(1)),
        max: ratingMax,
        votes: detail.rating?.count ?? undefined,
        default: true,
      }]
    : undefined

  const validActors = (detail.actors ?? []).filter((actor): actor is typeof actor & { name: string } => Boolean(actor.name?.trim()))
  const actors: Actor[] | undefined = validActors.length
    ? validActors.slice(0, 20).map((actor, index) => ({
        name: actor.name.trim(),
        role: actor.character?.trim() || undefined,
        url: actor.url || undefined,
        thumb: filterStableDoubanImage(actor.avatar?.normal ?? actor.avatar?.large)?.url,
        order: index,
      }))
    : undefined

  const validDirectors = (detail.directors ?? []).filter((director): director is typeof director & { name: string } => Boolean(director.name?.trim()))
  const directors = validDirectors.length
    ? validDirectors.slice(0, 10).map(director => ({
        name: director.name.trim(),
        url: director.url || undefined,
      }))
    : undefined

  const movie: NfoMovie = {
    kind: rexxarType === 'tv' || detail.type === 'tv' || (detail.episodes_count ?? 0) > 1 ? 'tvshow' : 'movie',
    uniqueIds: [{ type: 'douban', value: detail.id, default: true }],
    title: detail.title,
    originalTitle: detail.original_title && detail.original_title !== detail.title ? detail.original_title : undefined,
    plot: detail.intro?.trim() || undefined,
    premiered: parseDoubanPubdate(detail.pubdate),
    year: detail.year?.slice(0, 4) || undefined,
    runtime: detail.durations?.length ? parseRuntime(detail.durations[0]) : undefined,
    ratings,
    genres: detail.genres?.length ? detail.genres.map(name => ({ name })) : undefined,
    countries: detail.countries?.length ? detail.countries : undefined,
    directors,
    actors,
    art: (poster || photos.length)
      ? {
          poster,
          fanart: photos.length ? [...photos] : undefined,
        }
      : undefined,
  }

  return {
    movie,
    provider: {
      id: 'Douban',
      name: '豆瓣',
      baseUrl: DOUBAN_WEB_ORIGIN,
      detailUrl: `${DOUBAN_WEB_ORIGIN}/subject/${detail.id}/`,
    },
    sources: ['Douban'],
  }
}

export async function findDoubanMedia(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: DoubanClientOptions,
): Promise<MovieSourceResult | undefined> {
  const { transport, includePhotos = true } = options
  let subjectId = query.explicitIds?.douban
  let rexxarType: 'movie' | 'tv' = query.category === 'tv_episode' ? 'tv' : 'movie'

  if (!subjectId) {
    const keyword = query.title.trim() || query.altTitle?.trim()
    if (!keyword)
      return undefined

    const suggestUrl = `${DOUBAN_WEB_ORIGIN}/j/subject_suggest?q=${encodeURIComponent(keyword)}`
    const suggestResp = await transport(suggestUrl, {
      method: 'GET',
      headers: {
        Referer: `${DOUBAN_WEB_ORIGIN}/`,
        Accept: 'application/json',
      },
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    if (!suggestResp.ok || suggestResp.status >= 300)
      throw toProviderHttpError('豆瓣', suggestResp, { challengeStatuses: DOUBAN_CHALLENGE_STATUSES, challengeLocationPattern: DOUBAN_SEC_REDIRECT })

    const rawSuggest = await suggestResp.json().catch(() => null)
    const parsedSuggest = suggestSchema.safeParse(rawSuggest)
    if (!parsedSuggest.success || !parsedSuggest.data.length)
      return undefined

    const matched = pickBestSuggest(parsedSuggest.data, query)
    if (!matched)
      return undefined

    subjectId = matched.id
    if (matched.episode?.trim())
      rexxarType = 'tv'
    else if (query.category === 'movie')
      rexxarType = 'movie'
  }

  const rexxarReferer = `${DOUBAN_REXXAR_ORIGIN}/movie/subject/${subjectId}/`
  const detailUrl = `${DOUBAN_REXXAR_ORIGIN}/rexxar/api/v2/${rexxarType}/${subjectId}`
  const photosUrl = `${DOUBAN_REXXAR_ORIGIN}/rexxar/api/v2/${rexxarType}/${subjectId}/photos?start=0&count=5`

  const detailPromise = transport(detailUrl, {
    method: 'GET',
    headers: {
      Referer: rexxarReferer,
      Accept: 'application/json',
    },
    credentials: 'omit',
    redirect: 'manual',
    cache: 'no-cache',
    signal,
  })

  const photosPromise = includePhotos
    ? transport(photosUrl, {
        method: 'GET',
        headers: {
          Referer: rexxarReferer,
          Accept: 'application/json',
        },
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-cache',
        signal,
      }).catch(() => undefined)
    : Promise.resolve(undefined)

  const [detailResp, photosResp] = await Promise.all([detailPromise, photosPromise])
  signal.throwIfAborted()

  if (detailResp.status === 404)
    return undefined
  if (!detailResp.ok || detailResp.status >= 300)
    throw toProviderHttpError('豆瓣', detailResp, { challengeStatuses: DOUBAN_CHALLENGE_STATUSES, challengeLocationPattern: DOUBAN_SEC_REDIRECT })

  const rawDetail = await detailResp.json().catch(() => null)
  const parsedDetail = rexxarDetailSchema.safeParse(rawDetail)
  if (!parsedDetail.success)
    return undefined

  const photos: ImageInfo[] = []
  if (photosResp?.ok) {
    const rawPhotos = await photosResp.json().catch(() => null)
    const parsedPhotos = rexxarPhotosSchema.safeParse(rawPhotos)
    if (parsedPhotos.success) {
      for (const item of parsedPhotos.data.photos ?? []) {
        const candidate = filterStableDoubanImage(item.image?.large?.url ?? item.image?.normal?.url)
        if (candidate && !photos.some(existing => existing.url === candidate.url))
          photos.push(candidate)
      }
    }
  }

  return toResult(parsedDetail.data, rexxarType, photos)
}

export function createDoubanClient(options: DoubanClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findDoubanMedia(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'Douban',
    baseUrl: DOUBAN_REXXAR_ORIGIN,
    lookup,
    findMedia,
  }
}
