import type { MovieSourceId } from '../model/types.ts'
import type { ProviderLookupQuery } from '../providers/types.ts'
import {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_STASHDB_ORIGIN,
  THE_PORN_DB_WEB_ORIGIN,
  TMDB_WEB_ORIGIN,
} from '../registry/index.ts'

export const MOVIE_CACHE_NAMESPACE = 'movie'
export const ACTRESS_CACHE_NAMESPACE = 'actress'
export const GFRIENDS_CACHE_KEY = 'gfriends:filetree'

const DEFAULT_ORIGINS: Record<MovieSourceId, string> = {
  JavBus: DEFAULT_JAV_ORIGINS.JavBus,
  JavDB: DEFAULT_JAV_ORIGINS.JavDB,
  StashDB: DEFAULT_STASHDB_ORIGIN,
  ThePornDB: THE_PORN_DB_WEB_ORIGIN,
  TMDB: TMDB_WEB_ORIGIN,
}

function normalizeOriginPart(sourceId: MovieSourceId, baseUrl?: string): string {
  if (!baseUrl)
    return ''
  const trimmed = baseUrl.replace(/\/+$/, '')
  return trimmed === DEFAULT_ORIGINS[sourceId] ? '' : trimmed
}

/** 构造按番号查询的标准缓存键（供 `getCached(code)` 与 `withMovieCache` 共用） */
export function getMovieCodeCacheKey(
  sourceId: MovieSourceId,
  code: string,
  baseUrl?: string,
  options?: { strict?: boolean, duration?: number },
): string {
  const origin = normalizeOriginPart(sourceId, baseUrl)
  const parts: string[] = [sourceId]
  if (origin)
    parts.push(`origin=${origin}`)
  if (options?.strict)
    parts.push('strict')
  parts.push(`code=${code.trim().toUpperCase()}`)
  if ((sourceId === 'StashDB' || sourceId === 'ThePornDB') && options?.duration && options.duration > 0)
    parts.push(`dur=${Math.round(options.duration)}`)
  return parts.join('|')
}

/** 构造统一影片源查询缓存键，覆盖全部 5 个线上 Provider（code / oshash / tmdb） */
export function getMovieCacheKey(
  sourceId: MovieSourceId,
  query: ProviderLookupQuery,
  baseUrl?: string,
  strict = false,
): string | undefined {
  const origin = normalizeOriginPart(sourceId, baseUrl)
  const prefix: string[] = [sourceId]
  if (origin)
    prefix.push(`origin=${origin}`)
  if (strict)
    prefix.push('strict')

  if (query.code)
    return getMovieCodeCacheKey(sourceId, query.code, baseUrl, { strict, duration: query.duration })

  if (query.oshash) {
    prefix.push(`oshash=${query.oshash.trim().toLowerCase()}`)
    return prefix.join('|')
  }

  if (query.tmdb) {
    if ('id' in query.tmdb) {
      prefix.push(`tmdb-id=${query.tmdb.id}`)
      return prefix.join('|')
    }
    const titleKey = JSON.stringify([
      query.tmdb.title,
      query.tmdb.englishTitle ?? '',
      query.tmdb.year ?? '',
    ])
    prefix.push(`tmdb-title=${titleKey}`)
    return prefix.join('|')
  }

  return undefined
}
