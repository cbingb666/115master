import type { MovieCachePort, MovieSourceId, MovieSourceResult, NfoMovie } from '@115master/movie-source'
import { isMovieSourceId } from '@115master/movie-source'
import { javCache } from '@/utils/cache/javCache'

/** 兼容读取旧版扁平 JavInfo 缓存与新版 MovieSourceResult 缓存，拒绝缺少 provider 的史前格式。 */
export function normalizeCachedMovieResult(value: unknown): MovieSourceResult | undefined {
  if (!value || typeof value !== 'object')
    return undefined

  const record = value as Record<string, unknown>
  const provider = record.provider
  if (!provider || typeof provider !== 'object')
    return undefined

  const providerRecord = provider as Record<string, unknown>
  const rawName = typeof providerRecord.name === 'string' ? providerRecord.name : undefined
  if (!rawName || !isMovieSourceId(rawName))
    return undefined

  const providerMeta = {
    id: rawName as MovieSourceId,
    name: rawName,
    baseUrl: typeof providerRecord.baseUrl === 'string' ? providerRecord.baseUrl : undefined,
    detailUrl: typeof providerRecord.detailUrl === 'string' ? providerRecord.detailUrl : undefined,
    searchUrl: typeof providerRecord.searchUrl === 'string' ? providerRecord.searchUrl : undefined,
  }

  // 新格式：{ movie, provider, sources, extra? }
  if ('movie' in record && record.movie && typeof record.movie === 'object') {
    const sources = Array.isArray(record.sources)
      ? record.sources.filter((item): item is string => typeof item === 'string')
      : [rawName]
    return {
      movie: record.movie as NfoMovie,
      provider: providerMeta,
      sources: sources.length ? sources : [rawName],
      extra: record.extra as MovieSourceResult['extra'],
    }
  }

  /** 旧版 v2 扁平 JavInfo 格式：{ ...NfoMovie, provider, extra? } */
  const { provider: _provider, extra, ...movieFields } = record
  return {
    movie: movieFields as NfoMovie,
    provider: providerMeta,
    sources: [rawName],
    extra: extra as MovieSourceResult['extra'],
  }
}

export const idbJavCacheAdapter: MovieCachePort<MovieSourceResult> = {
  async get(key) {
    const cached = await javCache.get(key)
    if (!cached)
      return undefined
    const normalized = normalizeCachedMovieResult(cached.value)
    if (!normalized) {
      await javCache.remove(key).catch(() => {})
      return undefined
    }
    return normalized
  },
  async set(key, value) {
    await javCache.set(key, value)
  },
  async remove(key) {
    await javCache.remove(key)
  },
}
