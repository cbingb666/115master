import type { IRequest } from '@115master/shared'
import type { ThePornDBMovie } from './thePornDBMovie'
import { requireMovieCode } from './movieCodeMatch.ts'
import { parseThePornDBMovie, parseThePornDBMovieByCode, unwrapThePornDBData } from './thePornDBMovie.ts'

const THE_PORN_DB_API = 'https://api.theporndb.net'
export const THE_PORN_DB_CATEGORIES = ['scenes', 'movies', 'jav'] as const

function isThePornDBUser(payload: unknown): boolean {
  const user = unwrapThePornDBData(payload)
  return !!user && typeof user === 'object' && 'id' in user
    && typeof user.id === 'number' && Number.isSafeInteger(user.id) && user.id > 0
}

const REQUEST_TIMEOUT = 10000
const REQUEST_ERRORS = {
  unauthorized: 'ThePornDB 身份验证失败，请检查「影片外部源」中的 API Key',
  invalid: 'ThePornDB 响应格式无效',
  unreachable: '无法连接到 ThePornDB',
}

type RequestError = keyof typeof REQUEST_ERRORS
type RequestResult = { status: 'ok', payload: unknown } | { status: 'missing' | RequestError }

export class ThePornDBError extends Error {
  readonly code: RequestError

  constructor(code: RequestError) {
    super(REQUEST_ERRORS[code])
    this.code = code
  }
}

export function createThePornDBApi(apiKey: string, send: IRequest['request']) {
  async function request(path: string, signal: AbortSignal): Promise<RequestResult> {
    if (signal.aborted)
      return { status: 'unreachable' }

    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(abort, REQUEST_TIMEOUT)
    try {
      const response = await send(`${THE_PORN_DB_API}${path}`, {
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

  async function testConnection(signal: AbortSignal): Promise<'connected' | RequestError> {
    if (!apiKey.trim())
      return 'invalid'

    const result = await request('/auth/user', signal)
    if (signal.aborted || result.status === 'missing')
      return 'unreachable'
    if (result.status !== 'ok')
      return result.status
    return isThePornDBUser(result.payload) ? 'connected' : 'invalid'
  }

  async function findMovieByOshash(oshash: string, signal: AbortSignal): Promise<ThePornDBMovie | undefined> {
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
      if (result.status !== 'ok')
        throw new ThePornDBError(result.status)

      const movie = parseThePornDBMovie(result.payload, category, hash)
      if (movie)
        return movie
    }
  }

  async function findMovieByCode(code: string, signal: AbortSignal, duration?: number): Promise<ThePornDBMovie | undefined> {
    signal.throwIfAborted()
    const search = requireMovieCode(code)
    if (!apiKey.trim())
      throw new Error('请先在「影片外部源」中配置 ThePornDB')

    const result = await request(`/jav?q=${encodeURIComponent(search)}&per_page=15`, signal)
    signal.throwIfAborted()
    if (result.status === 'missing')
      return
    if (result.status !== 'ok')
      throw new ThePornDBError(result.status)
    return parseThePornDBMovieByCode(result.payload, search, duration)
  }

  return { testConnection, findMovieByOshash, findMovieByCode }
}
