import type { Plugin } from 'vite'
import process from 'node:process'
import {
  resolveCredentialsSync,
  STASHDB_API_KEY_ENV,
  STASHDB_ENDPOINT_ENV,
  THEPORNDB_API_KEY_ENV,
  TMDB_API_KEY_ENV,
} from '@115master/node-runtime/credentials'

export interface DevSourceKeys {
  STASHDB_ENDPOINT?: string
  STASHDB_API_KEY?: string
  THEPORNDB_API_KEY?: string
  TMDB_API_KEY?: string
}

export interface ResolveDevSourceKeysOptions {
  env?: NodeJS.ProcessEnv
  filePath?: string
  checkPermissions?: boolean
  onWarning?: (message: string) => void
}

const DEV_SOURCE_KEYS = [
  STASHDB_ENDPOINT_ENV,
  STASHDB_API_KEY_ENV,
  THEPORNDB_API_KEY_ENV,
  TMDB_API_KEY_ENV,
] as const

export const DEV_SOURCE_CORS_ORIGINS = ['https://115.com', 'https://dl.115cdn.net']

/**
 * Resolve dev movie-source keys from process environment > global credentials.env.
 * Never reads or returns MASTER_115_COOKIE. Enforces StashDB same-origin override safety.
 */
export function resolveDevSourceKeys(options: ResolveDevSourceKeysOptions = {}): DevSourceKeys | undefined {
  const env = options.env ?? process.env
  const resolved = resolveCredentialsSync(DEV_SOURCE_KEYS, {
    env,
    filePath: options.filePath,
    checkPermissions: options.checkPermissions,
  })

  let stashEndpoint: string | undefined
  let stashApiKey: string | undefined
  let thePornDBApiKey: string | undefined
  let tmdbApiKey: string | undefined

  if (resolved.ok) {
    stashEndpoint = resolved.values[STASHDB_ENDPOINT_ENV]
    stashApiKey = resolved.values[STASHDB_API_KEY_ENV]
    thePornDBApiKey = resolved.values[THEPORNDB_API_KEY_ENV]
    tmdbApiKey = resolved.values[TMDB_API_KEY_ENV]
  }
  else {
    options.onWarning?.(`[115master:dev-source-keys] 已忽略不可用的凭据文件（${resolved.code}）：${resolved.message}`)
    stashEndpoint = env[STASHDB_ENDPOINT_ENV]?.trim()
    stashApiKey = env[STASHDB_API_KEY_ENV]?.trim()
    thePornDBApiKey = env[THEPORNDB_API_KEY_ENV]?.trim()
    tmdbApiKey = env[TMDB_API_KEY_ENV]?.trim()
  }

  if (env[STASHDB_ENDPOINT_ENV] !== undefined && env[STASHDB_API_KEY_ENV] === undefined)
    stashApiKey = undefined

  if (!stashApiKey && !thePornDBApiKey && !tmdbApiKey)
    return undefined

  return {
    STASHDB_ENDPOINT: stashEndpoint || undefined,
    STASHDB_API_KEY: stashApiKey || undefined,
    THEPORNDB_API_KEY: thePornDBApiKey || undefined,
    TMDB_API_KEY: tmdbApiKey || undefined,
  }
}

export function devSourceKeysPlugin(options: ResolveDevSourceKeysOptions = {}): Plugin {
  return {
    name: '115master:dev-source-keys',
    apply: 'serve',
    configResolved({ server, env: client }) {
      const keys = resolveDevSourceKeys({
        onWarning: message => process.stderr.write(`${message}\n`),
        ...options,
      })
      if (!keys)
        return
      server.host = '127.0.0.1'
      server.cors = { origin: [...DEV_SOURCE_CORS_ORIGINS] }
      client.STASHDB_ENDPOINT = keys.STASHDB_ENDPOINT
      client.STASHDB_API_KEY = keys.STASHDB_API_KEY
      client.THEPORNDB_API_KEY = keys.THEPORNDB_API_KEY
      client.TMDB_API_KEY = keys.TMDB_API_KEY
    },
  }
}
