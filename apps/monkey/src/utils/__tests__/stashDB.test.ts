import { afterEach, expect, it, vi } from 'vitest'
import { GMRequestInstance } from '../request/gmRequest'
import { createStashDBClient } from '../stashDB'

vi.mock('../request/gmRequest', () => ({ GMRequestInstance: { request: vi.fn() } }))

const request = vi.mocked(GMRequestInstance.request)
const config = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-stashdb-key' }
const client = createStashDBClient(config)

afterEach(() => {
  request.mockReset()
  vi.useRealTimers()
})

it('仅用 API Key 查询当前用户，拒绝重定向并禁用缓存', async () => {
  request.mockResolvedValueOnce(Response.json({ data: { me: { id: 'example-user' } } }))

  await expect(client.testConnection(new AbortController().signal)).resolves.toBe('connected')
  expect(request).toHaveBeenCalledWith(config.endpoint, expect.objectContaining({
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
    headers: { 'Content-Type': 'application/json', 'ApiKey': config.apiKey },
    body: JSON.stringify({ query: 'query { me { id } }' }),
  }))
})

it.each([
  [401, '{}', 'unauthorized'],
  [403, '{}', 'unauthorized'],
  [200, '{"data":{"me":null},"errors":[{"message":"example"}]}', 'unauthorized'],
  [200, '{"data":{"me":{"id":"example"}},"errors":[{"message":"example-stashdb-key"}]}', 'invalid'],
  [200, '{"data":{"me":{"id":" "}}}', 'invalid'],
  [200, '<html></html>', 'invalid'],
  [503, '{}', 'unreachable'],
] as const)('拒绝异常响应 %i %s 且不透传错误原文', async (status, body, expected) => {
  request.mockResolvedValueOnce(new Response(body, { status }))
  await expect(client.testConnection(new AbortController().signal)).resolves.toBe(expected)
})

it('已取消时不发送密钥', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(client.testConnection(controller.signal)).resolves.toBe('unreachable')
  expect(request).not.toHaveBeenCalled()
})

it.each(['调用方取消', '请求超时'])('%s 时中止底层请求且不透传错误', async (reason) => {
  vi.useFakeTimers()
  const controller = new AbortController()
  request.mockImplementationOnce((_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error(config.apiKey)))
  }))

  const pending = client.testConnection(controller.signal)
  if (reason === '调用方取消')
    controller.abort()
  else
    vi.advanceTimersByTime(10000)

  await expect(pending).resolves.toBe('unreachable')
  expect(vi.getTimerCount()).toBe(0)
})
