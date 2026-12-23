import type { KeyValueCache, MovieSourceId, MovieSourceResult, TmdbQuery } from '../model/types.ts'
import type { MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../providers/types.ts'
import { isScraperError } from '../model/errors.ts'
import { getMovieAvNumber } from '../model/nfo.ts'
import { getMovieCacheKey, getMovieCodeCacheKey, MOVIE_CACHE_NAMESPACE } from './keys.ts'

export const DEFAULT_MOVIE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const DEFAULT_MOVIE_NEGATIVE_TTL_MS = 10 * 60 * 1000

export interface WithMovieCacheOptions {
  /** 统一键值缓存（宿主持久化缓存或包内 createMemoryKeyValueCache） */
  cache: KeyValueCache
  /** 缓存命名空间，默认 'movie' */
  namespace?: string
  /** 命中结果的 TTL（毫秒），默认 7 天 */
  ttlMs?: number
  /** 未找到结果的短负缓存 TTL（毫秒），默认 10 分钟；设为 0 可关闭负缓存 */
  negativeTtlMs?: number
}

export type MovieCacheLookupStatus
  = | { readonly status: 'hit', readonly value: MovieSourceResult }
    | { readonly status: 'negative' }
    | { readonly status: 'miss' }

function isValidCachedResult(providerId: MovieSourceId, result: MovieSourceResult): boolean {
  if (providerId === 'JavDB')
    return Boolean(getMovieAvNumber(result.movie))
  return true
}

/**
 * 只读前置缓存查询：在进入限流桶与熔断检查之前直接区分正缓存命中、有效负缓存命中与未命中，
 * 避免本地缓存命中占用限流槽或被熔断 Open 态阻断。
 */
export async function lookupMovieCacheEntry(
  options: WithMovieCacheOptions,
  sourceId: MovieSourceId,
  query: ProviderLookupQuery,
  lookupOptions: { baseUrl?: string, strict?: boolean, retry?: boolean } = {},
): Promise<MovieCacheLookupStatus> {
  if (lookupOptions.retry)
    return { status: 'miss' }
  const key = getMovieCacheKey(sourceId, query, lookupOptions.baseUrl, Boolean(lookupOptions.strict))
  if (!key)
    return { status: 'miss' }
  const namespace = options.namespace ?? MOVIE_CACHE_NAMESPACE
  let entry: Awaited<ReturnType<KeyValueCache['getEntry']>>
  try {
    entry = await options.cache.getEntry<MovieSourceResult>(namespace, key)
  }
  catch {
    return { status: 'miss' }
  }
  if (!entry)
    return { status: 'miss' }
  const typedEntry = entry as { value: MovieSourceResult | null, negative?: boolean }
  if (typedEntry.negative || typedEntry.value === null || typedEntry.value === undefined)
    return { status: 'negative' }
  if (!isValidCachedResult(sourceId, typedEntry.value))
    return { status: 'miss' }
  return { status: 'hit', value: typedEntry.value }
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
