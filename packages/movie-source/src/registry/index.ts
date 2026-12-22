import type { MediaCategory } from '@115master/movie-code'
import type { MovieSourceAuthType, MovieSourceCapability, MovieSourceId } from '../model/types.ts'

export type JavSourceId = 'JavBus' | 'JavDB'
export type JavOrigins = Record<JavSourceId, string>

export const DEFAULT_JAV_ORIGINS: Readonly<JavOrigins> = Object.freeze({
  JavDB: 'https://javdb.com',
  JavBus: 'https://www.javbus.com',
})

export const DEFAULT_STASHDB_ORIGIN = 'https://stashdb.org'
export const DEFAULT_STASHDB_ENDPOINT = 'https://stashdb.org/graphql'
export const STASHDB_CDN_ORIGIN = 'https://cdn.stashdb.org'

export const THE_PORN_DB_API_ORIGIN = 'https://api.theporndb.net'
export const THE_PORN_DB_WEB_ORIGIN = 'https://theporndb.net'
export const THE_PORN_DB_IMAGE_ORIGINS = Object.freeze([
  THE_PORN_DB_WEB_ORIGIN,
  'https://cdn.theporndb.net',
  'https://thumb.theporndb.net',
] as const)

export const TMDB_API_ORIGIN = 'https://api.themoviedb.org'
export const TMDB_IMAGE_ORIGIN = 'https://image.tmdb.org'
export const TMDB_WEB_ORIGIN = 'https://www.themoviedb.org'

export const DOUBAN_WEB_ORIGIN = 'https://movie.douban.com'
export const DOUBAN_REXXAR_ORIGIN = 'https://m.douban.com'
export const DOUBAN_IMAGE_REFERER = 'https://m.douban.com/'
export const DOUBAN_IMAGE_ORIGINS = Object.freeze([
  'https://img1.doubanio.com',
  'https://img2.doubanio.com',
  'https://img3.doubanio.com',
  'https://img9.doubanio.com',
] as const)

export const JUSTWATCH_API_ORIGIN = 'https://apis.justwatch.com'
export const JUSTWATCH_WEB_ORIGIN = 'https://www.justwatch.com'
export const JUSTWATCH_IMAGE_ORIGIN = 'https://images.justwatch.com'

export const IMDB_SUGGEST_ORIGIN = 'https://v3.sg.media-imdb.com'
export const IMDB_WEB_ORIGIN = 'https://www.imdb.com'
export const IMDB_IMAGE_ORIGINS = Object.freeze([
  'https://m.media-amazon.com',
  'https://images-na.ssl-images-amazon.com',
] as const)

export const TVMAZE_API_ORIGIN = 'https://api.tvmaze.com'
export const TVMAZE_WEB_ORIGIN = 'https://www.tvmaze.com'
export const TVMAZE_IMAGE_ORIGIN = 'https://static.tvmaze.com'

export const BANGUMI_API_ORIGIN = 'https://api.bgm.tv'
export const BANGUMI_WEB_ORIGIN = 'https://bgm.tv'
export const BANGUMI_IMAGE_ORIGIN = 'https://lain.bgm.tv'

export const ANILIST_API_ORIGIN = 'https://graphql.anilist.co'
export const ANILIST_WEB_ORIGIN = 'https://anilist.co'
export const ANILIST_IMAGE_ORIGIN = 'https://s4.anilist.co'

export const JAVDB_AVATAR_ORIGIN = 'https://c0.jdbstatic.com'

export interface MovieSourceRegistryEntry {
  readonly id: MovieSourceId
  readonly name: string
  readonly description: string
  readonly recommended: boolean
  readonly categories: readonly MediaCategory[]
  readonly defaultOrigin: string
  readonly defaultEndpoint?: string
  readonly capabilities: readonly MovieSourceCapability[]
  readonly authType: MovieSourceAuthType
  readonly eagerInPlayer: boolean
  readonly defaultEnabledInGallery: boolean
  readonly imageReferer?: string
}

/**
 * 统一数据源注册表（默认顺位严格对齐设计规范：免 Key 源全前置默认开启，需 Key 源排后默认关闭）。
 */
