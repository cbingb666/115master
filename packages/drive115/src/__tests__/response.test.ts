import { afterEach, describe, expect, it, vi } from 'vitest'
import { Drive115Error, Drive115ErrorCode } from '../core/error.ts'
import { getRawResponseState, normalizeResponse, parseJsonResponse } from '../core/response.ts'

function captchaError(raw: unknown) {
  try {
    normalizeResponse(raw)
  }
  catch (error) {
    expect(error).toBeInstanceOf(Drive115Error)
    return error as Drive115Error
  }

  throw new Error('Expected normalizeResponse to throw')
}

describe('normalizeResponse', () => {
  it('maps webApi shape to state/code/message', () => {
    const raw = { state: true, errNo: 0, error: '', count: 10 }
    const res = normalizeResponse<typeof raw>(raw)

    expect(res.state).toBe(true)
    expect(res.code).toBe(0)
    expect(res.message).toBe('')
    expect(res.count).toBe(10)
  })

  it('maps normalApi shape using code and error_msg', () => {
    const raw = { state: false, code: 500, errNo: 500, error: '', error_msg: '服务器错误' }
    const res = normalizeResponse<typeof raw>(raw)

    expect(res.state).toBe(false)
    expect(res.code).toBe(500)
    expect(res.message).toBe('服务器错误')
  })

  it('prefers errNo over code', () => {
    const raw = { state: false, errNo: 404, code: 500, error: 'not found' }
    const res = normalizeResponse<typeof raw>(raw)

    expect(res.code).toBe(404)
  })

  it('prefers error over error_msg', () => {
    const raw = { state: false, error: 'first', error_msg: 'second' }
    const res = normalizeResponse<typeof raw>(raw)

    expect(res.message).toBe('first')
  })

  it('throws for non-object responses', () => {
    expect(() => normalizeResponse(null)).toThrow('Invalid response')
    expect(() => normalizeResponse('string')).toThrow('Invalid response')
  })

  it('throws for SessionExpired code', () => {
    const raw = { state: false, errNo: 990001, error: 'expired' }
    expect(() => normalizeResponse(raw)).toThrow('登录已过期')
  })

  it('throws for CaptchaRequired code', () => {
    const raw = { state: false, errNo: 911, error: 'captcha' }
    expect(() => normalizeResponse(raw)).toThrow('captcha')
  })

  it('carries the response verification URL for CaptchaRequired', () => {
    const error = captchaError({
      state: false,
      errcode: 911,
      data: { url: 'https://captchaapi.115.com/custom?token=abc' },
    })

    expect(error.details?.verifyUrl).toBe('https://captchaapi.115.com/custom?token=abc')
  })

  it('uses the web captcha URL when CaptchaRequired has no URL', () => {
    const error = captchaError({ state: false, msg_code: 911 })

    expect(error.details?.verifyUrl).toBe(
      'https://captchaapi.115.com/?ac=security_code&type=web',
    )
  })

  it('throws for CaptchaRequired code with empty error', () => {
    const raw = { state: false, errNo: 911, error: '' }
    expect(() => normalizeResponse(raw)).toThrow('操作过于频繁')
  })

  it('uses message when legacy error fields are absent', () => {
    const raw = { state: false, code: 500, message: '请稍后重试' }
    const res = normalizeResponse<typeof raw>(raw)

    expect(res.message).toBe('请稍后重试')
  })

  it('throws RateLimited for errNo 590075 when state is false', () => {
    const raw = { state: false, errNo: 590075, error: '请求频繁' }
    let caught: unknown
    try {
      normalizeResponse(raw)
    }
    catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Drive115Error)
    const err = caught as Drive115Error
    expect(err.code).toBe(Drive115ErrorCode.RateLimited)
    expect(err.retryable).toBe(true)
    expect(err.action).toBe('retry')
  })

  it.each([
    { state: false, error: '操作过于频繁' },
    { state: false, error_msg: '操作太频繁，请稍后再试' },
  ])('throws RateLimited for rate-limit error message %j', (raw) => {
    let caught: unknown
    try {
      normalizeResponse(raw)
    }
    catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Drive115Error)
    const err = caught as Drive115Error
    expect(err.code).toBe(Drive115ErrorCode.RateLimited)
    expect(err.retryable).toBe(true)
    expect(err.action).toBe('retry')
  })

  it('keeps CaptchaRequired precedence over rate-limit message pattern', () => {
    const error = captchaError({ state: false, errNo: 911, error: '操作过于频繁，请验证' })

    expect(error.code).toBe(Drive115ErrorCode.CaptchaRequired)
    expect(error.action).toBe('verify')
  })

  it('does not throw RateLimited when state is true', () => {
    const res = normalizeResponse({ state: true, errNo: 0, error: '操作过于频繁' })
    expect(res.state).toBe(true)
    expect(getRawResponseState(res)).toBe(true)
  })

  it('does not coerce string "0" or "false" state into true and preserves raw state evidence', () => {
    const zero = normalizeResponse({ state: '0', errNo: 0 })
    expect(zero.state).toBe(false)
    expect(getRawResponseState(zero)).toBe('0')

    const falseStr = normalizeResponse({ state: 'false', errNo: 0 })
    expect(falseStr.state).toBe(false)
    expect(getRawResponseState(falseStr)).toBe('false')
  })
})

