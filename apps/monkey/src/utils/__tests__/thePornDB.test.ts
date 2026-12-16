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

const jav = { id: 'example-jav', title: '海边的一天', hashes: [] }

it('只向 JAV 发送番号，跳过模糊首条并保留没有指纹的精确匹配', async () => {
  request.mockResolvedValueOnce(Response.json({ data: [
    { ...jav, id: 'another-jav', sku: 'SEA-1234' },
    { ...jav, slug: 'example-sea00123-story', external_id: '123456', duration: 1190 },
  ] }))

  await expect(client.findMovieByCode(' sea-123 ', signal(), 1200)).resolves.toMatchObject({
    code: undefined,
    uniqueIds: [{ type: 'theporndb', value: jav.id }, { type: 'jav', value: 'SEA-123' }],
    title: jav.title,
    runtime: 20,
    provider: { detailUrl: 'https://theporndb.net/jav/example-sea00123-story' },
  })
  expect(request).toHaveBeenCalledExactlyOnceWith(`${baseUrl}/jav?q=SEA-123&per_page=15`, expect.objectContaining({
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
  }))
})

it.each([
  ['SEA-123', { title: '海边【Sea_123】一天', external_id: 'external_opaque_id' }],
  ['SEA-123', { title: 'sea-123', external_id: 'f81dbd1a-056c-4f52-976e-6e177bffefd9' }],
  ['SEA-123', { sku: 'sea 123' }],
  ['SEA-123', { sku: '1sea00123', external_id: 'SEA-123', duration: 1200 }],
  ['SEA-123', { external_id: '1sea00123' }],
  ['SEA-123', { external_id: 'SEA123' }],
  ['SEA-001', { slug: 'north-sea00001' }],
  ['SEA-01002', { sku: 'SEA01002' }],
  ['SEA-00123', { title: '【SEA-00123】' }],
  ['SIV-1002', { title: '【SIV01002】' }],
  ['FC2-PPV-0123456', { title: 'fc2ppv_0123456' }],
  ['TOKYO-HOT-N1234', { slug: 'tokyohot-n1234' }],
  ['CARIB-123-456', { sku: 'CARIB123456' }],
  ['011015_012', { sku: '011015-012' }],
  ['1234-567', { title: '【1234-567】' }],
  ['N1234', { title: 'N1234' }],
  ['SM3D2DBD-123', { sku: 'sm3d2dbd-123' }],
] as const)('接受可识别的完整番号 %s %j', async (code, fields) => {
  request.mockResolvedValueOnce(Response.json([{ ...jav, ...fields }]))
  const movie = await client.findMovieByCode(code, signal())
  expect(movie?.uniqueIds?.[0]).toMatchObject({ value: jav.id })
})

it.each([
  ['SEA-0123', { sku: 'SEA00123' }],
  ['SEA-00123', { title: '【SEA00123】' }],
  ['SEA-1002', { external_id: 'SEA01002' }],
  ['SIV-01002', { slug: 'siv01002' }],
] as const)('不把补零规则不同的紧凑编号匹配到 %s', async (code, fields) => {
  request.mockResolvedValueOnce(Response.json([{ ...jav, ...fields }]))
  await expect(client.findMovieByCode(code, signal())).resolves.toBeUndefined()
})

it.each([
  { title: 'SEA-1234' },
  { title: 'SEA-123A' },
  { slug: 'example-xsea-123' },
  { sku: 'SEA-321', title: 'SEA-123' },
  { sku: '1sea00124', external_id: 'SEA-123' },
  { sku: 'SEA-123', external_id: '1sea00124' },
  { sku: 'SEA-123', external_id: 'SEA-321' },
  { external_id: 'SEA-1234', slug: 'sea-123' },
  { sku: 'SEA-123', deleted: true },
  { sku: 'SEA-123', duration: 306 },
  { sku: 'SEA-123', hashes: [{ duration: 294 }] },
])('拒绝边界、结构化番号或时长不符以及已删除条目 %j', async (fields) => {
  request.mockResolvedValueOnce(Response.json({ data: [{ ...jav, ...fields }] }))
  await expect(client.findMovieByCode('SEA-123', signal(), 300)).resolves.toBeUndefined()
})

it('重复 ID 只计一次，同番号通过指纹秒数消歧', async () => {
  const first = { ...jav, sku: 'SEA-123', hashes: [{ duration: 305 }] }
  const second = { ...first, id: 'another-jav', duration: 1200, hashes: [] }
  request.mockResolvedValueOnce(Response.json([first, second, first]))
  request.mockResolvedValueOnce(Response.json([first, second]))
  await expect(client.findMovieByCode('SEA-123', signal(), 300)).resolves.toMatchObject({ uniqueIds: [{ value: jav.id }], code: 'SEA-123', runtime: 5 })
  await expect(client.findMovieByCode('SEA-123', signal())).resolves.toBeUndefined()
})

it('区分搜索为空、响应异常和鉴权失败', async () => {
  request.mockResolvedValueOnce(Response.json({ data: [] }))
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  request.mockResolvedValueOnce(Response.json({ data: { message: apiKey } }))
  request.mockResolvedValueOnce(Response.json({ message: apiKey }, { status: 401 }))
  await expect(client.findMovieByCode('SEA-123', signal())).resolves.toBeUndefined()
  await expect(client.findMovieByCode('SEA-123', signal())).resolves.toBeUndefined()
  await expect(client.findMovieByCode('SEA-123', signal())).rejects.toThrow(/^ThePornDB 响应格式无效$/)
  await expect(client.findMovieByCode('SEA-123', signal())).rejects.toThrow(/^ThePornDB 身份验证失败/)
})

it('文件名、缺少密钥或已取消时不发送搜索请求', async () => {
  await expect(client.findMovieByCode('SEA-123 海边.mp4', signal())).rejects.toThrow('番号')
  await expect(client.findMovieByCode('SEA-123', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  await expect(createThePornDBClient({ apiKey: ' ' }).findMovieByCode('SEA-123', signal())).rejects.toThrow('配置')
  expect(request).not.toHaveBeenCalled()
})
