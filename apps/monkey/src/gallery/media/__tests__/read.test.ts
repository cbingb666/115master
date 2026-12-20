import { afterEach, describe, expect, it, vi } from 'vitest'
import { GalleryBudget, GalleryPool, ROUND_BYTES } from '../read'

const url = 'https://media.example.test/file'
const range = { start: 0, end: 385023 }
const segment = { kind: 'segment', url, range } as const
const signal = new AbortController().signal
const KiB = 1024

function pendingResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { resolve, promise }
}

function partial(body = new Uint8Array(10), contentRange = 'bytes 0-9/10', length = 10) {
  return new Response(body, { status: 206, headers: { 'Content-Range': contentRange, 'Content-Length': String(length) } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('长廊自动限读', () => {
  it.each([
    [200, '', 8 * 1024 * KiB],
    [206, 'bytes 17-385040/700000', 385024],
    [206, 'bytes 0-9/100', 10],
    [206, 'bytes 0-9/*', 10],
    [206, 'bytes 0-9/10', 9],
    [206, '', 10],
    [200, null, 10],
    [206, null, null],
    [206, null, 0],
    [206, null, 385025],
    [206, null, '1e1'],
    [206, null, 10, 'gzip'],
  ] as const)('拒绝 %s %s 声明长度 %s 时未读正文', async (status, contentRange, length, encoding?: string) => {
    const cancel = vi.fn()
    const body = new ReadableStream({ cancel }, { highWaterMark: 0 })
    const read = vi.spyOn(body, 'getReader')
    const headers = new Headers()
    if (contentRange !== null)
      headers.set('Content-Range', contentRange)
    if (length !== null)
      headers.set('Content-Length', String(length))
    if (encoding)
      headers.set('Content-Encoding', encoding)
    vi.stubGlobal('fetch', async () => new Response(body, { status, headers }))
    const budget = new GalleryBudget()
    await expect(new GalleryPool().read(segment, budget, 'one', signal)).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
    expect(budget.remaining).toBe(ROUND_BYTES)
  })

  it('匹配末块，截短与多读均作废并计费', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(partial()).mockResolvedValueOnce(partial(new Uint8Array(9))).mockResolvedValueOnce(partial(new Uint8Array(11)))
    vi.stubGlobal('fetch', fetcher)
    const pool = new GalleryPool()
    const budget = new GalleryBudget()
    const read = () => pool.read(segment, budget, 'one', signal)
    expect((await read()).bytes.byteLength).toBe(10)
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' })
    expect(fetcher.mock.calls[0][1].headers.get('Range')).toBe('bytes=0-385023')
    await expect(read()).rejects.toThrow('length')
    await expect(read()).rejects.toThrow('length')
    expect(budget.received).toBe(30)
    expect(budget.reserved).toBe(0)
    await expect(pool.read({ ...segment, range: { start: 0, end: 385024 } }, budget, 'one', signal)).rejects.toThrow('range')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('目录 64 KiB 后只有一份 2 MiB NFO 可读，补图余额独立', async () => {
    const pool = new GalleryPool()
    const first = new GalleryBudget()
    const next = new GalleryBudget()
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(64 * KiB))).mockResolvedValueOnce(new Response(new Uint8Array(2048 * KiB)))
    vi.stubGlobal('fetch', fetcher)
    await pool.read({ url, kind: 'directory' }, first, 'one', signal)
    const nfo = { url, kind: 'nfo', size: 2048 * KiB } as const
    const one = pool.read(nfo, first, 'one', signal)
    const two = pool.read(nfo, first, 'two', signal)
    expect(first.reserved).toBe(nfo.size)
    await one
    await expect(two).rejects.toThrow('budget')
    expect(first.remaining).toBe(960 * KiB)
    expect(next.remaining).toBe(ROUND_BYTES)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('尾块达到界限仍计费，多 1 字节停用该路径', async () => {
    const pool = new GalleryPool()
    const budget = new GalleryBudget()
    const request = { url, kind: 'metadata', limit: 1 } as const
    const fetcher = vi.fn(async () => new Response(new Uint8Array(65537)))
    vi.stubGlobal('fetch', fetcher)
    for (let i = 0; i < 4; i++)
      await expect(pool.read(request, budget, 'one', signal)).rejects.toThrow('budget')
    expect(budget.tail).toBe(256 * KiB)
    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(2)))
    await expect(pool.read(request, budget, 'one', signal)).rejects.toThrow('unsafe')
    await expect(pool.read(request, new GalleryBudget(), 'one', signal)).rejects.toThrow('unsafe')
    expect(fetcher).toHaveBeenCalledTimes(5)
    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(65538)))
    await expect(new GalleryPool().read(request, new GalleryBudget(), 'one', signal)).rejects.toThrow('unsafe')
  })

  it('取消未结算仍占并发，退出后才轮到同视频', async () => {
    const pool = new GalleryPool()
    const budget = new GalleryBudget()
    const first = pendingResponse()
    const second = pendingResponse()
    const fetcher = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockImplementation(async () => partial())
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    const cancelled = pool.read(segment, budget, 'one', controller.signal)
    controller.abort()
    const results = ['one', 'two', 'three'].map(video => pool.read(segment, budget, video, signal))
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(budget.reserved).toBe(2 * 385024)
    first.resolve(partial())
    await expect(cancelled).rejects.toThrow()
    second.resolve(partial())
    await Promise.all(results)
    expect(budget.received).toBe(30)
  })
})