describe('parseJsonResponse', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('parses valid JSON responses including payloads containing WAF keywords', async () => {
    const response = new Response(JSON.stringify({
      state: true,
      data: { file_name: '安全防护教程.mp4' },
    }))

    await expect(parseJsonResponse(response)).resolves.toEqual({
      state: true,
      data: { file_name: '安全防护教程.mp4' },
    })
  })

  it('throws RateLimited with numeric Retry-After on HTTP 429', async () => {
    const response = new Response('Too Many Requests', {
      status: 429,
      headers: { 'Retry-After': '15' },
    })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.RateLimited)
    expect(error.statusCode).toBe(429)
    expect(error.retryAfterMs).toBe(15_000)
    expect(error.retryable).toBe(true)
    expect(error.action).toBe('retry')
  })

  it('throws RateLimited with HTTP-date Retry-After on HTTP 429', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'))

    const response = new Response('Too Many Requests', {
      status: 429,
      headers: { 'Retry-After': 'Fri, 01 May 2026 12:00:30 GMT' },
    })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.RateLimited)
    expect(error.statusCode).toBe(429)
    expect(error.retryAfterMs).toBe(30_000)
    expect(error.retryable).toBe(true)
  })

  it('ignores non-positive or invalid Retry-After header values', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'))

    for (const value of ['0', 'Fri, 01 May 2026 11:59:50 GMT', 'not-a-date']) {
      const response = new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': value },
      })
      const error = await parseJsonResponse(response).catch(e => e)
      expect(error).toBeInstanceOf(Drive115Error)
      expect(error.code).toBe(Drive115ErrorCode.RateLimited)
      expect(error.retryAfterMs).toBeUndefined()
    }
  })

  it('throws RateLimited on HTTP 405', async () => {
    const response = new Response('<html>Blocked</html>', {
      status: 405,
      headers: { 'Retry-After': '20' },
    })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.RateLimited)
    expect(error.statusCode).toBe(405)
    expect(error.retryAfterMs).toBe(20_000)
    expect(error.retryable).toBe(true)
  })

  it('throws SessionExpired on HTTP 401', async () => {
    const response = new Response('Unauthorized', { status: 401 })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.SessionExpired)
    expect(error.statusCode).toBe(401)
    expect(error.action).toBe('relogin')
  })

  it.each([
    { status: 200, body: '<html><body>您的访问过于频繁，请稍后重试</body></html>' },
    { status: 403, body: '<html><body>请求被拦截</body></html>' },
    { status: 200, body: '<html><body>访问被阻断</body></html>' },
    { status: 403, body: '<html><body>检测到安全威胁</body></html>' },
    { status: 200, body: '<html><body>阿里云安全防护</body></html>' },
  ])('throws RateLimited for WAF HTML body (status=$status)', async ({ status, body }) => {
    const response = new Response(body, { status })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.RateLimited)
    expect(error.statusCode).toBe(status)
    expect(error.retryable).toBe(true)
  })

  it('throws NetworkError for non-OK non-WAF responses with retryable only for 5xx', async () => {
    const serverError = await parseJsonResponse(new Response('Internal Error', { status: 503 })).catch(e => e)
    expect(serverError).toBeInstanceOf(Drive115Error)
    expect(serverError.code).toBe(Drive115ErrorCode.NetworkError)
    expect(serverError.statusCode).toBe(503)
    expect(serverError.retryable).toBe(true)

    const clientError = await parseJsonResponse(new Response('Not Found', { status: 404 })).catch(e => e)
    expect(clientError).toBeInstanceOf(Drive115Error)
    expect(clientError.code).toBe(Drive115ErrorCode.NetworkError)
    expect(clientError.statusCode).toBe(404)
    expect(clientError.retryable).toBe(false)
  })

  it('throws DecodeError for non-JSON OK responses without WAF patterns', async () => {
    const response = new Response('<html>unexpected page</html>', { status: 200 })

    const error = await parseJsonResponse(response).catch(e => e)
    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.DecodeError)
    expect(error.statusCode).toBe(200)
    expect(error.cause).toBeInstanceOf(SyntaxError)
  })
})
