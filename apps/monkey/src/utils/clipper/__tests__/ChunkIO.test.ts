import { afterEach, expect, it, vi } from 'vitest'
import { ChunkReader } from '../io/ChunkIO'
import { FetchIO } from '../io/FetchIO'

afterEach(() => vi.unstubAllGlobals())

it('不支持 Range 的完整响应只读取一次', async () => {
  const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])))
  vi.stubGlobal('fetch', fetch)
  const reader = new ChunkReader('https://example.test/0.ts', new FetchIO(), 0, 4)
  expect(new Uint8Array((await reader.next())!)).toEqual(new Uint8Array([1, 2, 3]))
  expect(reader.isDoned).toBe(true)
  await expect(reader.next()).rejects.toThrow('chunk reader is done')
  expect(fetch).toHaveBeenCalledOnce()
})

it('缺少 Content-Length 的完整分块继续读取，416 结束输入', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 206 }))
    .mockResolvedValueOnce(new Response(null, { status: 416 }))
  vi.stubGlobal('fetch', fetch)
  const reader = new ChunkReader('https://example.test/0.ts', new FetchIO(), 0, 4)
  await reader.next()
  expect(reader.isDoned).toBe(false)
  expect(await reader.next()).toBeUndefined()
  expect(reader.isDoned).toBe(true)
  expect(fetch.mock.calls[1]![1].headers.Range).toBe('bytes=4-7')
})

it.each([
  [new Uint8Array([1, 2]), undefined],
  [new Uint8Array([1, 2, 3, 4]), 'bytes 0-3/4'],
])('实际短块或 Content-Range 总长度标记末块', async (bytes, range) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes, { status: 206, headers: range ? { 'content-range': range } : undefined })))
  const reader = new ChunkReader('https://example.test/0.ts', new FetchIO(), 0, 4)
  await reader.next()
  expect(reader.isDoned).toBe(true)
})

it('后续 Range 返回完整响应时不拼接重复分片字节', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 206 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4])))
  vi.stubGlobal('fetch', fetch)
  const reader = new ChunkReader('https://example.test/0.ts', new FetchIO(), 0, 4)
  await reader.next()
  await expect(reader.next()).rejects.toThrow('HTTP 200')
})

it('响应 Content-Range 表明尚有数据时从实际返回长度继续读取', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'content-range': 'bytes 0-1/4' } }))
    .mockResolvedValueOnce(new Response(new Uint8Array([3, 4]), { status: 206, headers: { 'content-range': 'bytes 2-3/4' } }))
  vi.stubGlobal('fetch', fetch)
  const reader = new ChunkReader('https://example.test/0.ts', new FetchIO(), 0, 4)
  await reader.next()
  expect(reader.isDoned).toBe(false)
  await reader.next()
  expect(reader.isDoned).toBe(true)
  expect(fetch.mock.calls[1]![1].headers.Range).toBe('bytes=2-5')
})
