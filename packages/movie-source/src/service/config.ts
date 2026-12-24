import type { MovieSourceId, MovieTransport } from '../model/types.ts'
import type { CategorySourceEnabled, CategorySourceOrders, JavOrigins } from '../registry/index.ts'
import {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_STASHDB_ENDPOINT,
  MOVIE_SOURCE_REGISTRY,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  resolveSourceImageOrigins,
  THE_PORN_DB_API_ORIGIN,
  TMDB_API_ORIGIN,
} from '../registry/index.ts'

export interface StashDBConfig {
  endpoint: string
  apiKey: string
}

export interface ThePornDBConfig {
  apiKey: string
}

export interface TmdbConfig {
  configId?: string
  getToken: (configId: string) => string | undefined
}

export interface ConfiguredMovieSource {
  id: MovieSourceId
  origin: string
  allowedImageOrigins: string[]
  configId?: string
}

export interface MovieSourceConfigSnapshot {
  javOrigins: Readonly<JavOrigins>
  stashDB: Readonly<StashDBConfig>
  thePornDB: Readonly<ThePornDBConfig>
  tmdb?: Readonly<TmdbConfig>
  sourceOrder?: readonly MovieSourceId[]
  categoryOrders?: Readonly<CategorySourceOrders>
  sourceConfigIds?: Partial<Record<MovieSourceId, string>>
}

export interface MovieSourceConfigPort {
  getSnapshot: () => MovieSourceConfigSnapshot
  getSourceOrder?: () => MovieSourceId[] | Promise<MovieSourceId[]>
  getCategoryOrders?: () => CategorySourceOrders | Promise<CategorySourceOrders>
  getAuthorizedConfigId?: (sourceId: MovieSourceId) => string | undefined
}

export interface MoviePermissionPreferences {
  nfo: boolean
  online: boolean
  /** 当前账号已授权/已配置的来源（含主站、图床白名单与配置版本）；启用状态按分类另行记录 */
  sources: readonly ConfiguredMovieSource[]
  /** 四分类独立顺位（不传时按 sources 顺序兜底） */
  categoryOrders?: Readonly<CategorySourceOrders>
  /** 四分类独立启用来源（不传时回退到 sources 全局启用，兼容旧调用） */
  categoryEnabled?: Readonly<CategorySourceEnabled>
  /** 策略版本号（供长廊与 M2 后台刮削平滑动态调序与去重） */
  sourcePolicyVersion?: number
}

export interface MoviePermissionPort {
  uid?: string
  revision: number
  signal: AbortSignal
  revoked?: boolean
  preferences: MoviePermissionPreferences
  invalidateOrigin?: (origin: string) => void
}

export interface MovieOshashTarget {
  /** 宿主提供的通用文件标识（与具体存储平台解耦） */
  fileKey: string
  size: number
}

export interface MovieOshashPort {
  compute: (target: MovieOshashTarget, signal: AbortSignal) => Promise<string>
}

export interface MovieTransportFactory {
  /** 匿名无凭据传输（用于 JavBus / JavDB 单文件查询、旧列表与连接测试） */
  anonymous: MovieTransport
  /** 带凭据请求传输（用于 StashDB / ThePornDB 单文件查询与连接测试） */
  credential: MovieTransport
  /** 限长传输（用于 TMDB 单文件查询与连接测试） */
  bounded: MovieTransport
  /** 批量模式严格同源禁重定向 HTML 传输 */
  createBatchHtml?: <Ctx>(source: ConfiguredMovieSource, ctx: Ctx) => MovieTransport
  /** 批量模式严格同源防凭据外泄 API 传输 */
  createBatchApi?: <Ctx>(
    source: ConfiguredMovieSource,
    ctx: Ctx,
    onFailure: (error: unknown) => void,
  ) => MovieTransport
}

export const DEFAULT_STASHDB_CONFIG: Readonly<StashDBConfig> = Object.freeze({
  endpoint: DEFAULT_STASHDB_ENDPOINT,
  apiKey: '',
})

export const DEFAULT_THEPORNDB_CONFIG: Readonly<ThePornDBConfig> = Object.freeze({
  apiKey: '',
})

export function normalizeJavOriginsConfig(value?: unknown): Readonly<JavOrigins> {
  if (typeof value !== 'object' || value === null)
    return DEFAULT_JAV_ORIGINS

  return Object.freeze({
    JavDB: normalizeOrigin('JavDB' in value ? value.JavDB : undefined) ?? DEFAULT_JAV_ORIGINS.JavDB,
    JavBus: normalizeOrigin('JavBus' in value ? value.JavBus : undefined) ?? DEFAULT_JAV_ORIGINS.JavBus,
  })
}

