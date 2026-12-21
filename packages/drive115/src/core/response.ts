import type { z } from 'zod'
import { URL_115 } from '../share/constant.ts'
import { Drive115Error, Drive115ErrorCode } from './error.ts'

const CAPTCHA_URL = new URL(
  '/?ac=security_code&type=web',
  URL_115.CAPTCHA_API,
).href

const WAF_MESSAGE_PATTERN = /访问过于频繁|请求被拦截|访问被阻断|安全威胁|安全防护/
const HTML_PAGE_PATTERN = /^\s*<(?:!doctype\s+html\b|html\b|head\b|title\b|body\b)/i
const WAF_PAGE_PATTERN = /\b(?:waf|web application firewall|request blocked)\b/i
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

function responseContext(response: Response, requestUrl?: string) {
  return {
    url: response.url || requestUrl,
    statusCode: response.status || undefined,
  }
}

/** 在读取正文前识别限流、风控和登录失效。 */
export async function readResponseText(response: Response, signal?: AbortSignal, requestUrl?: string): Promise<string> {
  signal?.throwIfAborted()
  if (response.status === 401) {
    void response.body?.cancel().catch(() => {})
    throw new Drive115Error('登录已过期，请重新登录', Drive115ErrorCode.SessionExpired, {
      ...responseContext(response, requestUrl),
    })
  }

  if (response.status === 429 || response.status === 405) {
    void response.body?.cancel().catch(() => {})
    throw new Drive115Error(
      response.status === 429 ? '请求过于频繁，请稍后再试' : '请求被风控拦截，请稍后再试',
      Drive115ErrorCode.RateLimited,
      { ...responseContext(response, requestUrl), retryAfterMs: parseRetryAfterMs(response.headers.get('Retry-After')), retryable: true },
    )
  }

  const text = await response.text()
  signal?.throwIfAborted()
  return text
}

export function checkWafResponse(response: Response, text: string, requestUrl?: string): void {
  if (WAF_MESSAGE_PATTERN.test(text) || (HTML_PAGE_PATTERN.test(text) && WAF_PAGE_PATTERN.test(text))) {
    throw new Drive115Error('请求被风控拦截，请稍后再试', Drive115ErrorCode.RateLimited, {
      ...responseContext(response, requestUrl),
      retryAfterMs: parseRetryAfterMs(response.headers.get('Retry-After')),
      retryable: true,
    })
  }
}

export async function readCheckedText(response: Response, signal?: AbortSignal) {
  const text = await readResponseText(response, signal)
  if (!response.ok) {
    checkWafResponse(response, text)
    throw new Drive115Error(`HTTP ${response.status}`, Drive115ErrorCode.NetworkError, {
      ...responseContext(response),
      retryable: response.status >= 500,
    })
  }
  return text
}

/** 解析普通 JSON 响应。登录的 JSONP 和视频列表有独立的正文格式。 */
export async function parseJsonResponse(response: Response, signal?: AbortSignal): Promise<unknown> {
  const text = await readCheckedText(response, signal)
  try {
    return JSON.parse(text)
  }
  catch (cause) {
    checkWafResponse(response, text)
    throw new Drive115Error(
      'Invalid JSON response',
      Drive115ErrorCode.DecodeError,
      {
        ...responseContext(response),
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

const RAW_RESPONSE_STATE = Symbol('drive115.rawState')

/** 读取规范化前后端返回的原始 `state` 字段证据（避免 `'0'` 等字符串被布尔化后丢失原始类型）。 */
export function getRawResponseState(response: unknown): unknown {
  if (response && typeof response === 'object' && RAW_RESPONSE_STATE in response)
    return (response as Record<symbol, unknown>)[RAW_RESPONSE_STATE]
  if (response && typeof response === 'object' && 'state' in response)
    return (response as { state?: unknown }).state
  return undefined
}

function attachRawState<T extends object>(target: T, rawState: unknown): T {
  Object.defineProperty(target, RAW_RESPONSE_STATE, {
    value: rawState,
    enumerable: false,
    configurable: false,
    writable: false,
  })
  return target
}

function parseResponseState(rawState: unknown): boolean {
  if (typeof rawState === 'boolean')
    return rawState
  if (typeof rawState === 'number')
    return rawState === 1
  if (typeof rawState === 'string') {
    const normalized = rawState.trim().toLowerCase()
    if (normalized === '0' || normalized === 'false' || normalized === '')
      return false
    return normalized === '1' || normalized === 'true'
  }
  return false
}

/**
 * 将后端不一致的响应形状收敛为 Drive115Response
 *
 * 同时执行通用错误码检查（SessionExpired 等）和可选的 Zod schema 校验
 */
export function normalizeResponse<T>(
  raw: unknown,
  schema?: z.ZodType<T>,
  response?: Response,
): Drive115Response<T> {
  if (!raw || typeof raw !== 'object') {
    throw new Drive115Error(
      `Invalid response: ${JSON.stringify(raw)}`,
      Drive115ErrorCode.DecodeError,
    )
  }

  const data = raw as Record<string, unknown>
  const rawState = data.state
  const state = parseResponseState(rawState)
  const code = Number(data.errNo ?? data.errcode ?? data.code ?? data.msg_code ?? 0)
  const message = [data.error, data.error_msg, data.message, data.msg]
    .find((value): value is string => typeof value === 'string' && value.length > 0) ?? ''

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
      {
        retryable: true,
        ...(response && responseContext(response)),
        retryAfterMs: response && parseRetryAfterMs(response.headers.get('Retry-After')),
      },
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
    return attachRawState({ ...parsed.data, state, code, message }, rawState) as Drive115Response<T>
  }

  return attachRawState({ ...data, state, code, message }, rawState) as Drive115Response<T>
}
