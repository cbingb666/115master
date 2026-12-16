export interface StashDBConfig {
  endpoint: string
  apiKey: string
}

export const DEFAULT_STASHDB_CONFIG: Readonly<StashDBConfig> = {
  endpoint: 'https://stashdb.org/graphql',
  apiKey: '',
}

export function normalizeStashDBEndpoint(input: string): string | undefined {
  const endpoint = input.trim()
  if (!/^https?:\/\/[^/?#\s\\]/i.test(endpoint))
    return

  try {
    const url = new URL(endpoint)
    if (!url.username && !url.password)
      return url.href
  }
  catch {}
}

export function normalizeStashDBConfig(stored?: unknown): StashDBConfig {
  if (stored && typeof stored === 'object' && 'endpoint' in stored && 'apiKey' in stored
    && typeof stored.endpoint === 'string' && typeof stored.apiKey === 'string') {
    const endpoint = normalizeStashDBEndpoint(stored.endpoint)
    if (endpoint)
      return { endpoint, apiKey: stored.apiKey.trim() }
  }
  return { ...DEFAULT_STASHDB_CONFIG }
}

export function getEffectiveStashDBConfig(config: Readonly<StashDBConfig>): Readonly<StashDBConfig> {
  if (config.apiKey || !import.meta.env.DEV)
    return config

  const apiKey = import.meta.env.STASHDB_API_KEY?.trim()
  const endpoint = normalizeStashDBEndpoint(import.meta.env.STASHDB_ENDPOINT || DEFAULT_STASHDB_CONFIG.endpoint)
  return apiKey && config.endpoint === endpoint ? { endpoint, apiKey } : config
}
