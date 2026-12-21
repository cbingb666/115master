import type { PlayerDriverEnvironment } from './environment.js'
import { createCdnBlobModuleLoader, npmCdnUrl } from '@115master/shared/cdn'
import manifest from '../package.json' with { type: 'json' }

export const libmediaPackage = '@cbingb666/libmedia'
export const libmediaVersion = manifest.dependencies[libmediaPackage]

// Pin the same avplayer.js bytes for the CDN and local mirrors.
export const avPlayerIntegrity = 'sha256-yQZPKztKJocZH0Uo3uQuzAZ980vZnFbjTrU4eU3kz7g='

type AvPlayerModule = Pick<typeof import('@libmedia/avplayer'), 'default' | 'Events'>

const loadAvPlayerBlobModule = createCdnBlobModuleLoader<AvPlayerModule>({
  pkgName: libmediaPackage,
  integrity: avPlayerIntegrity,
  credentials: 'omit',
  resolveUrl: baseUrl => npmCdnUrl({
    pkg: libmediaPackage,
    version: libmediaVersion,
    path: 'avplayer.js',
    baseUrl,
  }),
})

export function getAvPlayerWasmBaseUrl(environment: Pick<PlayerDriverEnvironment, 'libmediaBaseUrl' | 'wasmBaseUrl'>): string {
  if (environment.wasmBaseUrl)
    return environment.wasmBaseUrl.replace(/\/+$/, '')

  return npmCdnUrl({
    pkg: libmediaPackage,
    version: libmediaVersion,
    path: 'wasm',
    baseUrl: environment.libmediaBaseUrl,
  })
}

export function loadAvPlayerModule(environment: Pick<PlayerDriverEnvironment, 'libmediaBaseUrl' | 'loadModule'>, frame?: HTMLIFrameElement) {
  return loadAvPlayerBlobModule({
    baseUrl: environment.libmediaBaseUrl,
    loadModule: environment.loadModule,
    frame,
  })
}
