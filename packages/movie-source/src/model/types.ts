import type { ExplicitMediaIds, MediaCategory, MediaIdentity, ParsedMediaIdentity, TmdbQuery } from '@115master/movie-code'
import type { MovieSourceEntry, MovieSourceField } from './fieldSource.ts'
import type { LibreDmmWorkReference, NamedItem, NfoMovie } from './nfo.ts'

export type { ExplicitMediaIds, MediaCategory, MediaIdentity, ParsedMediaIdentity, TmdbQuery }

export type MovieSourceId
  = | 'JavDB'
    | 'JavBus'
    | 'AVBase'
    | 'LibreDMM'
    | 'Douban'
    | 'JustWatch'
    | 'Cinemeta'
    | 'IMDb'
    | 'TVmaze'
    | 'Bangumi'
    | 'AniList'
    | 'TMDB'
    | 'StashDB'
    | 'ThePornDB'

export type MovieSourceCapability = 'code' | 'oshash' | 'tmdbId' | 'titleYear' | 'mediaQuery' | 'tv' | 'anime' | 'comments'

export type MovieSourceAuthType = 'none' | 'apiKey' | 'bearerToken'

/** 独立 HTTP 请求选项（兼容原生 fetch RequestInit 与宿主扩展传输层） */
export type HttpRequestOptions = RequestInit & {
  responseType?: 'text' | 'json' | 'arraybuffer' | 'blob' | 'document' | 'stream'
  timeout?: number
  params?: unknown
  cache?: 'force-cache' | 'no-cache'
  cacheTime?: number
  cacheKey?: string
  cacheStatus?: number[]
  data?: unknown
}

/** 通用 HTTP 传输函数（原生 fetch 可直接传入） */
export type HttpTransport = (url: string, options?: HttpRequestOptions) => Promise<Response>

/** 影片源 HTTP 传输别名（与 HttpTransport 等价） */
export type MovieTransport = HttpTransport

/** 键值缓存条目（与宿主 DataCacheEntry 结构兼容） */
export interface KeyValueCacheEntry<T = unknown> {
  value: T | null
  negative?: boolean
  expiresAt?: number
}

/** 键值缓存条目读取选项 */
export interface KeyValueCacheGetEntryOptions {
  /** 为 true 时即使记录已过期仍返回（不删除），用于离线降级场景 */
  includeExpired?: boolean
}

/** 键值缓存写入选项 */
export interface KeyValueCacheSetOptions {
  /** 过期时长（毫秒） */
  ttlMs: number
  /** 标记为负缓存（如 not_found） */
  negative?: boolean
}

/** 带并发合并与负缓存的拉取选项 */
export interface KeyValueCacheFetchOptions<T> {
  /** 正常结果的缓存时长（毫秒） */
  ttlMs: number
  /** 负缓存时长（毫秒）；未设置或 <= 0 时不写入负缓存 */
  negativeTtlMs?: number
  /** 判断返回值是否按负缓存处理（默认 value === null || value === undefined） */
  isNegative?: (value: T | null | undefined) => boolean
  /** 判断抛出的异常是否应按负缓存处理（返回 true 时写入负缓存并返回 null） */
  isNegativeError?: (error: unknown) => boolean
  /** 跳过已有缓存直接重新拉取 */
  bypassCache?: boolean
  /** 调用方取消信号：若在途请求关联的信号已中止，后续新请求不再复用该在途任务 */
  signal?: AbortSignal
}

/** 包内最小键值缓存端口（与宿主 DataCache 结构兼容） */
export interface KeyValueCache {
  get: <T>(namespace: string, key: string) => Promise<T | null | undefined>
  getEntry: <T>(namespace: string, key: string, options?: KeyValueCacheGetEntryOptions) => Promise<KeyValueCacheEntry<T> | undefined>
  set: <T>(namespace: string, key: string, value: T | null, options: KeyValueCacheSetOptions) => Promise<void>
  cachedFetch: <T>(
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    options: KeyValueCacheFetchOptions<T>,
  ) => Promise<T | null | undefined>
  remove?: (namespace: string, key: string) => Promise<void>
  clearNamespace?: (namespace: string) => Promise<void>
  clear?: () => Promise<void>
}

/** 纯内存键值缓存配置 */
export interface MemoryKeyValueCacheOptions {
  /** 最大缓存条目数，默认 256 */
  maxEntries?: number
  /** 关联生命周期信号；中止时立刻清空全部缓存并阻止后续写入 */
  signal?: AbortSignal
  /** 可注入时钟（默认 Date.now） */
  now?: () => number
}

export interface MovieSourceProviderMeta {
  id: MovieSourceId | 'NFO' | 'R18.dev'
  snapshot?: string
  recordKey?: string
  name: string
  baseUrl?: string
  detailUrl?: string
  searchUrl?: string
}

export interface MovieSourceExtra {
  publishers?: NamedItem[]
  libreDmm?: LibreDmmWorkReference
  viewCount?: number
  downloadCount?: number
}

export interface ArtworkHandle<Ctx = unknown> {
  id: string
  role: 'poster' | 'thumb' | 'fanart' | 'actor'
  actor?: string
  source: string
  online: boolean
  url?: string
  preview?: string
  referer?: string
  load?: (ctx: Ctx) => Promise<Blob | Uint8Array | null>
}

export interface MovieSourceArtwork<Ctx = unknown> {
  poster?: ArtworkHandle<Ctx>
  stills: ArtworkHandle<Ctx>[]
  portraits: ArtworkHandle<Ctx>[]
}

export interface MovieSourceResult<Ctx = unknown> {
  movie: NfoMovie
  provider: MovieSourceProviderMeta
  sources: string[]
  fieldSources?: Partial<Record<MovieSourceField, MovieSourceEntry>>
  artwork?: MovieSourceArtwork<Ctx>
  extra?: MovieSourceExtra
}

export type XmlDocumentParser = (raw: string) => Document
export type HtmlDocumentParser = (html: string) => Document