export const MOVIE_SOURCE_REGISTRY: readonly MovieSourceRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: 'JavDB',
    name: 'JavDB',
    description: '番号主力，支持详情与评论',
    recommended: true,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavDB,
    capabilities: Object.freeze(['code', 'comments'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'JavBus',
    name: 'JavBus',
    description: '番号备选，支持自定义主站',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavBus,
    capabilities: Object.freeze(['code'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'Douban',
    name: '豆瓣',
    description: '常规电影、剧集与动画主力',
    recommended: true,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: DOUBAN_REXXAR_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    imageReferer: DOUBAN_IMAGE_REFERER,
  }),
  Object.freeze({
    id: 'JustWatch',
    name: 'JustWatch',
    description: '常规电影、剧集极速主力，含双评分与背景图',
    recommended: true,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: JUSTWATCH_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'IMDb',
    name: 'IMDb',
    description: '常规电影、剧集轻量兜底',
    recommended: false,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: IMDB_SUGGEST_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'TVmaze',
    name: 'TVmaze',
    description: '欧美剧集免密钥补充',
    recommended: false,
    categories: Object.freeze(['tv_episode'] as const),
    defaultOrigin: TVMAZE_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'Bangumi',
    name: 'Bangumi',
    description: '动画优先，兼作影视中文兜底',
    recommended: true,
    categories: Object.freeze(['anime', 'movie', 'tv_episode'] as const),
    defaultOrigin: BANGUMI_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'anime', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'AniList',
    name: 'AniList',
    description: '英文与罗马音动画补充',
    recommended: false,
    categories: Object.freeze(['anime'] as const),
    defaultOrigin: ANILIST_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'TMDB',
    name: 'TMDB',
    description: '电影与剧集（需自配 Token）',
    recommended: false,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: TMDB_API_ORIGIN,
    capabilities: Object.freeze(['tmdbId', 'titleYear', 'mediaQuery', 'tv'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
  }),
  Object.freeze({
    id: 'StashDB',
    name: 'StashDB',
    description: '番号与指纹查询（需自配 API Key）',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_STASHDB_ORIGIN,
    defaultEndpoint: DEFAULT_STASHDB_ENDPOINT,
    capabilities: Object.freeze(['code', 'oshash'] as const),
    authType: 'apiKey',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
  }),
  Object.freeze({
    id: 'ThePornDB',
    name: 'ThePornDB',
    description: '番号与指纹查询（需自配 Token）',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: THE_PORN_DB_API_ORIGIN,
    capabilities: Object.freeze(['code', 'oshash'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
  }),
])

export const DEFAULT_MOVIE_SOURCE_ORDER: readonly MovieSourceId[] = Object.freeze(
  MOVIE_SOURCE_REGISTRY.map(entry => entry.id),
)

export const DEFAULT_KEY_FREE_MOVIE_SOURCES: readonly MovieSourceId[] = Object.freeze(
  MOVIE_SOURCE_REGISTRY.filter(entry => entry.authType === 'none' && entry.defaultEnabledInGallery).map(entry => entry.id),
)

const REGISTRY_MAP = new Map<MovieSourceId, MovieSourceRegistryEntry>(
  MOVIE_SOURCE_REGISTRY.map(entry => [entry.id, entry]),
)

export function isMovieSourceId(value: unknown): value is MovieSourceId {
  return typeof value === 'string' && REGISTRY_MAP.has(value as MovieSourceId)
}

export function getMovieSourceMeta(id: MovieSourceId): MovieSourceRegistryEntry {
  return REGISTRY_MAP.get(id)!
}

export function isSourceSupportedForCategory(id: MovieSourceId, category: MediaCategory): boolean {
  if (category === 'unknown')
    return false
  return getMovieSourceMeta(id).categories.includes(category)
}

export function filterSourcesForCategory(ids: readonly MovieSourceId[], category: MediaCategory): MovieSourceId[] {
  if (category === 'unknown')
    return []
  return ids.filter(id => isSourceSupportedForCategory(id, category))
}

export function normalizeMovieSourceOrder(order: readonly unknown[]): MovieSourceId[] {
  const valid = order.filter(isMovieSourceId)
  return [...new Set([...valid, ...DEFAULT_MOVIE_SOURCE_ORDER])]
}

export function normalizeOrigin(input: unknown): string | undefined {
  if (typeof input !== 'string')
    return undefined

  const origin = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s\p{Cc}]+\/?$/iu.test(origin))
    return undefined

  try {
    return new URL(origin).origin
  }
  catch {
    return undefined
  }
}

export function normalizeStashDBEndpoint(input: string): string | undefined {
  const endpoint = input.trim()
  if (!/^https?:\/\/[^/?#\s\\]/i.test(endpoint))
    return undefined

  try {
    const url = new URL(endpoint)
    if (!url.username && !url.password)
      return url.href
  }
  catch {}
  return undefined
}

export function resolveSourceImageOrigins(id: MovieSourceId, origin: string): string[] {
  switch (id) {
    case 'JavBus':
      return [origin]
    case 'JavDB':
      return [origin, JAVDB_AVATAR_ORIGIN]
    case 'Douban':
      return [...DOUBAN_IMAGE_ORIGINS]
    case 'JustWatch':
      return [JUSTWATCH_IMAGE_ORIGIN]
    case 'IMDb':
      return [...IMDB_IMAGE_ORIGINS]
    case 'TVmaze':
      return [TVMAZE_IMAGE_ORIGIN]
    case 'Bangumi':
      return [BANGUMI_IMAGE_ORIGIN]
    case 'AniList':
      return [ANILIST_IMAGE_ORIGIN]
    case 'StashDB':
      return origin === DEFAULT_STASHDB_ORIGIN ? [origin, STASHDB_CDN_ORIGIN] : [origin]
    case 'ThePornDB':
      return [...THE_PORN_DB_IMAGE_ORIGINS]
    case 'TMDB':
      return [TMDB_IMAGE_ORIGIN]
    default: {
      const _exhaustive: never = id
      return _exhaustive
    }
  }
}
