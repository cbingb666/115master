import { openBridgeMessage, sealBridgeMessage } from '@115master/shared/mcpBridge'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseBridgeRequest, transferMcpSession } from '../sessionBridge'

const mocks = vi.hoisted(() => ({
  cookie: undefined as unknown,
  request: vi.fn(),
}))

vi.mock('$', () => ({
  get GM_cookie() {
    return mocks.cookie
  },
  GM_xmlhttpRequest: mocks.request,
}))

const token = 'a'.repeat(43)
const request = { port: 24680, token }
const sampleCookie = {
  name: 'UID',
  value: 'fixture-user',
  domain: '.115.com',
  path: '/',
  secure: true,
  httpOnly: true,
}

beforeEach(() => {
  mocks.cookie = undefined
  mocks.request.mockReset().mockImplementation((options) => {
    options.onload({ status: 200, finalUrl: options.url })
    return { abort: vi.fn() }
  })
})

afterEach(() => vi.useRealTimers())

it('只接受一个有效的本机端口和桥接令牌', () => {
  expect(parseBridgeRequest('24680', token)).toEqual(request)
  expect(parseBridgeRequest(['24680', '24681'], token)).toBeUndefined()
  expect(parseBridgeRequest('24680/path', token)).toBeUndefined()
  expect(parseBridgeRequest('65536', token)).toBeUndefined()
  expect(parseBridgeRequest('24680', [token, token])).toBeUndefined()
  expect(parseBridgeRequest('24680', `${token}\n`)).toBeUndefined()
})

it.each(['Tampermonkey', 'ScriptCat'])('%s 只向固定的本机端点发送 115 登录 Cookie', async (manager) => {
  const cookies = [
    { ...sampleCookie, storeId: 'fixture-store' },
    { ...sampleCookie, name: 'tracking' },
    { ...sampleCookie, domain: 'not115.com' },
    { ...sampleCookie, expirationDate: 1 },
  ]
  const list = vi.fn((...args: unknown[]) => {
    const callback = args[args.length - 1] as (values: unknown) => void
    callback(cookies)
  })
  mocks.cookie = manager === 'Tampermonkey' ? { list } : list

  await transferMcpSession(request, new AbortController().signal)

  expect(list).toHaveBeenCalledWith(...(manager === 'ScriptCat' ? ['list'] : []), { domain: '115.com' }, expect.any(Function))
  expect(mocks.request).toHaveBeenCalledOnce()
  expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
    method: 'POST',
    url: 'http://127.0.0.1:24680/bridge',
    anonymous: true,
    redirect: 'error',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    data: JSON.stringify({ cookies: [sampleCookie] }),
  }))
})

it('没有登录凭据或用户拒绝读取权限时不向 MCP 发送请求', async () => {
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown, error?: string) => void) => callback([]) }
  await expect(transferMcpSession(request, new AbortController().signal)).rejects.toThrow('没有可用的 115 登录凭据')
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown, error?: string) => void) => callback([sampleCookie], 'Denied') }
  await expect(transferMcpSession(request, new AbortController().signal)).rejects.toThrow('无法读取 115 登录凭据')
  expect(mocks.request).not.toHaveBeenCalled()
})

it('页面离开后才返回的 Cookie 不会发送', async () => {
  const controller = new AbortController()
  mocks.cookie = {
    list: (_details: unknown, callback: (values: unknown) => void) => {
      controller.abort()
      callback([sampleCookie])
    },
  }
  await transferMcpSession(request, controller.signal)
  expect(mocks.request).not.toHaveBeenCalled()
})

it('首次 Cookie 授权超过 15 秒仍可完成连接', async () => {
  vi.useFakeTimers()
  mocks.cookie = {
    list: (_details: unknown, callback: (values: unknown) => void) => {
      setTimeout(() => callback([sampleCookie]), 30_000)
    },
  }
  const result = expect(transferMcpSession(request, new AbortController().signal)).resolves.toBeUndefined()
  await vi.advanceTimersByTimeAsync(30_000)
  await result
  expect(mocks.request).toHaveBeenCalledOnce()
})

it('等待 Cookie 授权超时有明确提示且不发送凭据', async () => {
  vi.useFakeTimers()
  mocks.cookie = { list: vi.fn() }
  const result = expect(transferMcpSession(request, new AbortController().signal)).rejects.toThrow('等待 Cookie 授权超时')
  await vi.advanceTimersByTimeAsync(60_000)
  await result
  expect(mocks.request).not.toHaveBeenCalled()
})

