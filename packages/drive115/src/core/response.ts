import type { z } from 'zod'
import { URL_115 } from '../share/constant.ts'
import { Drive115Error, Drive115ErrorCode } from './error.ts'

const CAPTCHA_URL = new URL(
  '/?ac=security_code&type=web',
  URL_115.CAPTCHA_API,
).href

const WAF_HTML_PATTERN = /访问过于频繁|请求被拦截|访问被阻断|安全威胁|安全防护/
const RATE_LIMIT_MESSAGE_PATTERN = /操作(?:太|过于)频繁/
const NUMERIC_SECONDS_PATTERN = /^\d+(?:\.\d+)?$/

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue)
    return undefined

  const trimmed = headerValue.trim()
  if (!trimmed)
    return undefined

  if (NUMERIC_SECONDS_PATTERN.test(trimmed)) {
    const seconds = Number(trimmed)
    return seconds > 0 ? Math.round(seconds * 1000) : undefined
  }

  const timestamp = Date.parse(trimmed)
  if (Number.isNaN(timestamp))
    return undefined

  const delayMs = timestamp - Date.now()
  return delayMs > 0 ? delayMs : undefined
}

/**
 * 解析 HTTP Response 为 JSON，并在边界处识别限流、WAF 拦截、未登录与非 JSON 响应。
 */
export async function parseJsonResponse(response: Response): Promise<unknown> {
  const retryAfterMs = parseRetryAfterMs(response.headers?.get('Retry-After') ?? null)
  const url = response.url || undefined
  const statusCode = response.status || undefined

  if (response.status === 429) {
    throw new Drive115Error('请求过于频繁，请稍后再试', Drive115ErrorCode.RateLimited, {
      statusCode: 429,
      retryAfterMs,
      retryable: true,
      url,
    })
  }

  if (response.status === 405) {
    throw new Drive115Error('请求被风控拦截，请稍后再试', Drive115ErrorCode.RateLimited, {
      statusCode: 405,
      retryAfterMs,
      retryable: true,
      url,
    })
  }

  if (response.status === 401) {
    throw new Drive115Error('登录已过期，请重新登录', Drive115ErrorCode.SessionExpired, {
      statusCode: 401,
      url,
    })
  }

  const text = await response.text()

  if (!response.ok) {
    if (WAF_HTML_PATTERN.test(text)) {
      throw new Drive115Error('请求被风控拦截，请稍后再试', Drive115ErrorCode.RateLimited, {
        statusCode,
        retryAfterMs,
        retryable: true,
        url,
      })
    }

    throw new Drive115Error(`HTTP ${response.status}`, Drive115ErrorCode.NetworkError, {
      statusCode: response.status,
      retryable: response.status >= 500,
      url,
    })
  }

  try {
    return JSON.parse(text)
  }
  catch (cause) {
    if (WAF_HTML_PATTERN.test(text)) {
      throw new Drive115Error('请求被风控拦截，请稍后再试', Drive115ErrorCode.RateLimited, {
        statusCode,
        retryAfterMs,
        retryable: true,
        url,
      })
    }

    throw new Drive115Error(
      cause instanceof Error ? `Invalid JSON response: ${cause.message}` : 'Invalid JSON response',
      Drive115ErrorCode.DecodeError,
      {
        statusCode,
        url,
        cause,
      },
    )
  }
}

function captcha(data: Record<string, unknown>) {
  const nested = data.data
  const value = nested && typeof nested === 'object'
    ? (nested as Record<string, unknown>).url
    : undefined
  const url = typeof value === 'string' && value.trim() ? value : data.url

  return typeof url === 'string' && url.trim() ? url : CAPTCHA_URL
}

/**
 * 统一响应类型
 *
 * 保留后端原始字段，同时收敛错误字段到 code / message
 */
export type Drive115Response<T> = T & {
  state: boolean
  code: number
  message: string
}

/**
 * 将后端不一致的响应形状收敛为 Drive115Response
 *
 * 同时执行通用错误码检查（SessionExpired 等）和可选的 Zod schema 校验
 */
export function normalizeResponse<T>(
  raw: unknown,
  schema?: z.ZodType<T>,
): Drive115Response<T> {
  if (!raw || typeof raw !== 'object') {
    throw new Drive115Error(
      `Invalid response: ${JSON.stringify(raw)}`,
      Drive115ErrorCode.DecodeError,
    )
  }

  const data = raw as Record<string, unknown>
  const state = Boolean(data.state)
  const code = Number(data.errNo ?? data.errcode ?? data.code ?? data.msg_code ?? 0)
  const message
    = typeof data.error === 'string' && data.error.length > 0
      ? data.error
      : typeof data.error_msg === 'string'
        ? data.error_msg
        : typeof data.message === 'string'
          ? data.message
          : ''

  // 通用错误码检查
  if (code === Drive115ErrorCode.SessionExpired) {
    throw new Drive115Error('登录已过期，请重新登录', Drive115ErrorCode.SessionExpired)
  }

  if (code === Drive115ErrorCode.CaptchaRequired) {
    throw new Drive115Error(
      message || '操作过于频繁，请通过人机验证',
      Drive115ErrorCode.CaptchaRequired,
      { details: { verifyUrl: captcha(data) } },
    )
  }

  if (!state && (code === Drive115ErrorCode.RateLimited || RATE_LIMIT_MESSAGE_PATTERN.test(message))) {
    throw new Drive115Error(
      message || '操作过于频繁，请稍后再试',
      Drive115ErrorCode.RateLimited,
      { retryable: true },
    )
  }

  // Schema 校验
  if (schema) {
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      throw new Drive115Error(
        `Response validation failed: ${parsed.error.message}`,
        Drive115ErrorCode.DecodeError,
        { cause: parsed.error },
      )
    }
    return { ...parsed.data, state, code, message } as Drive115Response<T>
  }

  return { ...data, state, code, message } as Drive115Response<T>
}
