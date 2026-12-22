import type { OriginChallengeGuard, StashDBClientConfig } from '@115master/movie-source'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import { DEFAULT_JAV_ORIGINS } from '@115master/movie-source'
import { createMovieSourceClient } from '@115master/movie-source/service'
import { tmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

const hostMovieCacheOptions = {
  cache: dataCache,
  ttlMs: MOVIE_CACHE_TTL_MS,
  negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
} as const

export function createHostJavBusClient(
  baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus,
  options?: { allowRedirect?: boolean, challengeGuard?: OriginChallengeGuard },
) {
  return createMovieSourceClient('JavBus', { baseUrl, ...options }, gmAnonymousTransport, hostMovieCacheOptions)
}

export function createHostJavDBClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) {
  return createMovieSourceClient('JavDB', { baseUrl }, gmAnonymousTransport, hostMovieCacheOptions)
}

export function createHostStashDBClient(config: Readonly<StashDBClientConfig>) {
  return createMovieSourceClient('StashDB', config, gmRequestTransport, hostMovieCacheOptions)
}

export function createHostThePornDBClient(config: Readonly<ThePornDBConfig>) {
  return createMovieSourceClient('ThePornDB', config, gmRequestTransport, hostMovieCacheOptions)
}

export function createHostTmdbClient(configId: string) {
  return createMovieSourceClient('TMDB', {
    configId,
    getToken: () => tmdbToken(configId),
  }, gmBoundedTransport, hostMovieCacheOptions)
}
