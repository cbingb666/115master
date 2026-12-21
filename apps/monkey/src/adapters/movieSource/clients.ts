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
import { tmdbToken } from '@/preferences/tmdb'
import { idbJavCacheAdapter } from './cache'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

export function createHostJavBusClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus) {
  return createJavBusClient({
    baseUrl,
    transport: gmAnonymousTransport,
    cache: idbJavCacheAdapter,
  })
}

export function createHostJavDBClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) {
  return createJavDBClient({
    baseUrl,
    transport: gmAnonymousTransport,
    cache: idbJavCacheAdapter,
  })
}

export function createHostStashDBClient(config: Readonly<StashDBClientConfig>) {
  return createStashDBClient(config, gmRequestTransport)
}

export function createHostThePornDBClient({ apiKey }: Readonly<ThePornDBConfig>) {
  return createThePornDBClient(apiKey, gmRequestTransport)
}

export function createHostTmdbClient(configId: string) {
  return createTmdbClient({
    getToken: () => tmdbToken(configId),
    transport: gmBoundedTransport,
  })
}
