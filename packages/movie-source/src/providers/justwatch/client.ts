import type { Actor, ImageInfo, NfoMovie, Rating, UniqueId } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  JUSTWATCH_API_ORIGIN,
  JUSTWATCH_IMAGE_ORIGIN,
  JUSTWATCH_WEB_ORIGIN,
} from '../../registry/index.ts'
import {
  hasSufficientCandidateEvidence,
  isExactYearMatch,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  resolveQuerySeason,
  scoreTitleMatch,
  seasonMatchBonus,
  toProviderHttpError,
} from '../matching.ts'
import { filterTrustedImageOriginUrl } from '../shared.ts'

const JUSTWATCH_SEARCH_QUERY = `
query GetSearchTitles($country: Country!, $language: Language!, $first: Int!, $filter: TitleFilter) {
  popularTitles(country: $country, first: $first, filter: $filter) {
    edges {
      node {
        id
        objectId
        objectType
        content(country: $country, language: $language) {
          title
          originalTitle
          originalReleaseYear
          runtime
          shortDescription
          fullPath
          posterUrl
          backdrops {
            backdropUrl
          }
          scoring {
            imdbScore
            imdbVotes
            tmdbScore
            tmdbPopularity
          }
          externalIds {
            imdbId
            tmdbId
          }
          genres {
            translation(language: $language)
          }
          credits {
            name
            role
            characterName
          }
        }
      }
    }
  }
}
`

const contentSchema = z.object({
  title: z.string().trim().min(1),
  originalTitle: z.string().nullish(),
  originalReleaseYear: z.number().int().nullish(),
  runtime: z.number().nonnegative().nullish(),
  shortDescription: z.string().nullish(),
  fullPath: z.string().nullish(),
  posterUrl: z.string().nullish(),
  backdrops: z.array(z.object({ backdropUrl: z.string().nullish() })).nullish(),
  scoring: z.object({
    imdbScore: z.number().nullish(),
    imdbVotes: z.number().nullish(),
    tmdbScore: z.number().nullish(),
    tmdbPopularity: z.number().nullish(),
  }).nullish(),
  externalIds: z.object({
    imdbId: z.string().nullish(),
    tmdbId: z.union([z.string(), z.number()]).transform(String).nullish(),
  }).nullish(),
  genres: z.array(z.object({ translation: z.string().nullish() })).nullish(),
  credits: z.array(z.object({
    name: z.string().nullish(),
    role: z.string().nullish(),
    characterName: z.string().nullish(),
  })).nullish(),
})

const edgeSchema = z.object({
  node: z.object({
    id: z.string().optional(),
    objectId: z.number().int().optional(),
    objectType: z.enum(['MOVIE', 'SHOW']).or(z.string()),
    content: contentSchema,
  }),
})

const responseSchema = z.object({
  data: z.object({
    popularTitles: z.object({
      edges: z.array(z.unknown()),
    }).nullish(),
  }).nullish(),
})

export interface JustWatchClientOptions {
  transport: MovieTransport
  country?: string
  language?: string
}

function resolveJustWatchImageUrl(template: string | null | undefined, profile: string): ImageInfo | undefined {
  if (!template?.trim())
    return undefined
  let path = template.trim()
    .replace('{profile}/.{format}', `${profile}/poster.jpg`)
    .replace('{profile}', profile)
    .replace('{format}', 'jpg')
  if (!path.startsWith('http://') && !path.startsWith('https://'))
    path = `${JUSTWATCH_IMAGE_ORIGIN}${path.startsWith('/') ? '' : '/'}${path}`
  if (!/\.(?:jpe?g|png|webp|avif)$/i.test(path))
    path = `${path}.jpg`
  const safe = filterTrustedImageOriginUrl(path, [JUSTWATCH_IMAGE_ORIGIN])
  return safe ? { url: safe } : undefined
}

const DERIVATIVE_TITLE_PATTERN = /中的科学|的奥德赛|幕后|特辑|花絮|制作特辑|纪录片|science of|making of|behind the scenes|odyssey|featurette|documentary|specials?/i
const LATER_SEASON_PATTERN = /第\s*[二三四五六七八九十2-9]\s*[季期]|season\s*[2-9]|part\s*[2-9]|\bs[2-9]\b/i

