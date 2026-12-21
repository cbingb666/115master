import { ScraperError } from '../model/errors.ts'

export type MovieLookupStatus = 'ready' | 'incomplete' | 'ambiguous' | 'unavailable'
export type MovieLookupFailureStatus = Exclude<MovieLookupStatus, 'ready'>
export type MovieLookupErrorKind = 'verification' | 'redirect'

export interface MovieLookupErrorOptions {
  retryAt?: number
  reason?: string
  kind?: MovieLookupErrorKind
  cause?: unknown
}

export const DEFAULT_MOVIE_FAILURE_FALLBACK = '请求失败，未取得可确认的响应状态。请检查网络和脚本管理器的访问权限'

export class MovieLookupError extends Error {
  readonly status: MovieLookupFailureStatus
  readonly retryAt?: number
  readonly reason?: string
  readonly kind?: MovieLookupErrorKind

  constructor(status: MovieLookupFailureStatus, options: MovieLookupErrorOptions = {}) {
    super(status, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'MovieLookupError'
    this.status = status
    this.retryAt = options.retryAt
    this.reason = options.reason
    this.kind = options.kind
  }
}

export function parseRetryAfter(
  header?: string | null,
  now: number = Date.now(),
  fallbackMs: number = 30_000,
): number {
  const trimmed = header?.trim()
  if (trimmed && /^\d+$/.test(trimmed))
    return now + Number(trimmed) * 1000
  const date = Date.parse(trimmed ?? '')
  return Number.isFinite(date) && date > now ? date : now + fallbackMs
}

/** 只返回固定文案和可确认的状态码，避免底层请求异常泄露完整 URL 或凭据。 */
export function formatMovieFailureReason(
  error: unknown,
  fallback: string = DEFAULT_MOVIE_FAILURE_FALLBACK,
): string {
  if (error instanceof MovieLookupError || error instanceof ScraperError)
    return error.reason ?? (error.retryAt ? '请求过于频繁，正在等待恢复' : '无法读取资料')

  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600) {
    if (status === 429)
      return '请求过于频繁（HTTP 429）'
    if (status === 401 || status === 403)
      return `访问被拒绝（HTTP ${status}），请检查对应来源的访问权限`
    return `服务器返回 HTTP ${status}`
  }

  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.message === '请求超时')
      return '请求超时'
    if (error instanceof SyntaxError || error.message === 'invalid')
      return '无法解析返回的资料'
    if (error.message === 'unsafe')
      return '无法安全读取响应'
    if (error.message === 'redirect')
      return '服务器返回重定向，长廊不跟随跳转'
    if (error.message === 'length' || error.message === '响应内容超出大小限制')
      return '返回内容的大小不符合要求'
    if (error.message === 'range')
      return '视频分片范围不符合要求'
    if (error.message === 'cache')
      return '预览缓存空间不足'
  }

  return fallback
}

export function normalizeMovieLookupError(cause: unknown): MovieLookupError {
  if (cause instanceof MovieLookupError)
    return cause

  if (cause instanceof ScraperError) {
    if (cause.code === 'ambiguous')
      return new MovieLookupError('ambiguous', { retryAt: cause.retryAt, reason: cause.reason, cause })
    if (cause.kind === 'incomplete')
      return new MovieLookupError('incomplete', { retryAt: cause.retryAt, reason: cause.reason, cause })
    if (cause.code === 'challenge' || cause.kind === 'verification')
      return new MovieLookupError('unavailable', { retryAt: cause.retryAt, reason: cause.reason, kind: 'verification', cause })
    if (cause.kind === 'redirect')
      return new MovieLookupError('unavailable', { retryAt: cause.retryAt, reason: cause.reason, kind: 'redirect', cause })
    if (cause.httpStatus !== undefined)
      return new MovieLookupError('unavailable', { retryAt: cause.retryAt, reason: formatMovieFailureReason({ status: cause.httpStatus }), cause })
    return new MovieLookupError('unavailable', { retryAt: cause.retryAt, reason: cause.reason ?? formatMovieFailureReason(cause), cause })
  }

  return new MovieLookupError('unavailable', { reason: formatMovieFailureReason(cause), cause })
}

export function formatMovieFailureDetail(stage: string, failure: MovieLookupError): string {
  if (failure.reason)
    return failure.reason
  if (failure.retryAt)
    return '请求过于频繁，正在等待恢复'
  if (failure.status === 'ambiguous')
    return stage === 'NFO' ? '同名资料存在冲突，无法确认对应文件' : '无法确认唯一匹配的影片编号'
  if (failure.status === 'incomplete')
    return stage === 'NFO' ? '目录或本地资料不完整，无法确认对应文件' : '返回的影片资料不完整'
  return '资料不可用，无法确认返回内容是否符合要求'
}

export function formatMovieFailure(stage: string, cause: unknown): {
  error: MovieLookupError
  detail: string
} {
  const error = normalizeMovieLookupError(cause)
  return {
    error,
    detail: `${stage} · ${formatMovieFailureDetail(stage, error)}`,
  }
}
