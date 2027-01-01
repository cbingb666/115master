import type { MovieSourceId } from '../model/types.ts'
import type { ProviderLookupQuery } from '../providers/types.ts'
import {
  ANILIST_API_ORIGIN,
  AVBASE_ORIGIN,
  BANGUMI_API_ORIGIN,
  CINEMETA_API_ORIGIN,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_STASHDB_ORIGIN,
  DOUBAN_REXXAR_ORIGIN,
  IMDB_SUGGEST_ORIGIN,
  JUSTWATCH_API_ORIGIN,
  LIBREDMM_ORIGIN,
  THE_PORN_DB_WEB_ORIGIN,
  TMDB_WEB_ORIGIN,
  TVMAZE_API_ORIGIN,
} from '../registry/index.ts'

export const MOVIE_CACHE_NAMESPACE = 'movie'
export const ACTRESS_CACHE_NAMESPACE = 'actress'
export const GFRIENDS_CACHE_KEY = 'gfriends:filetree'

const DEFAULT_ORIGINS: Record<MovieSourceId, string> = {
  JavBus: DEFAULT_JAV_ORIGINS.JavBus,
  JavDB: DEFAULT_JAV_ORIGINS.JavDB,
  AVBase: AVBASE_ORIGIN,
  LibreDMM: LIBREDMM_ORIGIN,
  Douban: DOUBAN_REXXAR_ORIGIN,
  JustWatch: JUSTWATCH_API_ORIGIN,
  Cinemeta: CINEMETA_API_ORIGIN,
  IMDb: IMDB_SUGGEST_ORIGIN,
  TVmaze: TVMAZE_API_ORIGIN,
  Bangumi: BANGUMI_API_ORIGIN,
  AniList: ANILIST_API_ORIGIN,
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
  // 旧版 JavDB 正缓存可能只有片名，普通与严格查询都需要重新解析评分行。
  if (sourceId === 'JavDB')
    parts.push('v2')
  if (options?.strict)
    parts.push('strict')
  parts.push(`code=${code.trim().toUpperCase()}`)
  if ((sourceId === 'StashDB' || sourceId === 'ThePornDB') && options?.duration && options.duration > 0)
    parts.push(`dur=${Math.round(options.duration)}`)
  return parts.join('|')
}

/** 构造统一影片源查询缓存键，覆盖全部线上 Provider（code / oshash / tmdb / media） */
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
      prefix.push(`tmdb-id=${query.tmdb.mediaType === 'tv' ? 'tv:' : ''}${query.tmdb.id}`)
      return prefix.join('|')
    }
    const titleKey = JSON.stringify([
      query.tmdb.title,
      query.tmdb.englishTitle ?? '',
      query.tmdb.year ?? '',
    ])
    prefix.push(`${query.tmdb.mediaType === 'tv' ? 'tmdb-tv-title' : 'tmdb-title'}=${titleKey}`)
    if (query.tmdb.mediaType === 'tv' && query.tmdb.season !== undefined)
      prefix.push(`season=s${query.tmdb.season}`)
    return prefix.join('|')
  }

  if (query.media) {
    const mediaKey = JSON.stringify([
      query.media.category,
      query.media.title.trim().toLowerCase(),
      query.media.altTitle?.trim().toLowerCase() ?? '',
      query.media.year ?? '',
      query.media.explicitIds?.douban ?? '',
      query.media.explicitIds?.imdb ?? '',
      query.media.explicitIds?.tmdb ?? '',
    ])
    prefix.push(`media=${mediaKey}`)
    if ((query.media.category === 'tv_episode' || query.media.category === 'anime') && query.media.season !== undefined)
      prefix.push(`season=s${query.media.season}`)
    const animeId = sourceId === 'Bangumi'
      ? query.media.animeIds?.bangumi
      : sourceId === 'AniList' ? query.media.animeIds?.anilist : undefined
    if (animeId)
      prefix.push(`anime-id=${animeId}`)
    if (sourceId === 'IMDb' && query.imdbYearFallback)
      prefix.push('year-fallback')
    return prefix.join('|')
  }

  return undefined
}