function pickBestNode(
  edges: readonly z.infer<typeof edgeSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof edgeSchema>['node'] | undefined {
  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const normalizedQueryAll = queryTitles.join(' ')
  const querySeason = resolveQuerySeason(query)
  const queryWantsDerivative = DERIVATIVE_TITLE_PATTERN.test(normalizedQueryAll)
  const queryWantsLaterSeason = (querySeason !== undefined && querySeason >= 2) || LATER_SEASON_PATTERN.test(normalizedQueryAll)
  const expectedType = query.category === 'movie' ? 'MOVIE' : query.category === 'tv_episode' ? 'SHOW' : undefined
  const isSeriesQuery = query.category !== 'movie'
  const maxVotes = Math.max(0, ...edges.map(edge => edge.node.content.scoring?.imdbVotes ?? 0))
  let best: { node: z.infer<typeof edgeSchema>['node'], score: number } | undefined

  for (const [index, { node }] of edges.entries()) {
    const { content } = node
    if (expectedType && node.objectType !== expectedType)
      continue
    if (isSeriesQuery && !isSeasonCompatible([content.title, content.originalTitle], query))
      continue
    if (!isYearCompatibleForQuery(content.originalReleaseYear, query, [content.title, content.originalTitle]))
      continue

    // 显式 IMDb / TMDB ID 精确命中优先
    if (query.explicitIds?.imdb && content.externalIds?.imdbId?.toLowerCase() === query.explicitIds.imdb.toLowerCase())
      return node
    if (query.explicitIds?.tmdb && content.externalIds?.tmdbId === query.explicitIds.tmdb)
      return node

    let score = scoreTitleMatch([content.title, content.originalTitle], queryTitles)
    const votes = content.scoring?.imdbVotes ?? 0
    const popularity = content.scoring?.tmdbPopularity ?? 0
    const hasYearMatch = isExactYearMatch(content.originalReleaseYear, query.year)
    const isTopCandidate = index === 0

    // 港译/繁简主标题场景（如简中搜「星际穿越」返回首位「星際啟示錄」+ originalTitle「Interstellar」）：
    // 仅在首位候选年份精确吻合时允许跨语言基分，禁止仅凭人气接受任意年份候选。
    if (score === 0) {
      if (isTopCandidate && hasYearMatch) {
        const hasHighPopularity = votes >= 10_000 || popularity >= 30
        score = hasHighPopularity ? 84 : 72
      }
      else {
        continue
      }
    }
    if (!hasSufficientCandidateEvidence(score, query, content.originalReleaseYear))
      continue

    // 避免衍生纪录片/花絮凭标题包含关键字抢走正片（如《星际穿越中的科学》抢走《星際啟示錄》）
    if (!queryWantsDerivative && (DERIVATIVE_TITLE_PATTERN.test(content.title) || DERIVATIVE_TITLE_PATTERN.test(content.originalTitle ?? '')))
      score -= 28

    // 未指定第 2+ 季时，避免《葬送的芙莉莲 第二季》抢走本体/第一季
    if (!queryWantsLaterSeason && (LATER_SEASON_PATTERN.test(content.title) || LATER_SEASON_PATTERN.test(content.originalTitle ?? '')))
      score -= 24

    score += seasonMatchBonus([content.title, content.originalTitle], query)
    if (hasYearMatch)
      score += 15
    if (isTopCandidate)
      score += 6
    if (votes > 0)
      score += Math.min(18, Math.round(Math.log10(votes + 1) * 3))
    if (maxVotes >= 50_000 && votes > 0 && votes < maxVotes * 0.02)
      score -= 12

    if (!best || score > best.score)
      best = { node, score }
  }

  return best && best.score >= 55 ? best.node : undefined
}

function toResult(node: z.infer<typeof edgeSchema>['node'], query: MediaLookupQuery): MovieSourceResult {
  const { content } = node
  const uniqueIds: UniqueId[] = []
  if (content.externalIds?.imdbId)
    uniqueIds.push({ type: 'imdb', value: content.externalIds.imdbId, default: true })
  if (content.externalIds?.tmdbId)
    uniqueIds.push({ type: 'tmdb', value: content.externalIds.tmdbId, default: uniqueIds.length === 0 })

  const ratings: Rating[] = []
  if (content.scoring?.imdbScore && content.scoring.imdbScore > 0) {
    ratings.push({
      name: 'IMDb',
      value: Number(content.scoring.imdbScore.toFixed(1)),
      max: 10,
      votes: content.scoring.imdbVotes ?? undefined,
      default: true,
    })
  }
  if (content.scoring?.tmdbScore && content.scoring.tmdbScore > 0) {
    ratings.push({
      name: 'TMDB',
      value: Number(content.scoring.tmdbScore.toFixed(1)),
      max: 10,
      default: ratings.length === 0,
    })
  }

  const poster = resolveJustWatchImageUrl(content.posterUrl, 's718')
  const fanart: ImageInfo[] = []
  for (const item of content.backdrops ?? []) {
    const resolved = resolveJustWatchImageUrl(item.backdropUrl, 's1440')
    if (resolved && !fanart.some(existing => existing.url === resolved.url))
      fanart.push(resolved)
  }

  const directors = content.credits
    ?.filter((credit): credit is typeof credit & { name: string } => credit.role === 'DIRECTOR' && Boolean(credit.name?.trim()))
    .slice(0, 10)
    .map(credit => ({ name: credit.name.trim() }))

  const actors: Actor[] | undefined = content.credits
    ?.filter((credit): credit is typeof credit & { name: string } => credit.role === 'ACTOR' && Boolean(credit.name?.trim()))
    .slice(0, 20)
    .map((credit, index) => ({
      name: credit.name.trim(),
      role: credit.characterName?.trim() || undefined,
      order: index,
    }))

  const genres = content.genres
    ?.map(genre => genre.translation?.trim())
    .filter((name): name is string => Boolean(name))
    .map(name => ({ name }))

  const detailUrl = content.fullPath
    ? `${JUSTWATCH_WEB_ORIGIN}${content.fullPath.startsWith('/') ? '' : '/'}${content.fullPath}`
    : undefined

  const season = node.objectType === 'SHOW' ? resolveQuerySeason(query) : undefined
  const movie: NfoMovie = {
    kind: node.objectType === 'SHOW' ? 'tvshow' : 'movie',
    uniqueIds: uniqueIds.length ? uniqueIds : undefined,
    title: content.title,
    originalTitle: content.originalTitle && content.originalTitle !== content.title ? content.originalTitle : undefined,
    plot: content.shortDescription?.trim() || undefined,
    year: content.originalReleaseYear ? String(content.originalReleaseYear) : undefined,
    ...(season !== undefined ? { season } : {}),
    runtime: content.runtime && content.runtime > 0 ? content.runtime : undefined,
    ratings: ratings.length ? ratings : undefined,
    genres: genres?.length ? genres : undefined,
    directors: directors?.length ? directors : undefined,
    actors: actors?.length ? actors : undefined,
    art: (poster || fanart.length)
      ? {
          poster,
          fanart: fanart.length ? fanart.slice(0, 10) : undefined,
        }
      : undefined,
  }

  return {
    movie,
    provider: {
      id: 'JustWatch',
      name: 'JustWatch',
      baseUrl: JUSTWATCH_WEB_ORIGIN,
      detailUrl,
    },
    sources: ['JustWatch'],
  }
}

export async function findJustWatchMedia(
  query: MediaLookupQuery,
  signal: AbortSignal,
  options: JustWatchClientOptions,
): Promise<MovieSourceResult | undefined> {
  const keywords = [query.title.trim(), query.altTitle?.trim()].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index)
  if (!keywords.length)
    return undefined

  const objectTypes = query.category === 'movie'
    ? ['MOVIE']
    : query.category === 'tv_episode'
      ? ['SHOW']
      : ['SHOW', 'MOVIE']

  for (const keyword of keywords) {
    const response = await options.transport(`${JUSTWATCH_API_ORIGIN}/graphql`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        operationName: 'GetSearchTitles',
        variables: {
          country: options.country ?? 'HK',
          language: options.language ?? 'zh',
          first: 5,
          filter: {
            searchQuery: keyword,
            objectTypes,
          },
        },
        query: JUSTWATCH_SEARCH_QUERY,
      }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    signal.throwIfAborted()

    if (!response.ok)
      throw toProviderHttpError('JustWatch', response, { challengeStatuses: [403] })

    const raw = await response.json().catch(() => null)
    const parsed = responseSchema.safeParse(raw)
    if (!parsed.success)
      continue

    const rawEdges = parsed.data.data?.popularTitles?.edges ?? []
    const edges = rawEdges
      .map(item => edgeSchema.safeParse(item))
      .filter(result => result.success)
      .map(result => result.data)
    if (!edges.length)
      continue

    const matched = pickBestNode(edges, query)
    if (matched)
      return toResult(matched, query)
  }
  return undefined
}

export function createJustWatchClient(options: JustWatchClientOptions): MovieSourceProvider & {
  findMedia: (query: MediaLookupQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMedia(query: MediaLookupQuery, signal: AbortSignal) {
    return findJustWatchMedia(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.media)
      return undefined
    return findMedia(query.media, lookupOptions.signal)
  }

  return {
    id: 'JustWatch',
    baseUrl: JUSTWATCH_API_ORIGIN,
    lookup,
    findMedia,
  }
}