it('服务拒绝凭据时提示重新登录，区别于本机网络不可达', async () => {
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown) => void) => callback([sampleCookie]) }
  mocks.request.mockImplementation((options) => {
    options.onload({ status: 400, finalUrl: options.url })
    return { abort: vi.fn() }
  })
  await expect(transferMcpSession(request, new AbortController().signal)).rejects.toThrow('本机 MCP 无法验证登录凭据')
})

it.each([
  ['permission denied', '脚本管理器已拒绝 Cookie 权限'],
  ['permission not allowed', '脚本管理器已拒绝 Cookie 权限'],
  ['permission confirm timeout', '脚本管理器的 Cookie 授权窗口已超时'],
  ['hostname must be in the definition of connect', '脚本管理器未授予所需'],
  ['Invalid Argument Type', '脚本管理器不接受 Cookie 查询参数'],
  ['fixture-private-error-content', '无法读取 115 登录凭据'],
])('区分脚本管理器错误 %s，且不泄露任意错误内容', async (message, expected) => {
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown, error: unknown) => void) => callback(undefined, { message }) }
  await expect(transferMcpSession(request, new AbortController().signal)).rejects.toThrow(expected)
  expect(mocks.request).not.toHaveBeenCalled()
})

const lanRequest = { port: 24680, token: 'A'.repeat(43), host: '192.168.1.10', id: 'B'.repeat(22) }

it('局域网链接必须同时提供规范私网地址和配对 ID，不能降级为明文', () => {
  expect(parseBridgeRequest('24680', lanRequest.token, lanRequest.host, lanRequest.id)).toEqual(lanRequest)
  for (const host of ['example.invalid', '8.8.8.8', '127.0.0.1', '0.0.0.0', '192.168.001.10', ['192.168.1.10']])
    expect(parseBridgeRequest('24680', token, host, lanRequest.id)).toBeUndefined()
  expect(parseBridgeRequest('24680', token, lanRequest.host)).toBeUndefined()
  expect(parseBridgeRequest('24680', token, undefined, lanRequest.id)).toBeUndefined()
})

it.each([24680, 80])('局域网端口 %s 请求只有密文且验证加密回执后才成功', async (port) => {
  const currentRequest = { ...lanRequest, port }
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown) => void) => callback([sampleCookie]) }
  const origin = new URL(`http://${currentRequest.host}:${currentRequest.port}`).origin
  const context = `115master-mcp:bridge:v1:${origin}:${lanRequest.id}`
  const received: unknown[] = []
  mocks.request.mockImplementation((options) => {
    void (async () => {
      const envelope = JSON.parse(options.data)
      received.push(await openBridgeMessage(lanRequest.token, `${context}:request`, envelope))
      const receipt = await sealBridgeMessage(lanRequest.token, `${context}:response:${envelope.iv}`, { authenticated: true })
      options.onload({ status: 200, finalUrl: options.url, responseText: JSON.stringify(receipt) })
    })().catch(() => options.onerror({}))
    return { abort: vi.fn() }
  })
  await transferMcpSession(currentRequest, new AbortController().signal)
  expect(received).toEqual([{ cookies: [sampleCookie] }])
  const sent = mocks.request.mock.calls[0]![0]
  expect(sent.url).toBe(`${origin}/bridge/${lanRequest.id}`)
  expect(sent.headers).toEqual({ 'Content-Type': 'application/json' })
  expect(sent.data).not.toContain(sampleCookie.value)
  expect(JSON.stringify(sent)).not.toContain(lanRequest.token)
})

it.each(['fake-success', 'redirect', 'network'])('局域网 %s 不会被当作成功', async (failure) => {
  mocks.cookie = { list: (_details: unknown, callback: (values: unknown) => void) => callback([sampleCookie]) }
  mocks.request.mockImplementation((options) => {
    if (failure === 'network')
      options.onerror({})
    else
      options.onload({ status: 200, finalUrl: failure === 'redirect' ? 'http://192.168.1.11/bridge' : options.url, responseText: '{"authenticated":true}' })
    return { abort: vi.fn() }
  })
  await expect(transferMcpSession(lanRequest, new AbortController().signal)).rejects.toThrow(failure === 'fake-success' ? '无法验证' : '局域网')
})
