import type { StashDBConfig } from '@/preferences/stashDB'
import { GMRequestInstance } from '@/utils/request/gmRequest'

const REQUEST_TIMEOUT = 10000
type QueryError = 'unauthorized' | 'invalid' | 'unreachable'
type QueryResult<T> = { data: T, error?: never } | { data?: T, error: QueryError }

export function createStashDBClient({ endpoint, apiKey }: Readonly<StashDBConfig>) {
  async function query<T extends object>(document: string, signal: AbortSignal): Promise<QueryResult<T>> {
    if (signal.aborted)
      return { error: 'unreachable' }

    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort)
    const timeout = setTimeout(abort, REQUEST_TIMEOUT)
    try {
      const response = await GMRequestInstance.request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ApiKey': apiKey },
        body: JSON.stringify({ query: document }),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-cache',
        timeout: REQUEST_TIMEOUT,
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403)
        return { error: 'unauthorized' }
      if (!response.ok)
        return { error: 'unreachable' }

      const payload: { data?: T, errors?: unknown } | null = await response.json().catch(() => null)
      if (!payload?.data || typeof payload.data !== 'object' || Array.isArray(payload.data))
        return { error: 'invalid' }
      if (payload.errors !== undefined && (!Array.isArray(payload.errors) || payload.errors.length))
        return { error: 'invalid', data: payload.data }
      return { data: payload.data }
    }
    catch {
      return { error: 'unreachable' }
    }
    finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  async function testConnection(signal: AbortSignal): Promise<'connected' | QueryError> {
    const { data, error } = await query<{ me?: { id?: unknown } | null }>('query { me { id } }', signal)
    if (data?.me === null)
      return 'unauthorized'
    if (error)
      return error
    const id = data.me?.id
    return typeof id === 'string' && id.trim() ? 'connected' : 'invalid'
  }

  return { testConnection }
}
