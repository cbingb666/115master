import type { MovieTransport, OriginChallengeGuard, StashDBClientConfig } from '@115master/movie-source'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import { DEFAULT_JAV_ORIGINS, getMemberFlowPolicy } from '@115master/movie-source'
import { createMovieSourceClient } from '@115master/movie-source/service'
import { getEffectiveTmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

const hostMovieCacheOptions = {
  cache: dataCache,
  ttlMs: MOVIE_CACHE_TTL_MS,
  negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
} as const

export function createHostJavBusClient(
  baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus,
  options?: { allowRedirect?: boolean, challengeGuard?: OriginChallengeGuard, transport?: MovieTransport },
) {
  const { transport, ...clientOptions } = options ?? {}
  return createMovieSourceClient(
    'JavBus',
    {
      baseUrl,
      allowRedirect: getMemberFlowPolicy('JavBus').errorSignals.allowRedirect ?? false,
      ...clientOptions,
    },
    transport ?? gmAnonymousTransport,
    hostMovieCacheOptions,
  )
}

export function createHostJavDBClient(
  baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB,
  options?: { allowRedirect?: boolean, transport?: MovieTransport },
) {
  const { transport, ...clientOptions } = options ?? {}
  return createMovieSourceClient(
    'JavDB',
    {
      baseUrl,
      allowRedirect: getMemberFlowPolicy('JavDB').errorSignals.allowRedirect ?? false,
      ...clientOptions,
    },
    transport ?? gmAnonymousTransport,
    hostMovieCacheOptions,
  )
}

export function createHostStashDBClient(
  config: Readonly<StashDBClientConfig>,
  transport: MovieTransport = gmRequestTransport,
) {
  return createMovieSourceClient('StashDB', config, transport, hostMovieCacheOptions)
}

export function createHostThePornDBClient(
  config: Readonly<ThePornDBConfig>,
  transport: MovieTransport = gmRequestTransport,
) {
  return createMovieSourceClient('ThePornDB', config, transport, hostMovieCacheOptions)
}

export function createHostTmdbClient(
  configId: string,
  transport: MovieTransport = gmBoundedTransport,
) {
  return createMovieSourceClient('TMDB', {
    configId,
    getToken: () => getEffectiveTmdbToken(configId),
  }, transport, hostMovieCacheOptions)
}
