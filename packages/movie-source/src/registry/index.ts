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

export const JAVDB_AVATAR_ORIGIN = 'https://c0.jdbstatic.com'

export interface MovieSourceRegistryEntry {
  readonly id: MovieSourceId
  readonly name: string
  readonly defaultOrigin: string
  readonly defaultEndpoint?: string
  readonly capabilities: readonly MovieSourceCapability[]
  readonly authType: MovieSourceAuthType
  readonly eagerInPlayer: boolean
  readonly defaultEnabledInGallery: boolean
}

export const MOVIE_SOURCE_REGISTRY: readonly MovieSourceRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: 'JavBus',
    name: 'JavBus',
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavBus,
    capabilities: Object.freeze(['code'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'JavDB',
    name: 'JavDB',
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavDB,
    capabilities: Object.freeze(['code', 'comments'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
  }),
  Object.freeze({
    id: 'StashDB',
    name: 'StashDB',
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
    defaultOrigin: THE_PORN_DB_API_ORIGIN,
    capabilities: Object.freeze(['code', 'oshash'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
  }),
  Object.freeze({
    id: 'TMDB',
    name: 'TMDB',
    defaultOrigin: TMDB_API_ORIGIN,
    capabilities: Object.freeze(['tmdbId', 'titleYear'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
  }),
])

export const DEFAULT_MOVIE_SOURCE_ORDER: readonly MovieSourceId[] = Object.freeze(
  MOVIE_SOURCE_REGISTRY.map(entry => entry.id),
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
