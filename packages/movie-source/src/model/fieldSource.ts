import type { MovieSourceProviderMeta, MovieSourceResult } from './types.ts'
import {
  ANILIST_WEB_ORIGIN,
  AVBASE_ORIGIN,
  BANGUMI_WEB_ORIGIN,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_STASHDB_ORIGIN,
  DOUBAN_WEB_ORIGIN,
  IMDB_WEB_ORIGIN,
  isMovieSourceId,
  JUSTWATCH_WEB_ORIGIN,
  LIBREDMM_ORIGIN,
  THE_PORN_DB_WEB_ORIGIN,
  TMDB_WEB_ORIGIN,
  TVMAZE_WEB_ORIGIN,
} from '../registry/index.ts'

export type MovieSourceEntry = Pick<MovieSourceProviderMeta, 'id' | 'detailUrl' | 'snapshot' | 'recordKey'>

export type MovieSourceField = 'title' | 'originalTitle' | 'plot' | 'outline' | 'year' | 'premiered'
  | 'runtime' | 'directors' | 'actors' | 'studios' | 'sets' | 'collection' | 'genres' | 'tags'
  | 'publisher' | 'primaryRating' | 'poster' | 'landscape' | 'fanart' | 'javCode'

/** 只接受本站公开条目。Cinemeta 的 detailUrl 指向 IMDb，自定义镜像也不作为原站链接。 */
const pages: Partial<Record<MovieSourceEntry['id'], [string, RegExp]>> = {
  Douban: [DOUBAN_WEB_ORIGIN, /^\/subject\/[1-9]\d*\/?$/],
  TMDB: [TMDB_WEB_ORIGIN, /^\/(?:movie|tv)\/[1-9]\d*\/?$/],
  IMDb: [IMDB_WEB_ORIGIN, /^\/title\/tt\d+\/?$/],
  TVmaze: [TVMAZE_WEB_ORIGIN, /^\/shows\/[1-9]\d*(?:\/[\w-]+)?\/?$/],
  AniList: [ANILIST_WEB_ORIGIN, /^\/anime\/[1-9]\d*(?:\/[\w-]+)?\/?$/],
  Bangumi: [BANGUMI_WEB_ORIGIN, /^\/subject\/[1-9]\d*\/?$/],
  JustWatch: [JUSTWATCH_WEB_ORIGIN, /^\/[a-z]{2}\/(?:movie|tv-show)\/[\w-]+\/?$/],
  JavDB: [DEFAULT_JAV_ORIGINS.JavDB, /^\/v\/[a-z\d-]+\/?$/i],
  JavBus: [DEFAULT_JAV_ORIGINS.JavBus, /^\/[-A-Z_]*\d[-\w]*\/?$/i],
  AVBase: [AVBASE_ORIGIN, /^\/works\/(?:[\w-]+:)?[\w-]+\/?$/],
  LibreDMM: [LIBREDMM_ORIGIN, /^\/movies\/\d{0,3}[A-Z]{2,12}-\d{2,8}\/?$/],
  StashDB: [DEFAULT_STASHDB_ORIGIN, /^\/scenes\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/?$/i],
  ThePornDB: [THE_PORN_DB_WEB_ORIGIN, /^\/(?:scenes|jav|movies)\/[\w-]+\/?$/],
}

export function movieSourceEntry(provider?: MovieSourceEntry): MovieSourceEntry | undefined {
  if (provider?.id === 'R18.dev')
    return { id: provider.id, snapshot: provider.snapshot, recordKey: provider.recordKey }
  if (!provider || (provider.id !== 'NFO' && !isMovieSourceId(provider.id)))
    return
  const { id, detailUrl } = provider
  const page = pages[id]
  if (page && typeof detailUrl === 'string' && detailUrl.startsWith(page[0]) && page[1].test(detailUrl.slice(page[0].length)))
    return { id, detailUrl }
  return { id }
}

export function movieFieldSource(result: Pick<MovieSourceResult, 'fieldSources' | 'sources' | 'provider'>, field: MovieSourceField): MovieSourceEntry | undefined {
  // 合并结果不能用首选提供者兜底。旧的多来源结果没有字段证据时保持未知。
  return movieSourceEntry(result.fieldSources
    ? result.fieldSources[field]
    : result.sources.length <= 1 ? result.provider : undefined)
}
