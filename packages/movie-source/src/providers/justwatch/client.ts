import type { Actor, ImageInfo, NfoMovie, Rating, UniqueId } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import {
  JUSTWATCH_API_ORIGIN,
  JUSTWATCH_IMAGE_ORIGIN,
  JUSTWATCH_WEB_ORIGIN,
} from '../../registry/index.ts'
import { isYearCompatible, scoreTitleMatch, toProviderHttpError } from '../matching.ts'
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

function pickBestNode(
  edges: readonly z.infer<typeof edgeSchema>[],
  query: MediaLookupQuery,
): z.infer<typeof edgeSchema>['node'] | undefined {
  const queryTitles = [query.title, query.altTitle].filter(Boolean)
  const expectedType = query.category === 'movie' ? 'MOVIE' : query.category === 'tv_episode' ? 'SHOW' : undefined
  let best: { node: z.infer<typeof edgeSchema>['node'], score: number } | undefined

  for (const { node } of edges) {
    const { content } = node
    if (expectedType && node.objectType !== expectedType)
      continue
    if (!isYearCompatible(content.originalReleaseYear, query.year, 1))
      continue

    // 显式 IMDb / TMDB ID 精确命中优先
    if (query.explicitIds?.imdb && content.externalIds?.imdbId?.toLowerCase() === query.explicitIds.imdb.toLowerCase())
      return node
    if (query.explicitIds?.tmdb && content.externalIds?.tmdbId === query.explicitIds.tmdb)
      return node

    let score = scoreTitleMatch([content.title, content.originalTitle], queryTitles)
    // 港译主标题场景（如简中搜「星际穿越」返回「星際啟示錄」+ originalTitle「Interstellar」）：
    // 若查询仅含简中且与候选年份精确吻合，允许按高人气首位候选谨慎采纳
    if (score === 0) {
      const hasYearMatch = query.year !== undefined && content.originalReleaseYear === query.year
      const isTopCandidate = edges[0]?.node === node
      const hasPopularity = (content.scoring?.imdbVotes ?? 0) >= 1000 || (content.scoring?.tmdbPopularity ?? 0) >= 15
      if (isTopCandidate && (hasYearMatch || hasPopularity))
        score = hasYearMatch ? 65 : 56
      else
        continue
    }

    if (query.year !== undefined && content.originalReleaseYear === query.year)
      score += 15
    if (content.scoring?.imdbVotes && content.scoring.imdbVotes > 10_000)
      score += 5

    if (!best || score > best.score)
      best = { node, score }
  }

  return best && best.score >= 55 ? best.node : undefined
}

function toResult(node: z.infer<typeof edgeSchema>['node']): MovieSourceResult {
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

  const movie: NfoMovie = {
    kind: node.objectType === 'SHOW' ? 'tvshow' : 'movie',
    uniqueIds: uniqueIds.length ? uniqueIds : undefined,
    title: content.title,
    originalTitle: content.originalTitle && content.originalTitle !== content.title ? content.originalTitle : undefined,
    plot: content.shortDescription?.trim() || undefined,
    year: content.originalReleaseYear ? String(content.originalReleaseYear) : undefined,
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
  const keyword = query.title.trim() || query.altTitle?.trim()
  if (!keyword)
    return undefined

  const objectTypes = query.category === 'movie'
    ? ['MOVIE']
    : query.category === 'tv_episode'
      ? ['SHOW']
      : ['SHOW', 'MOVIE']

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
    return undefined

  const rawEdges = parsed.data.data?.popularTitles?.edges ?? []
  const edges = rawEdges
    .map(item => edgeSchema.safeParse(item))
    .filter(result => result.success)
    .map(result => result.data)
  if (!edges.length)
    return undefined

  const matched = pickBestNode(edges, query)
  return matched ? toResult(matched) : undefined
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
