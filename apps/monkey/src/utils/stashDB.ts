import type { IRequest } from '@115master/shared'
import type { StashDBConfig } from '@/preferences/stashDB'
import { requireMovieCode } from '@/utils/movieCodeMatch'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseStashDBMovie, parseStashDBMovieByCode, STASH_DB_CODE_QUERY, STASH_DB_MOVIE_QUERY } from '@/utils/stashDBMovie'

const REQUEST_TIMEOUT = 10000
type QueryError = 'unauthorized' | 'invalid' | 'unreachable'
type QueryResult<T> = { data: T, error?: never } | { data?: T, error: QueryError }

export function createStashDBClient({ endpoint, apiKey }: Readonly<StashDBConfig>, send: IRequest['request'] = (url, options) => GMRequestInstance.request(url, options)) {
  async function query<T extends object>(document: string, signal: AbortSignal, variables?: Record<string, unknown>): Promise<QueryResult<T>> {
    if (signal.aborted)
      return { error: 'unreachable' }

    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort)
    const timeout = setTimeout(abort, REQUEST_TIMEOUT)
    try {
      const response = await send(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ApiKey': apiKey },
        body: JSON.stringify({ query: document, variables }),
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

  async function queryMovie(document: string, signal: AbortSignal, variables: Record<string, unknown>) {
    if (!apiKey)
      throw new Error('请先在「影片外部源」中配置 StashDB')

    const { data, error } = await query<Record<string, unknown>>(document, signal, variables)
    signal.throwIfAborted()
    if (error === 'unauthorized')
      throw new Error('StashDB 身份验证失败，请检查「影片外部源」中的 API Key')
    if (error === 'unreachable')
      throw new Error('无法连接到 StashDB')
    if (error)
      throw new Error('StashDB 响应异常，请检查「影片外部源」中的配置')
    return data
  }

  async function findMovieByCode(code: string, signal: AbortSignal, duration?: number) {
    signal.throwIfAborted()
    const search = requireMovieCode(code)
    const data = await queryMovie(STASH_DB_CODE_QUERY, signal, { code: search })
    return parseStashDBMovieByCode(data, search, new URL(endpoint).origin, duration)
  }

  async function findMovieByOshash(oshash: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const hash = oshash.trim().toLowerCase()
    if (!/^[\da-f]{16}$/.test(hash))
      throw new Error('StashDB 查询需要有效的 OSHASH')
    const data = await queryMovie(STASH_DB_MOVIE_QUERY, signal, {
      fingerprints: [[{ hash, algorithm: 'OSHASH' }]],
    })
    return parseStashDBMovie(data.findScenesBySceneFingerprints, hash, new URL(endpoint).origin)
  }

  return { testConnection, findMovieByOshash, findMovieByCode }
}
