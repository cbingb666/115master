import type { IRequest } from '@115master/shared'
import type { ErrorResult } from '../core/error.ts'
import { describe, expect, it, vi } from 'vitest'
import { FileApiClient } from '../clients/file/client.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115Error, Drive115ErrorCode } from '../core/error.ts'

const GET_HISTORY_PARAMS = {
  category: '1' as const,
  share_id: '0',
  pick_code: 'abc123',
  fetch: 'one' as const,
}

const POST_HISTORY_DATA = {
  category: '1' as const,
  share_id: '0',
  pick_code: 'abc123',
  op: 'update' as const,
  time: 128,
  definition: '0' as const,
}

function jsonResponse(data: unknown, init?: ResponseInit): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(data), init))
}

function createClient(get = vi.fn(), post = vi.fn()) {
  const fetchRequest: IRequest = { get, post, request: vi.fn() }
  const onError = vi.fn()
  return {
    client: new FileApiClient({
      fetchRequest,
      proApiRequest: fetchRequest,
      crypto115: new Crypto115(),
      onError,
    }),
    get,
    post,
    onError,
  }
}

describe('files/history client methods', () => {
  it('getFilesHistory omits undefined signal by default and forwards signal when provided', async () => {
    const get = vi.fn(() => jsonResponse({ state: true, data: { time: 42 } }))
    const { client } = createClient(get)

    const first = await client.getFilesHistory(GET_HISTORY_PARAMS)
    expect(first.state).toBe(true)
    expect(get.mock.calls[0]?.[0]).toBe('https://webapi.115.com/files/history')
    expect(get.mock.calls[0]?.[1]).toEqual({ params: GET_HISTORY_PARAMS })
    expect('signal' in get.mock.calls[0]![1]).toBe(false)

    const controller = new AbortController()
    await client.getFilesHistory(GET_HISTORY_PARAMS, { signal: controller.signal })
    expect(get.mock.calls[1]?.[1]).toEqual({
      params: GET_HISTORY_PARAMS,
      signal: controller.signal,
    })
  })

  it('updateFilesHistory omits optional keys by default and forwards keepalive and signal when provided', async () => {
    const post = vi.fn(() => jsonResponse({ state: true }))
    const { client } = createClient(vi.fn(), post)

    const first = await client.updateFilesHistory(POST_HISTORY_DATA)
    expect(first.state).toBe(true)
    expect(post.mock.calls[0]?.[0]).toBe('https://webapi.115.com/files/history')
    expect(post.mock.calls[0]?.[1]).toEqual({ data: POST_HISTORY_DATA })
    expect('keepalive' in post.mock.calls[0]![1]).toBe(false)
    expect('signal' in post.mock.calls[0]![1]).toBe(false)

    const controller = new AbortController()
    await client.updateFilesHistory(POST_HISTORY_DATA, {
      keepalive: true,
      signal: controller.signal,
    })
    expect(post.mock.calls[1]?.[1]).toEqual({
      data: POST_HISTORY_DATA,
      keepalive: true,
      signal: controller.signal,
    })
  })

  it.each([
    {
      label: 'CaptchaRequired (911)',
      response: () => jsonResponse({ state: false, errNo: 911, error: '请输入验证码' }),
      expectedCode: Drive115ErrorCode.CaptchaRequired,
    },
    {
      label: 'SessionExpired (990001)',
      response: () => jsonResponse({ state: false, errNo: 990001, error: '登录过期' }),
      expectedCode: Drive115ErrorCode.SessionExpired,
    },
    {
      label: 'business RateLimited (590075)',
      response: () => jsonResponse({ state: false, errNo: 590075, error: '操作过于频繁' }),
      expectedCode: Drive115ErrorCode.RateLimited,
    },
    {
      label: 'HTTP 429',
      response: () => Promise.resolve(new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': '10' },
      })),
      expectedCode: Drive115ErrorCode.RateLimited,
    },
    {
      label: 'WAF HTML response',
      response: () => Promise.resolve(new Response('<html><body>安全防护：访问被阻断</body></html>', {
        status: 200,
      })),
      expectedCode: Drive115ErrorCode.RateLimited,
    },
  ])('updateFilesHistory with silentGlobalError skips onError while still throwing $label', async ({ response, expectedCode }) => {
    const { client, onError } = createClient(vi.fn(), vi.fn(response))

    const error = await client.updateFilesHistory(POST_HISTORY_DATA, {
      silentGlobalError: true,
    }).catch(e => e)

    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(expectedCode)
    expect(onError).not.toHaveBeenCalled()
  })

  it('updateFilesHistory notifies onError by default when silentGlobalError is omitted or false', async () => {
    const post = vi.fn(() => Promise.resolve(new Response('Too Many Requests', {
      status: 429,
      headers: { 'Retry-After': '8' },
    })))
    const { client, onError } = createClient(vi.fn(), post)

    const firstError = await client.updateFilesHistory(POST_HISTORY_DATA).catch(e => e)
    expect(firstError).toBeInstanceOf(Drive115Error)
    expect(firstError.code).toBe(Drive115ErrorCode.RateLimited)
    expect(firstError.retryAfterMs).toBe(8000)
    expect(onError).toHaveBeenCalledTimes(1)
    expect((onError.mock.calls[0]?.[0] as ErrorResult).retryAfterMs).toBe(8000)

    const secondError = await client.updateFilesHistory(POST_HISTORY_DATA, {
      silentGlobalError: false,
    }).catch(e => e)
    expect(secondError).toBeInstanceOf(Drive115Error)
    expect(secondError.code).toBe(Drive115ErrorCode.RateLimited)
    expect(onError).toHaveBeenCalledTimes(2)
  })
})
