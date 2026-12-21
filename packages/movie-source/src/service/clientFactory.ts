import type { WithMovieCacheOptions } from '../cache/middleware.ts'
import type { HtmlDocumentParser, MovieSourceId, MovieTransport } from '../model/types.ts'
import type { OriginChallengeGuard } from '../orchestrator/challengeGuard.ts'
import type { StashDBClientConfig } from '../providers/stashdb/client.ts'
import type { ThePornDBConfig } from './config.ts'
import { withMovieCache } from '../cache/middleware.ts'
import { createJavBusClient } from '../providers/javbus/client.ts'
import { createJavDBClient } from '../providers/javdb/client.ts'
import { createStashDBClient } from '../providers/stashdb/client.ts'
import { createThePornDBClient } from '../providers/theporndb/client.ts'
import { createTmdbClient } from '../providers/tmdb/client.ts'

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

export interface MovieSourceClientConfigMap {
  JavBus: JavBusProviderConfig
  JavDB: JavDBProviderConfig
  StashDB: Readonly<StashDBClientConfig>
  ThePornDB: Readonly<ThePornDBConfig>
  TMDB: TmdbProviderConfig
}

export interface MovieSourceClientMap {
  JavBus: ReturnType<typeof createJavBusClient>
  JavDB: ReturnType<typeof createJavDBClient>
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
 * 统一影片源 Provider 工厂：收口 5 个外部数据源实例化与可选缓存中间件装配。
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