it('遵守限流等待且默认至少三十秒，其他域名独立', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('limited', { status: 429 })).mockResolvedValueOnce(partial()).mockResolvedValueOnce(new Response('limited', { status: 429, headers: { 'retry-after': '60' } })).mockResolvedValueOnce(partial())
  vi.stubGlobal('fetch', fetcher)
  const pool = new GalleryPool()
  const read = (url: string = segment.url) => pool.read({ ...segment, url }, new GalleryBudget(), 'one', signal)
  await expect(read()).rejects.toMatchObject({ status: 429 })
  await read('https://else.example.test/')
  vi.advanceTimersByTime(29999)
  await expect(read()).rejects.toMatchObject({ status: 429 })
  expect(fetcher).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1)
  await expect(read()).rejects.toMatchObject({ status: 429, retryAfter: '60' })
  vi.advanceTimersByTime(59999)
  await expect(read()).rejects.toMatchObject({ status: 429 })
  expect(fetcher).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(1)
  await read()
})

it('跨批共用网络和解码名额', async () => {
  const pool = new GalleryPool()
  pool.configure(false)
  const requests = Array.from({ length: 8 }, pendingResponse)
  let index = 0
  const fetcher = vi.fn(() => requests[index++].promise)
  const decode = vi.fn(() => requests[0].promise)
  vi.stubGlobal('fetch', fetcher)
  const tasks = requests.map(() => pool.read({ url, kind: 'still' }, new GalleryBudget(), 'one', signal))
  const frames = requests.map(() => pool.decode(signal, decode))
  expect(fetcher).toHaveBeenCalledTimes(4)
  expect(decode).toHaveBeenCalledTimes(2)
  for (const request of requests)
    request.resolve(new Response('image'))
  await Promise.all([...tasks, ...frames])
})

it.each(['chunked', 'gzip', 'nfo', 'fixed', 'segment'])('%s 到限后只接受已关闭的流，不再主动读一字节', async (kind) => {
  const headers = new Headers()
  if (kind === 'gzip')
    headers.set('content-encoding', 'gzip')
  if (kind === 'fixed' || kind === 'segment')
    headers.set('content-length', '5')
  if (kind === 'segment')
    headers.set('content-range', 'bytes 0-4/5')
  const request = kind === 'segment'
    ? { ...segment, range: { start: 0, end: 4 } }
    : kind === 'nfo' ? { url, kind, size: 5 } as const : { url, kind: 'metadata' } as const

  for (const length of [4, 5, 6]) {
    const cancel = vi.fn()
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      type: 'bytes',
      pull(controller) {
        const bytes = Math.min(length - sent, 5)
        sent += bytes
        controller.enqueue(new Uint8Array(bytes))
        if (sent === length)
          controller.close()
      },
      cancel,
    })
    const response = new Response(body, { status: kind === 'segment' ? 206 : 200, headers })
    Object.defineProperty(response, 'url', { value: url })
    vi.stubGlobal('fetch', async () => response)
    const budget = new GalleryBudget(5)
    const read = new GalleryPool().read(request, budget, 'one', signal)
    if (length === 6) {
      await expect(read).rejects.toThrow('budget')
      expect(sent).toBe(5)
      expect(cancel).toHaveBeenCalledOnce()
    }
    else if (length === 4 && !['chunked', 'gzip'].includes(kind)) {
      await expect(read).rejects.toThrow('length')
    }
    else {
      expect((await read).bytes).toHaveLength(length)
    }
    expect(body.locked).toBe(false)
    expect(budget).toMatchObject({ received: Math.min(5, length), reserved: 0, tail: 0 })
  }
})

it('读满后等待结束时离屏，立即取消并释放读取器', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(5))
    },
    cancel,
  })
  vi.stubGlobal('fetch', async () => new Response(body))
  const controller = new AbortController()
  const budget = new GalleryBudget(5)
  const read = new GalleryPool().read({ url, kind: 'nfo', size: 5 }, budget, 'one', controller.signal)
  await vi.advanceTimersByTimeAsync(0)
  expect(budget.remaining).toBe(0)
  controller.abort()
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
  expect(body.locked).toBe(false)
  expect(budget).toMatchObject({ received: 5, reserved: 0, tail: 0 })
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['Content-Range', 'bytes 0-9/10'],
  ['Content-Length', '10'],
])('206 仅可读 %s 时仍核对末块实收长度', async (header, value) => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const pool = new GalleryPool()
  const budget = new GalleryBudget()
  for (const size of [10, 9, 11]) {
    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(size), { status: 206, headers: { [header]: value } }))
    const read = pool.read(segment, budget, 'video', signal)
    if (size === 10)
      expect((await read).bytes).toHaveLength(size)
    else
      await expect(read).rejects.toThrow('length')
  }
  expect(budget.received).toBe(30)
  expect(budget.reserved).toBe(0)
})
