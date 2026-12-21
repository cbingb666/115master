import type { DataCache } from '@115master/shared'
import type { MovieSourceResult, TmdbQuery } from '../model/types.ts'
import type { MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../providers/types.ts'
import { isScraperError } from '../model/errors.ts'
import { getMovieAvNumber } from '../model/nfo.ts'
import { getMovieCacheKey, getMovieCodeCacheKey, MOVIE_CACHE_NAMESPACE } from './keys.ts'

export const DEFAULT_MOVIE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const DEFAULT_MOVIE_NEGATIVE_TTL_MS = 10 * 60 * 1000

export interface WithMovieCacheOptions {
  /** 统一数据缓存（持久化 DataCache 或纯内存 MemoryDataCache） */
  cache: DataCache
  /** 缓存命名空间，默认 'movie' */
  namespace?: string
  /** 命中结果的 TTL（毫秒），默认 7 天 */
  ttlMs?: number
  /** 未找到结果的短负缓存 TTL（毫秒），默认 10 分钟；设为 0 可关闭负缓存 */
  negativeTtlMs?: number
}

function isValidCachedResult(providerId: MovieSourceProvider['id'], result: MovieSourceResult): boolean {
  if (providerId === 'JavDB')
    return Boolean(getMovieAvNumber(result.movie))
  return true
}

/**
 * 为任意无状态 MovieSourceProvider 附加统一缓存中间件：
 * - 支持全部 5 个线上源（JavBus / JavDB / StashDB / ThePornDB / TMDB）
 * - 统一 TTL、not_found 短负缓存与 in-flight 并发合并
 * - 挂载 `getCached(code)` 以支持 `lookupWithCacheFallback` 先查缓存再回退
 */
export function withMovieCache<T extends MovieSourceProvider>(
  provider: T,
  options: WithMovieCacheOptions,
): T {
  const namespace = options.namespace ?? MOVIE_CACHE_NAMESPACE
  const ttlMs = options.ttlMs ?? DEFAULT_MOVIE_CACHE_TTL_MS
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_MOVIE_NEGATIVE_TTL_MS
  const { cache } = options

  async function getCached(code: string): Promise<MovieSourceResult | undefined> {
    const key = getMovieCodeCacheKey(provider.id, code, provider.baseUrl)
    const hit = await cache.get<MovieSourceResult>(namespace, key)
    if (!hit)
      return undefined
    return isValidCachedResult(provider.id, hit) ? hit : undefined
  }

  async function lookup(
    query: ProviderLookupQuery,
    lookupOptions: ProviderLookupOptions,
  ): Promise<MovieSourceResult | undefined> {
    const key = getMovieCacheKey(provider.id, query, provider.baseUrl, Boolean(lookupOptions.strict))
    if (!key)
      return provider.lookup(query, lookupOptions)

    const result = await cache.cachedFetch<MovieSourceResult>(
      namespace,
      key,
      () => provider.lookup(query, lookupOptions),
      {
        ttlMs,
        negativeTtlMs,
        isNegative: value => value === null || value === undefined,
        isNegativeError: error => isScraperError(error, 'not_found'),
        bypassCache: Boolean(lookupOptions.retry),
        signal: lookupOptions.signal,
      },
    )
    if (!result)
      return undefined
    return isValidCachedResult(provider.id, result) ? result : undefined
  }

  const wrapped: Record<string, unknown> = {
    ...(provider as unknown as Record<string, unknown>),
    lookup,
    getCached,
  }

  if ('getInfo' in provider && typeof provider.getInfo === 'function') {
    wrapped.getInfo = (avNumber: string, signal?: AbortSignal) =>
      lookup({ code: avNumber }, { signal: signal ?? new AbortController().signal, strict: false })
  }

  if ('findMovieByCode' in provider && typeof provider.findMovieByCode === 'function') {
    wrapped.findMovieByCode = (code: string, signal: AbortSignal, duration?: number) =>
      lookup({ code, duration }, { signal, strict: false })
  }

  if ('findMovieByOshash' in provider && typeof provider.findMovieByOshash === 'function') {
    wrapped.findMovieByOshash = (oshash: string, signal: AbortSignal) =>
      lookup({ oshash }, { signal, strict: false })
  }

  if ('findMovie' in provider && typeof provider.findMovie === 'function') {
    wrapped.findMovie = (query: TmdbQuery, signal: AbortSignal) =>
      lookup({ tmdb: query }, { signal, strict: false })
  }

  return wrapped as T
}

/** 创建可复用的统一影片缓存查找器 */
export function createCachedMovieLookup(options: WithMovieCacheOptions) {
  function wrap<T extends MovieSourceProvider>(provider: T): T {
    return withMovieCache(provider, options)
  }

  function lookup(
    provider: MovieSourceProvider,
    query: ProviderLookupQuery,
    lookupOptions: ProviderLookupOptions,
  ): Promise<MovieSourceResult | undefined> {
    return wrap(provider).lookup(query, lookupOptions)
  }

  function getCached(provider: MovieSourceProvider, code: string): Promise<MovieSourceResult | undefined> {
    return wrap(provider).getCached!(code)
  }

  return {
    wrap,
    lookup,
    getCached,
  }
}