export function normalizeStashDBConfig(stored?: unknown): StashDBConfig {
  if (stored && typeof stored === 'object' && 'endpoint' in stored && 'apiKey' in stored
    && typeof stored.endpoint === 'string' && typeof stored.apiKey === 'string') {
    const endpoint = normalizeStashDBEndpoint(stored.endpoint)
    if (endpoint)
      return { endpoint, apiKey: stored.apiKey.trim() }
  }
  return { ...DEFAULT_STASHDB_CONFIG }
}

export function normalizeThePornDBConfig(value?: unknown): Readonly<ThePornDBConfig> {
  const raw = typeof value === 'string'
    ? value
    : (value && typeof value === 'object' && 'apiKey' in value && typeof value.apiKey === 'string' ? value.apiKey : '')
  const apiKey = raw.trim()
  return apiKey ? Object.freeze({ apiKey }) : DEFAULT_THEPORNDB_CONFIG
}

export function isSupportedHttpsOrigin(origin: string): boolean {
  return origin.startsWith('https://') && normalizeOrigin(origin) === origin
}

export function isSameConfiguredSource(a: ConfiguredMovieSource, b: ConfiguredMovieSource): boolean {
  return a.id === b.id
    && a.origin === b.origin
    && a.configId === b.configId
    && a.allowedImageOrigins.length === b.allowedImageOrigins.length
    && a.allowedImageOrigins.every((origin, index) => origin === b.allowedImageOrigins[index])
}

/**
 * 基于统一注册表与配置快照计算所有当前已配置的外部影片源及其受信任图床白名单。
 */
export function resolveConfiguredSources(snapshot: MovieSourceConfigSnapshot): ConfiguredMovieSource[] {
  const sources: ConfiguredMovieSource[] = []
  const configIds = snapshot.sourceConfigIds

  for (const entry of MOVIE_SOURCE_REGISTRY) {
    if (entry.id === 'JavBus' || entry.id === 'JavDB') {
      const origin = snapshot.javOrigins[entry.id]
      const configId = configIds?.[entry.id]
      sources.push({
        id: entry.id,
        origin,
        allowedImageOrigins: resolveSourceImageOrigins(entry.id, origin),
        ...(configId ? { configId } : {}),
      })
    }
    else if (entry.authType === 'none') {
      const configId = configIds?.[entry.id]
      sources.push({
        id: entry.id,
        origin: entry.defaultOrigin,
        allowedImageOrigins: resolveSourceImageOrigins(entry.id, entry.defaultOrigin),
        ...(configId ? { configId } : {}),
      })
    }
    else if (entry.id === 'StashDB') {
      const { apiKey, endpoint } = snapshot.stashDB
      if (apiKey && endpoint.startsWith('https://')) {
        try {
          const { origin } = new URL(endpoint)
          const configId = configIds?.StashDB
          sources.push({
            id: 'StashDB',
            origin,
            allowedImageOrigins: resolveSourceImageOrigins('StashDB', origin),
            ...(configId ? { configId } : {}),
          })
        }
        catch {}
      }
    }
    else if (entry.id === 'ThePornDB') {
      if (snapshot.thePornDB.apiKey) {
        const configId = configIds?.ThePornDB
        sources.push({
          id: 'ThePornDB',
          origin: THE_PORN_DB_API_ORIGIN,
          allowedImageOrigins: resolveSourceImageOrigins('ThePornDB', THE_PORN_DB_API_ORIGIN),
          ...(configId ? { configId } : {}),
        })
      }
    }
    else if (entry.id === 'TMDB') {
      const configId = snapshot.tmdb?.configId
      if (configId) {
        sources.push({
          id: 'TMDB',
          origin: TMDB_API_ORIGIN,
          allowedImageOrigins: resolveSourceImageOrigins('TMDB', TMDB_API_ORIGIN),
          configId,
        })
      }
    }
  }

  return sources
}

/**
 * 基于可用源列表、已授权项与排序偏好归一化最终生效的权限配置（仅保留标准 HTTPS 主站且与当前配置完全吻合的来源）。
 */
export function normalizeAuthorizedSources(
  available: readonly ConfiguredMovieSource[],
  selected: readonly ConfiguredMovieSource[],
  order: readonly MovieSourceId[],
  nfo: boolean,
): { order: MovieSourceId[], preferences: MoviePermissionPreferences } {
  const names = normalizeMovieSourceOrder(order)
  const sources = names.flatMap(id => available.filter(source =>
    source.id === id
    && isSupportedHttpsOrigin(source.origin)
    && selected.some(item => isSameConfiguredSource(item, source))))
  return {
    order: names,
    preferences: { nfo, online: sources.length > 0, sources },
  }
}
