import { afterEach, expect, it, vi } from 'vitest'
import { GMRequestInstance } from '../request/gmRequest'
import { createThePornDBClient } from '../thePornDB'

vi.mock('../request/gmRequest', () => ({ GMRequestInstance: { request: vi.fn() } }))

const request = vi.mocked(GMRequestInstance.request)
const apiKey = 'example-theporndb-key'
const client = createThePornDBClient({ apiKey: ` ${apiKey} ` })
const hash = '0123456789abcdef'
const baseUrl = 'https://api.theporndb.net'
const signal = () => new AbortController().signal

afterEach(() => {
  request.mockReset()
  vi.useRealTimers()
})

it.each([{ id: 12 }, { data: { id: 12 } }])('验证当前用户并固定凭据发送范围', async (user) => {
  request.mockResolvedValueOnce(Response.json(user))

  await expect(client.testConnection(signal())).resolves.toBe('connected')
  expect(request).toHaveBeenCalledWith(`${baseUrl}/auth/user`, expect.objectContaining({
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
  }))
})

it.each([
  [401, '{}', 'unauthorized'],
  [403, '{}', 'unauthorized'],
  [200, '{"data":{"id":0}}', 'invalid'],
  [200, '{"id":"12"}', 'invalid'],
  [200, 'null', 'invalid'],
  [200, '<html></html>', 'invalid'],
  [302, '', 'unreachable'],
  [503, '{}', 'unreachable'],
] as const)('处理身份验证状态 %i 与响应 %s', async (status, body, result) => {
  request.mockResolvedValueOnce(new Response(body, { status }))
  await expect(client.testConnection(signal())).resolves.toBe(result)
})

it('命中场景即返回结果', async () => {
  request.mockResolvedValueOnce(Response.json({ data: { id: 'example-scene', title: '灯塔的一天' } }))

  await expect(client.findMovieByOshash(` ${hash.toUpperCase()} `, signal())).resolves.toMatchObject({
    title: '灯塔的一天',
    provider: { name: 'ThePornDB', detailUrl: 'https://theporndb.net/scenes/example-scene' },
  })
  expect(request.mock.calls.map(([url]) => url)).toEqual([`${baseUrl}/scenes/hash/${hash}?type=OSHASH`])
})

it('场景和电影未命中后尝试 JAV', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  request.mockResolvedValueOnce(Response.json({ data: null }))
  request.mockResolvedValueOnce(Response.json({
    id: 'example-jav',
    hashes: [{ hash, type: 'OSHASH' }],
  }))

  await expect(client.findMovieByOshash(hash, signal())).resolves.toMatchObject({
    provider: { detailUrl: 'https://theporndb.net/jav/example-jav' },
  })
  expect(request.mock.calls.map(([url]) => url)).toEqual(
    ['scenes', 'movies', 'jav'].map(category => `${baseUrl}/${category}/hash/${hash}?type=OSHASH`),
  )
})

it('忽略不同哈希和算法的结果', async () => {
  request.mockResolvedValueOnce(Response.json({ id: 'example-scene', hashes: [{ hash: '1234567890abcdef', type: 'OSHASH' }] }))
  request.mockResolvedValueOnce(Response.json({ id: 'example-movie', hashes: [{ hash, type: 'PHASH' }] }))
  request.mockResolvedValueOnce(Response.json(null))

  await expect(client.findMovieByOshash(hash, signal())).resolves.toBeUndefined()
})

it('无效哈希、空密钥或已取消的操作不发出请求', async () => {
  const controller = new AbortController()
  controller.abort()
  const unconfigured = createThePornDBClient({ apiKey: ' ' })

  await expect(client.findMovieByOshash('file.mp4', signal())).rejects.toThrow('OSHASH')
  await expect(unconfigured.findMovieByOshash(hash, signal())).rejects.toThrow('配置')
  await expect(unconfigured.testConnection(signal())).resolves.toBe('invalid')
  await expect(client.findMovieByOshash(hash, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  await expect(client.testConnection(controller.signal)).resolves.toBe('unreachable')
  expect(request).not.toHaveBeenCalled()
})

it('鉴权失败不回退到其它分类，也不暴露服务端正文', async () => {
  request.mockResolvedValueOnce(Response.json({ message: apiKey }, { status: 401 }))

  await expect(client.findMovieByOshash(hash, signal())).rejects.toThrow(/^ThePornDB 身份验证失败，请检查「影片外部源」中的 API Key$/)
  expect(request).toHaveBeenCalledTimes(1)
})

it('影片响应格式异常时不将原文作为错误', async () => {
  request.mockResolvedValueOnce(Response.json({ message: apiKey }))

  await expect(client.findMovieByOshash(hash, signal())).rejects.toThrow(/^ThePornDB 响应格式无效$/)
  expect(request).toHaveBeenCalledTimes(1)
})

it.each(['取消', '超时'])('%s 时中止底层请求', async (reason) => {
  vi.useFakeTimers()
  const controller = new AbortController()
  request.mockImplementationOnce((_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error(apiKey)))
  }))

  const pending = client.findMovieByOshash(hash, controller.signal)
  if (reason === '取消') {
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  }
  else {
    vi.advanceTimersByTime(10000)
    await expect(pending).rejects.toThrow(/^无法连接到 ThePornDB$/)
  }
  expect(request).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})
