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
import {
  hasSufficientCandidateEvidence,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  resolveQuerySeason,
  scoreTitleMatch,
  seasonMatchBonus,
  toProviderHttpError,
} from '../matching.ts'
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

const rexxarSearchItemSchema = z.object({
  target_type: z.string().nullish(),
  target: z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    title: z.string().trim().min(1),
    year: z.union([z.string(), z.number()]).transform(String).nullish(),
    rating: z.object({
      value: z.number().nullish(),
      count: z.number().nullish(),
    }).nullish(),
  }).nullish(),
})

const rexxarSearchResponseSchema = z.object({
  items: z.array(z.unknown()).optional(),
})

const DOUBAN_DERIVATIVE_RE = /走进|幕后|特辑|花絮|制作特辑|纪录片|十周年|周年|番外|making of|behind the scenes|science of/i
const DOUBAN_LATER_SEASON_RE = /第\s*[二三四五六七八九十2-9]\s*[季期部]|season\s*[2-9]|\bs[2-9]\b/i

export const DOUBAN_WEIXIN_FALLBACK_COOLDOWN_MS = 10 * 60_000

export interface DoubanFallbackCooldownState {
  blockedUntil: number
}

export function createDoubanFallbackCooldownState(): DoubanFallbackCooldownState {
  return { blockedUntil: 0 }
}

export interface DoubanClientOptions {
  transport: MovieTransport
  /** 是否获取剧照列表（默认 true） */
  includePhotos?: boolean
  /** `/rexxar/api/v2/search/weixin` 回退子端点独立冷却状态（与豆瓣主路径隔离） */
  fallbackCooldownState?: DoubanFallbackCooldownState
  /** 回退子端点冷却时长（毫秒，默认 10 分钟） */
  fallbackCooldownMs?: number
  /** 时钟函数（便于虚拟时钟测试） */
  now?: () => number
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
  const queryAll = queryTitles.join(' ')
  const querySeason = resolveQuerySeason(query)
  const queryWantsDerivative = DOUBAN_DERIVATIVE_RE.test(queryAll)
  const queryWantsLaterSeason = (querySeason !== undefined && querySeason >= 2) || DOUBAN_LATER_SEASON_RE.test(queryAll)
  const expectTv = query.category !== 'movie'
  let best: { item: z.infer<typeof suggestItemSchema>, score: number } | undefined

  for (const item of items) {
    if (item.type && item.type !== 'movie' && item.type !== 'tv')
      continue
    if (!expectTv && item.type === 'tv')
      continue
    if (!isSeasonCompatible([item.title, item.sub_title], query))
      continue
    if (!isYearCompatibleForQuery(item.year, query, [item.title, item.sub_title]))
      continue

    let score = scoreTitleMatch([item.title, item.sub_title], queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, item.year))
      continue

    const isEpisodeItem = Boolean(item.episode?.trim())
    if (expectTv && (isEpisodeItem || item.type === 'tv'))
      score += 12
    else if (!expectTv && !isEpisodeItem)
      score += 8
    else if (!expectTv && isEpisodeItem)
      score -= 10

    if (!queryWantsDerivative && DOUBAN_DERIVATIVE_RE.test(item.title))
      score -= 28
    score += seasonMatchBonus([item.title, item.sub_title], query)
    if (!queryWantsLaterSeason && DOUBAN_LATER_SEASON_RE.test(item.title))
      score -= 20

    if (query.year !== undefined && item.year && Number(item.year) === query.year)
      score += 15

    if (!best || score > best.score)
      best = { item, score }
  }

  return best && best.score >= 55 ? best.item : undefined
}

interface RexxarSubjectCandidate {
  id: string
  rexxarType: 'movie' | 'tv'
  title: string
  year?: string | null
  ratingValue?: number | null
}

