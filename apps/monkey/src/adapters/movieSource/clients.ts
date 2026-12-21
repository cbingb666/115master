import type { StashDBClientConfig } from '@115master/movie-source'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import {
  createJavBusClient,
  createJavDBClient,
  createStashDBClient,
  createThePornDBClient,
  createTmdbClient,
  DEFAULT_JAV_ORIGINS,
} from '@115master/movie-source'
import { withMovieCache } from '@115master/movie-source/cache'
import { tmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

const hostMovieCacheOptions = {
  cache: dataCache,
  ttlMs: MOVIE_CACHE_TTL_MS,
  negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
} as const

export function createHostJavBusClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus) {
  return withMovieCache(createJavBusClient({
    baseUrl,
    transport: gmAnonymousTransport,
  }), hostMovieCacheOptions)
}

export function createHostJavDBClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) {
  return withMovieCache(createJavDBClient({
    baseUrl,
    transport: gmAnonymousTransport,
  }), hostMovieCacheOptions)
}

export function createHostStashDBClient(config: Readonly<StashDBClientConfig>) {
  return withMovieCache(createStashDBClient(config, gmRequestTransport), hostMovieCacheOptions)
}

export function createHostThePornDBClient({ apiKey }: Readonly<ThePornDBConfig>) {
  return withMovieCache(createThePornDBClient(apiKey, gmRequestTransport), hostMovieCacheOptions)
}

export function createHostTmdbClient(configId: string) {
  return withMovieCache(createTmdbClient({
    getToken: () => tmdbToken(configId),
    transport: gmBoundedTransport,
  }), hostMovieCacheOptions)
}
