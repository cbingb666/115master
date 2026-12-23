import type { ScraperError } from '../../model/errors.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MovieSourceProvider, ProviderConnectionStatus, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { requireMovieCode } from '@115master/movie-code'
import { THE_PORN_DB_API_ORIGIN, THE_PORN_DB_WEB_ORIGIN } from '../../registry/index.ts'
import { toProviderHttpError } from '../matching.ts'
import { parseThePornDBMovie, parseThePornDBMovieByCode, THE_PORN_DB_CATEGORIES, unwrapThePornDBData } from './parser.ts'

const REQUEST_TIMEOUT = 10000
const REQUEST_ERRORS = {
  unauthorized: 'ThePornDB 身份验证失败，请检查「影片外部源」中的 API Key',
  invalid: 'ThePornDB 响应格式无效',
  unreachable: '无法连接到 ThePornDB',
}

type RequestError = keyof typeof REQUEST_ERRORS
type RequestResult
  = | { status: 'ok', payload: unknown }
    | { status: 'rate_limited', scraperError: ScraperError }
    | { status: 'missing' | RequestError }

function isThePornDBUser(payload: unknown): boolean {
  const user = unwrapThePornDBData(payload)
  return !!user && typeof user === 'object' && 'id' in user
    && typeof user.id === 'number' && Number.isSafeInteger(user.id) && user.id > 0
}

export class ThePornDBError extends Error {
  readonly code: RequestError

  constructor(code: RequestError) {
    super(REQUEST_ERRORS[code])
    this.code = code
  }
}

export function createThePornDBClient(
  apiKey: string,
  transport: MovieTransport,
): Omit<MovieSourceProvider, 'testConnection'> & {
  testConnection: (signal: AbortSignal) => Promise<ProviderConnectionStatus>
  findMovieByOshash: (oshash: string, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
  findMovieByCode: (code: string, signal: AbortSignal, duration?: number) => Promise<MovieSourceResult | undefined>
} {
  async function request(path: string, signal: AbortSignal): Promise<RequestResult> {
    if (signal.aborted)
      return { status: 'unreachable' }

    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(abort, REQUEST_TIMEOUT)
    try {
      const response = await transport(`${THE_PORN_DB_API_ORIGIN}${path}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey.trim()}`, Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-cache',
        timeout: REQUEST_TIMEOUT,
        signal: controller.signal,
      })
      if (controller.signal.aborted || response.redirected)
        return { status: 'unreachable' }
      if (response.status === 401 || response.status === 403)
        return { status: 'unauthorized' }
      if (response.status === 429)
        return { status: 'rate_limited', scraperError: toProviderHttpError('ThePornDB', response, { sourceId: 'ThePornDB' }) }
      if (response.status === 404)
        return { status: 'missing' }
      if (!response.ok)
        return { status: 'unreachable' }

      const payload: unknown = await response.json().catch(() => undefined)
      if (controller.signal.aborted)
        return { status: 'unreachable' }
      return payload === undefined ? { status: 'invalid' } : { status: 'ok', payload }
    }
    catch {
      return { status: 'unreachable' }
    }
    finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  async function testConnection(signal: AbortSignal): Promise<ProviderConnectionStatus> {
    if (!apiKey.trim())
      return 'invalid'

    const result = await request('/auth/user', signal)
    if (signal.aborted || result.status === 'missing' || result.status === 'rate_limited')
      return 'unreachable'
    if (result.status !== 'ok')
      return result.status
    return isThePornDBUser(result.payload) ? 'connected' : 'invalid'
  }

  async function findMovieByOshash(oshash: string, signal: AbortSignal): Promise<MovieSourceResult | undefined> {
    signal.throwIfAborted()
    const hash = oshash.trim().toLowerCase()
    if (!/^[\da-f]{16}$/.test(hash))
      throw new Error('ThePornDB 查询需要有效的 OSHASH')
    if (!apiKey.trim())
      throw new Error('请先在「影片外部源」中配置 ThePornDB')

    for (const category of THE_PORN_DB_CATEGORIES) {
      const result = await request(`/${category}/hash/${hash}?type=OSHASH`, signal)
      signal.throwIfAborted()
      if (result.status === 'missing')
        continue
      if (result.status === 'rate_limited')
        throw result.scraperError
      if (result.status !== 'ok')
        throw new ThePornDBError(result.status)

      const movie = parseThePornDBMovie(result.payload, category, hash)
      if (movie)
        return movie
    }
    return undefined
  }

  async function findMovieByCode(code: string, signal: AbortSignal, duration?: number): Promise<MovieSourceResult | undefined> {
    signal.throwIfAborted()
    const search = requireMovieCode(code)
    if (!apiKey.trim())
      throw new Error('请先在「影片外部源」中配置 ThePornDB')

    const result = await request(`/jav?q=${encodeURIComponent(search)}&per_page=15`, signal)
    signal.throwIfAborted()
    if (result.status === 'missing')
      return undefined
    if (result.status === 'rate_limited')
      throw result.scraperError
    if (result.status !== 'ok')
      throw new ThePornDBError(result.status)
    return parseThePornDBMovieByCode(result.payload, search, duration)
  }

  async function lookup(lookupQuery: ProviderLookupQuery, options: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (lookupQuery.code) {
      const byCode = await findMovieByCode(lookupQuery.code, options.signal, lookupQuery.duration)
      if (byCode || options.strict)
        return byCode
    }
    if (lookupQuery.oshash && !options.strict)
      return findMovieByOshash(lookupQuery.oshash, options.signal)
    return undefined
  }

  return {
    id: 'ThePornDB',
    baseUrl: THE_PORN_DB_WEB_ORIGIN,
    lookup,
    testConnection,
    findMovieByOshash,
    findMovieByCode,
  }
}