function pickBestRexxarCandidate(
  items: readonly RexxarSubjectCandidate[],
  query: MediaLookupQuery,
): RexxarSubjectCandidate | undefined {
  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const queryAll = queryTitles.join(' ')
  const querySeason = resolveQuerySeason(query)
  const queryWantsDerivative = DOUBAN_DERIVATIVE_RE.test(queryAll)
  const queryWantsLaterSeason = (querySeason !== undefined && querySeason >= 2) || DOUBAN_LATER_SEASON_RE.test(queryAll)
  const expectTv = query.category !== 'movie'
  let best: { item: RexxarSubjectCandidate, score: number } | undefined

  for (const item of items) {
    if (expectTv ? item.rexxarType !== 'tv' : item.rexxarType !== 'movie')
      continue
    if (!isSeasonCompatible([item.title], query))
      continue
    if (!isYearCompatibleForQuery(item.year, query, [item.title]))
      continue

    const score = scoreTitleMatch([item.title], queryTitles)
    if (!hasSufficientCandidateEvidence(score, query, item.year))
      continue

    let finalScore = score
    if (expectTv && item.rexxarType === 'tv')
      finalScore += 12
    else if (!expectTv && item.rexxarType === 'movie')
      finalScore += 10

    if (!queryWantsDerivative && DOUBAN_DERIVATIVE_RE.test(item.title))
      finalScore -= 28
    finalScore += seasonMatchBonus([item.title], query)
    if (!queryWantsLaterSeason && DOUBAN_LATER_SEASON_RE.test(item.title))
      finalScore -= 20

    if (query.year !== undefined && item.year && Number(item.year) === query.year)
      finalScore += 15
    if (item.ratingValue && item.ratingValue > 0)
      finalScore += 4

    if (!best || finalScore > best.score)
      best = { item, score: finalScore }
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
  query: MediaLookupQuery,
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

  const movieKind = rexxarType === 'tv' || detail.type === 'tv' || (detail.episodes_count ?? 0) > 1 ? 'tvshow' : 'movie'
  const season = movieKind === 'tvshow' && query.category !== 'movie' ? resolveQuerySeason(query) : undefined
  const movie: NfoMovie = {
    kind: movieKind,
    uniqueIds: [{ type: 'douban', value: detail.id, default: true }],
    title: detail.title,
    originalTitle: detail.original_title && detail.original_title !== detail.title ? detail.original_title : undefined,
    plot: detail.intro?.trim() || undefined,
    premiered: parseDoubanPubdate(detail.pubdate),
    year: detail.year?.slice(0, 4) || undefined,
    ...(season !== undefined ? { season } : {}),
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
  const {
    transport,
    includePhotos = true,
    fallbackCooldownState,
    fallbackCooldownMs = DOUBAN_WEIXIN_FALLBACK_COOLDOWN_MS,
    now = () => Date.now(),
  } = options
  let subjectId = query.explicitIds?.douban
  let rexxarType: 'movie' | 'tv' = query.category === 'movie' ? 'movie' : 'tv'

  if (!subjectId) {
    const keywords = [query.title.trim(), query.altTitle?.trim()].filter((v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i)
    if (!keywords.length)
      return undefined

    for (const keyword of keywords) {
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
      if (parsedSuggest.success && parsedSuggest.data.length > 0) {
        const matched = pickBestSuggest(parsedSuggest.data, query)
        if (matched) {
          subjectId = matched.id
          if (matched.type === 'tv' || matched.episode?.trim())
            rexxarType = 'tv'
          else if (query.category === 'movie')
            rexxarType = 'movie'
          break
        }
      }
    }

    if (!subjectId) {
      const currentTime = now()
      const fallbackBlocked = fallbackCooldownState !== undefined && currentTime < fallbackCooldownState.blockedUntil
      if (!fallbackBlocked) {
        for (const keyword of keywords) {
          const rexxarSearchUrl = `${DOUBAN_REXXAR_ORIGIN}/rexxar/api/v2/search/weixin?q=${encodeURIComponent(keyword)}`
          const searchResp = await transport(rexxarSearchUrl, {
            method: 'GET',
            headers: {
              Referer: `${DOUBAN_REXXAR_ORIGIN}/search/`,
              Accept: 'application/json',
            },
            credentials: 'omit',
            redirect: 'manual',
            cache: 'no-cache',
            signal,
          })
          signal.throwIfAborted()

          // `/rexxar/api/v2/search/weixin` 的 403/418/3xx 仅冷却该回退子端点并跳过，严禁连坐熔断整个豆瓣主路径
          if (
            searchResp.status === 403
            || searchResp.status === 418
            || (searchResp.status >= 300 && searchResp.status < 400)
          ) {
            if (fallbackCooldownState)
              fallbackCooldownState.blockedUntil = Math.max(fallbackCooldownState.blockedUntil, now() + fallbackCooldownMs)
            break
          }

          if (!searchResp.ok)
            throw toProviderHttpError('豆瓣', searchResp, { challengeStatuses: DOUBAN_CHALLENGE_STATUSES, challengeLocationPattern: DOUBAN_SEC_REDIRECT })

          const rawSearch = await searchResp.json().catch(() => null)
          const parsedSearch = rexxarSearchResponseSchema.safeParse(rawSearch)
          if (!parsedSearch.success || !parsedSearch.data.items?.length)
            continue

          const candidates: RexxarSubjectCandidate[] = []
          for (const entry of parsedSearch.data.items) {
            const parsedItem = rexxarSearchItemSchema.safeParse(entry)
            if (!parsedItem.success || !parsedItem.data.target)
              continue
            const type = parsedItem.data.target_type
            if (type !== 'movie' && type !== 'tv')
              continue
            candidates.push({
              id: parsedItem.data.target.id,
              rexxarType: type,
              title: parsedItem.data.target.title,
              year: parsedItem.data.target.year,
              ratingValue: parsedItem.data.target.rating?.value,
            })
          }
          const matched = pickBestRexxarCandidate(candidates, query)
          if (matched) {
            subjectId = matched.id
            rexxarType = matched.rexxarType
            break
          }
        }
      }
    }

    if (!subjectId)
      return undefined
  }

  const rexxarReferer = `${DOUBAN_REXXAR_ORIGIN}/movie/subject/${subjectId}/`
  const detailUrl = `${DOUBAN_REXXAR_ORIGIN}/rexxar/api/v2/${rexxarType}/${subjectId}`
  const photosUrl = `${DOUBAN_REXXAR_ORIGIN}/rexxar/api/v2/${rexxarType}/${subjectId}/photos?start=0&count=5`

  /** 严格串行请求 detail -> photos，消除单次 lookup 内 maxInFlight=2 并行突刺，且 detail 失败时不浪费 photos 请求 */
  const detailResp = await transport(detailUrl, {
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
  signal.throwIfAborted()

  if (detailResp.status === 404)
    return undefined
  if (!detailResp.ok || detailResp.status >= 300)
    throw toProviderHttpError('豆瓣', detailResp, { challengeStatuses: DOUBAN_CHALLENGE_STATUSES, challengeLocationPattern: DOUBAN_SEC_REDIRECT })

  const rawDetail = await detailResp.json().catch(() => null)
  const parsedDetail = rexxarDetailSchema.safeParse(rawDetail)
  if (!parsedDetail.success)
    return undefined

  const detail = parsedDetail.data
  const detailTitles = [detail.title, detail.original_title, ...(detail.aka ?? [])]
  if (query.category !== 'movie' && !isSeasonCompatible(detailTitles, query))
    return undefined
  if (!isYearCompatibleForQuery(detail.year ?? parseDoubanPubdate(detail.pubdate)?.slice(0, 4), query, detailTitles))
    return undefined
  if (
    query.category !== 'movie'
    && query.episode !== undefined
    && detail.episodes_count !== undefined
    && detail.episodes_count !== null
    && detail.episodes_count > 0
    && query.episode > detail.episodes_count
  ) {
    return undefined
  }

  const photosResp = includePhotos
    ? await transport(photosUrl, {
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
    : undefined
  signal.throwIfAborted()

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

  return toResult(detail, rexxarType, photos, query)
}

export function createDoubanClient(options: DoubanClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  const fallbackCooldownState = options.fallbackCooldownState ?? createDoubanFallbackCooldownState()
  const resolvedOptions: DoubanClientOptions = {
    ...options,
    fallbackCooldownState,
  }

  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findDoubanMedia(query, signal, resolvedOptions)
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
