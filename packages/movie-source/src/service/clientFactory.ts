import type { WithMovieCacheOptions } from '../cache/middleware.ts'
import type { HtmlDocumentParser, MovieSourceId, MovieTransport } from '../model/types.ts'
import type { OriginChallengeGuard } from '../orchestrator/challengeGuard.ts'
import type { AniListClientOptions } from '../providers/anilist/client.ts'
import type { BangumiClientOptions } from '../providers/bangumi/client.ts'
import type { CinemetaClientOptions } from '../providers/cinemeta/client.ts'
import type { DoubanClientOptions } from '../providers/douban/client.ts'
import type { ImdbClientOptions } from '../providers/imdb/client.ts'
import type { JustWatchClientOptions } from '../providers/justwatch/client.ts'
import type { StashDBClientConfig } from '../providers/stashdb/client.ts'
import type { TvMazeClientOptions } from '../providers/tvmaze/client.ts'
import type { ThePornDBConfig } from './config.ts'
import { withMovieCache } from '../cache/middleware.ts'
import { createAniListClient } from '../providers/anilist/client.ts'
import { createAVBaseClient } from '../providers/avbase/client.ts'
import { createBangumiClient } from '../providers/bangumi/client.ts'
import { createCinemetaClient } from '../providers/cinemeta/client.ts'
import { createDoubanClient } from '../providers/douban/client.ts'
import { createImdbClient } from '../providers/imdb/client.ts'
import { createJavBusClient } from '../providers/javbus/client.ts'
import { createJavDBClient } from '../providers/javdb/client.ts'
import { createJustWatchClient } from '../providers/justwatch/client.ts'
import { createLibreDmmClient } from '../providers/libredmm/client.ts'
import { createStashDBClient } from '../providers/stashdb/client.ts'
import { createThePornDBClient } from '../providers/theporndb/client.ts'
import { createTmdbClient } from '../providers/tmdb/client.ts'
import { createTvMazeClient } from '../providers/tvmaze/client.ts'

export interface JavBusProviderConfig {
  baseUrl?: string
  allowRedirect?: boolean
  includeMicrodata?: boolean
  challengeGuard?: OriginChallengeGuard
  parseHtml?: HtmlDocumentParser
}

export interface JavDBProviderConfig {
  baseUrl?: string
  allowRedirect?: boolean
  includeMicrodata?: boolean
  parseHtml?: HtmlDocumentParser
}

export interface TmdbProviderConfig {
  configId?: string
  getToken: () => string | undefined
}

export type DoubanProviderConfig = Omit<DoubanClientOptions, 'transport'>
export type JustWatchProviderConfig = Omit<JustWatchClientOptions, 'transport'>
export type CinemetaProviderConfig = Omit<CinemetaClientOptions, 'transport'>
export type BangumiProviderConfig = Omit<BangumiClientOptions, 'transport'>
export type ImdbProviderConfig = Omit<ImdbClientOptions, 'transport'>
export type TvMazeProviderConfig = Omit<TvMazeClientOptions, 'transport'>
export type AniListProviderConfig = Omit<AniListClientOptions, 'transport'>

export interface MovieSourceClientConfigMap {
  JavBus: JavBusProviderConfig
  JavDB: JavDBProviderConfig
  AVBase: { parseHtml?: HtmlDocumentParser }
  LibreDMM: Record<string, never>
  Douban: DoubanProviderConfig
  JustWatch: JustWatchProviderConfig
  Cinemeta: CinemetaProviderConfig
  IMDb: ImdbProviderConfig
  TVmaze: TvMazeProviderConfig
  Bangumi: BangumiProviderConfig
  AniList: AniListProviderConfig
  StashDB: Readonly<StashDBClientConfig>
  ThePornDB: Readonly<ThePornDBConfig>
  TMDB: TmdbProviderConfig
}

export interface MovieSourceClientMap {
  JavBus: ReturnType<typeof createJavBusClient>
  JavDB: ReturnType<typeof createJavDBClient>
  AVBase: ReturnType<typeof createAVBaseClient>
  LibreDMM: ReturnType<typeof createLibreDmmClient>
  Douban: ReturnType<typeof createDoubanClient>
  JustWatch: ReturnType<typeof createJustWatchClient>
  Cinemeta: ReturnType<typeof createCinemetaClient>
  IMDb: ReturnType<typeof createImdbClient>
  TVmaze: ReturnType<typeof createTvMazeClient>
  Bangumi: ReturnType<typeof createBangumiClient>
  AniList: ReturnType<typeof createAniListClient>
  StashDB: ReturnType<typeof createStashDBClient>
  ThePornDB: ReturnType<typeof createThePornDBClient>
  TMDB: ReturnType<typeof createTmdbClient>
}

export type MovieSourceClientFactory = <Id extends MovieSourceId>(
  sourceId: Id,
  config: MovieSourceClientConfigMap[Id],
  transport: MovieTransport,
  cacheOptions?: WithMovieCacheOptions,
) => MovieSourceClientMap[Id]

/**
 * 统一影片源 Provider 工厂：收口全部外部数据源实例化与可选缓存中间件装配。
 */
export function createMovieSourceClient<Id extends MovieSourceId>(
  sourceId: Id,
  config: MovieSourceClientConfigMap[Id],
  transport: MovieTransport,
  cacheOptions?: WithMovieCacheOptions,
): MovieSourceClientMap[Id] {
  let client: MovieSourceClientMap[MovieSourceId]
  switch (sourceId) {
    case 'JavBus': {
      const options = config as JavBusProviderConfig
      client = createJavBusClient({
        ...options,
        transport,
      })
      break
    }
    case 'JavDB': {
      const options = config as JavDBProviderConfig
      client = createJavDBClient({
        ...options,
        transport,
      })
      break
    }
    case 'AVBase': {
      const options = config as MovieSourceClientConfigMap['AVBase']
      client = createAVBaseClient({ ...options, transport })
      break
    }
    case 'LibreDMM': {
      client = createLibreDmmClient(transport)
      break
    }
    case 'Douban': {
      const options = config as DoubanProviderConfig
      client = createDoubanClient({
        ...options,
        transport,
      })
      break
    }
    case 'JustWatch': {
      const options = config as JustWatchProviderConfig
      client = createJustWatchClient({
        ...options,
        transport,
      })
      break
    }
    case 'Cinemeta': {
      client = createCinemetaClient({ transport })
      break
    }
    case 'IMDb': {
      client = createImdbClient({ transport })
      break
    }
    case 'TVmaze': {
      client = createTvMazeClient({ transport })
      break
    }
    case 'Bangumi': {
      const options = config as BangumiProviderConfig
      client = createBangumiClient({
        ...options,
        transport,
      })
      break
    }
    case 'AniList': {
      const options = config as AniListProviderConfig
      client = createAniListClient({
        ...options,
        transport,
      })
      break
    }
    case 'StashDB': {
      const options = config as Readonly<StashDBClientConfig>
      client = createStashDBClient(options, transport)
      break
    }
    case 'ThePornDB': {
      const options = config as Readonly<ThePornDBConfig>
      client = createThePornDBClient(options.apiKey, transport)
      break
    }
    case 'TMDB': {
      const options = config as TmdbProviderConfig
      client = createTmdbClient({
        getToken: options.getToken,
        transport,
      })
      break
    }
    default: {
      const _exhaustive: never = sourceId
      return _exhaustive
    }
  }

  return (cacheOptions ? withMovieCache(client, cacheOptions) : client) as MovieSourceClientMap[Id]
}
