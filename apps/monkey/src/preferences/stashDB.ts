import type { StashDBConfig } from '@115master/movie-source/service'
import { normalizeStashDBEndpoint } from '@115master/movie-source'
import { DEFAULT_STASHDB_CONFIG, normalizeStashDBConfig } from '@115master/movie-source/service'

export type { StashDBConfig }
export { DEFAULT_STASHDB_CONFIG, normalizeStashDBConfig, normalizeStashDBEndpoint }

export function getEffectiveStashDBConfig(config: Readonly<StashDBConfig>): Readonly<StashDBConfig> {
  if (config.apiKey || !import.meta.env.DEV)
    return config

  const apiKey = import.meta.env.STASHDB_API_KEY?.trim()
  const endpoint = normalizeStashDBEndpoint(import.meta.env.STASHDB_ENDPOINT || DEFAULT_STASHDB_CONFIG.endpoint)
  return apiKey && config.endpoint === endpoint ? { endpoint, apiKey } : config
}
