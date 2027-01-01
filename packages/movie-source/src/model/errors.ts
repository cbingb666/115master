import type { MovieSourceResult } from './types.ts'

export type ScraperErrorCode
  = | 'not_found'
    | 'ambiguous'
    | 'challenge'
    | 'rate_limited'
    | 'queue_timeout'
    | 'unauthorized'
    | 'network'
    | 'invalid_data'

export type ScraperErrorKind = 'verification' | 'redirect' | 'incomplete'

export interface ScraperErrorOptions {
  retryAt?: number
  httpStatus?: number
  reason?: string
  kind?: ScraperErrorKind
  cause?: unknown
}

export class ScraperError extends Error {
  readonly code: ScraperErrorCode
  readonly retryAt?: number
  readonly httpStatus?: number
  readonly reason?: string
  readonly kind?: ScraperErrorKind

  constructor(code: ScraperErrorCode, message?: string, options: ScraperErrorOptions = {}) {
    super(message ?? options.reason ?? code, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'ScraperError'
    this.code = code
    this.retryAt = options.retryAt
    this.httpStatus = options.httpStatus
    this.reason = options.reason
    this.kind = options.kind
  }
}

export function isScraperError(error: unknown, code?: ScraperErrorCode): error is ScraperError {
  return error instanceof ScraperError && (code === undefined || error.code === code)
}

export class AmbiguousMediaError extends ScraperError {
  constructor(readonly candidates: MovieSourceResult[]) {
    super('ambiguous', '有多个同名版本，请选择年份。')
  }
}
