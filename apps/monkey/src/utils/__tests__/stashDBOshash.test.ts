import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { calculateStashDBOshash } from '../stashDBOshash'

const boundary = vi.hoisted(() => ({ resolve: vi.fn(), get: vi.fn(), authorize: vi.fn() }))

vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { getFileDownloadUrl: boundary.resolve } } }))
vi.mock('@/pages/video', () => ({ setVideoCookie: boundary.authorize }))

const chunkSize = 64 * 1024
const size = 5 * 1024 ** 3 + 7
const tailOffset = size - chunkSize
const item = { pickCode: 'sample-video', size }
const downloadUrl = 'https://download.example/video.mp4'
const authCookie = { name: 'video-auth', value: 'synthetic-value', expire: '2000000000' }

function partialResponse(offset: number, value: number) {
  const bytes = new Uint8Array(chunkSize)
  bytes[0] = value
  return new Response(bytes, {
    status: 206,
    headers: { 'Content-Range': `bytes ${offset}-${offset + chunkSize - 1}/${size}` },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', boundary.get)
  boundary.resolve.mockResolvedValue({ file_size: String(size), url: { url: downloadUrl } })
  boundary.get.mockResolvedValueOnce(partialResponse(0, 1)).mockResolvedValueOnce(partialResponse(tailOffset, 2))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('解析一次下载地址，只请求文件首尾两个有界分片', async () => {
  const signal = new AbortController().signal

  await expect(calculateStashDBOshash(item, signal)).resolves.toBe('000000014000000a')

  expect(boundary.resolve).toHaveBeenCalledExactlyOnceWith(item.pickCode, signal)
  expect(boundary.get).toHaveBeenCalledTimes(2)
  for (const [index, offset] of [0, tailOffset].entries()) {
    expect(boundary.get).toHaveBeenNthCalledWith(index + 1, downloadUrl, {
      signal,
      headers: { Range: `bytes=${offset}-${offset + chunkSize - 1}` },
      credentials: 'same-origin',
    })
  }
  expect(boundary.authorize).not.toHaveBeenCalled()
})

it('先为 HTTPS 视频 CDN 安装下载授权，再携带凭据读取分片', async () => {
  const url = 'https://video.115cdn.net/example.mp4'
  const signal = new AbortController().signal
  boundary.resolve.mockResolvedValue({ url: { url, auth_cookie: authCookie } })

  await expect(calculateStashDBOshash(item, signal)).resolves.toBe('000000014000000a')

  expect(boundary.authorize).toHaveBeenCalledExactlyOnceWith({
    name: authCookie.name,
    value: authCookie.value,
    expirationDate: 2000000000,
  }, signal)
  expect(boundary.authorize).toHaveBeenCalledBefore(boundary.get)
  expect(boundary.get).toHaveBeenNthCalledWith(1, url, expect.objectContaining({
    credentials: 'include',
    headers: { Range: `bytes=0-${chunkSize - 1}` },
  }))
})

it.each([
  'http://video.115cdn.net/example.mp4',
  'https://115cdn.net.example/example.mp4',
])('不给 %s 安装下载授权', async (url) => {
  boundary.resolve.mockResolvedValue({ url: { url, auth_cookie: authCookie } })

  await expect(calculateStashDBOshash(item, new AbortController().signal)).resolves.toBe('000000014000000a')

  expect(boundary.authorize).not.toHaveBeenCalled()
  expect(boundary.get).toHaveBeenNthCalledWith(1, url, expect.objectContaining({ credentials: 'same-origin' }))
})

it('服务器返回的文件大小不符时停止下载', async () => {
  boundary.resolve.mockResolvedValue({ file_size: size + 1, url: { url: downloadUrl } })

  await expect(calculateStashDBOshash(item, new AbortController().signal)).rejects.toBeInstanceOf(RangeError)

  expect(boundary.get).not.toHaveBeenCalled()
})

it.each([
  ['缺少范围', undefined, chunkSize],
  ['范围起点不符', `bytes 1-${chunkSize - 1}/${size}`, chunkSize],
  ['范围终点不符', `bytes 0-${chunkSize}/${size}`, chunkSize],
  ['范围总大小不符', `bytes 0-${chunkSize - 1}/${size + 1}`, chunkSize],
  ['分片长度不符', `bytes 0-${chunkSize - 1}/${size}`, chunkSize - 1],
] as const)('拒绝 %s', async (_, range, byteLength) => {
  const headers = range ? { 'Content-Range': range } : undefined
  boundary.get.mockReset().mockResolvedValue(new Response(new Uint8Array(byteLength), { status: 206, headers }))

  await expect(calculateStashDBOshash(item, new AbortController().signal)).rejects.toBeInstanceOf(Error)

  expect(boundary.get).toHaveBeenCalledOnce()
})

it('读取期间取消时停止请求尾部分片', async () => {
  const controller = new AbortController()
  const reason = new DOMException('取消读取', 'AbortError')
  boundary.get.mockReset().mockImplementationOnce(async () => {
    controller.abort(reason)
    return partialResponse(0, 1)
  })

  await expect(calculateStashDBOshash(item, controller.signal)).rejects.toBe(reason)

  expect(boundary.get).toHaveBeenCalledOnce()
})

it.each([200, 206])('忽略 Range 或分片超限时取消未读完的流，HTTP %i', async (status) => {
  const cancel = vi.fn()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(chunkSize))
      controller.enqueue(new Uint8Array(1))
    },
    cancel,
  })
  const headers = { 'Content-Range': `bytes 0-${chunkSize - 1}/${size}` }
  boundary.get.mockReset().mockResolvedValue(new Response(stream, { status, headers }))

  await expect(calculateStashDBOshash(item, new AbortController().signal)).rejects.toThrow()
  expect(cancel).toHaveBeenCalledOnce()
  expect(boundary.get).toHaveBeenCalledOnce()
})

it('跨域响应未暴露 Content-Range 时只接受长度匹配的 206 分片', async () => {
  const response = new Response(new Uint8Array(chunkSize), {
    status: 206,
    headers: { 'Content-Length': String(chunkSize) },
  })
  Object.defineProperty(response, 'type', { value: 'cors' })
  boundary.get.mockReset().mockResolvedValueOnce(response).mockResolvedValueOnce(partialResponse(tailOffset, 2))

  await expect(calculateStashDBOshash(item, new AbortController().signal)).resolves.toBe('0000000140000009')
})
