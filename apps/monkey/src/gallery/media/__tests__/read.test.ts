import { afterEach, describe, expect, it, vi } from 'vitest'
import { GalleryPool } from '../read'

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

describe('长廊资源读取', () => {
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
    await expect(new GalleryPool().read(segment, 'one', signal)).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('匹配末块，截短与多读均作废', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(partial()).mockResolvedValueOnce(partial(new Uint8Array(9))).mockResolvedValueOnce(partial(new Uint8Array(11)))
    vi.stubGlobal('fetch', fetcher)
    const pool = new GalleryPool()
    const read = () => pool.read(segment, 'one', signal)
    expect((await read()).bytes.byteLength).toBe(10)
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' })
    expect(fetcher.mock.calls[0][1].headers.get('Range')).toBe('bytes=0-385023')
    await expect(read()).rejects.toThrow('length')
    await expect(read()).rejects.toThrow('length')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('按请求范围读取大块，拒绝非法区间', async () => {
    const pool = new GalleryPool()
    const size = 512 * KiB
    const fetcher = vi.fn(async () => partial(new Uint8Array(size), `bytes 0-${size - 1}/${size}`, size))
    vi.stubGlobal('fetch', fetcher)
    const result = await pool.read({ ...segment, range: { start: 0, end: size - 1 } }, 'one', signal)
    expect(result.bytes).toHaveLength(size)
    for (const range of [undefined, { start: -1, end: 1 }, { start: 2, end: 1 }, { start: 0, end: Number.MAX_SAFE_INTEGER }])
      await expect(pool.read({ ...segment, range }, 'one', signal)).rejects.toThrow('range')
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('nfo 舱壁并发上限为 2，单份超长仍拒绝', async () => {
    const pool = new GalleryPool()
    const nfo = { url, kind: 'nfo', size: 2048 * KiB } as const
    const pending = Array.from({ length: 3 }, pendingResponse)
    let i = 0
    const fetcher = vi.fn(() => pending[i++]!.promise)
    vi.stubGlobal('fetch', fetcher)
    const requests = ['one', 'two', 'three'].map(id => pool.read(nfo, id, signal))
    expect(fetcher).toHaveBeenCalledTimes(2)
    for (const item of pending)
      item.resolve(new Response(new Uint8Array(nfo.size)))
    for (const result of await Promise.all(requests))
      expect(result.bytes).toHaveLength(nfo.size)
    await expect(pool.read({ ...nfo, size: nfo.size + 1 }, 'one', signal)).rejects.toThrow('length')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('超长资料不影响下一次读取，超出图片缓存的文件不下载', async () => {
    const pool = new GalleryPool()
    const request = { url, kind: 'metadata', limit: 1 } as const
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(65538))).mockResolvedValueOnce(new Response('x'))
    vi.stubGlobal('fetch', fetcher)
    await expect(pool.read(request, 'one', signal)).rejects.toThrow('length')
    expect((await pool.read(request, 'two', signal)).bytes).toHaveLength(1)
    const size = 32 * 1024 * KiB + 1
    await expect(pool.read({ url, kind: 'still', size, limit: size }, 'one', signal)).rejects.toThrow('length')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('取消未结算仍占并发，退出后才轮到同视频', async () => {
    const pool = new GalleryPool()
    const first = pendingResponse()
    const second = pendingResponse()
    const fetcher = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockImplementation(async () => partial())
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    const cancelled = pool.read(segment, 'one', controller.signal)
    controller.abort()
    const results = ['one', 'two', 'three'].map(video => pool.read(segment, video, signal))
    expect(fetcher).toHaveBeenCalledTimes(2)
    first.resolve(partial())
    await expect(cancelled).rejects.toThrow()
    second.resolve(partial())
    await Promise.all(results)
  })
})

it('遵守限流等待且默认至少三十秒，其他域名独立', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('limited', { status: 429 })).mockResolvedValueOnce(partial()).mockResolvedValueOnce(new Response('limited', { status: 429, headers: { 'retry-after': '60' } })).mockResolvedValueOnce(partial())
  vi.stubGlobal('fetch', fetcher)
  const pool = new GalleryPool()
  const read = (url: string = segment.url) => pool.read({ ...segment, url }, 'one', signal)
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

it('三层舱壁隔离：图片池单域名并发 3 / 总并发 6、与外部元数据池互不阻塞、解码并发 2', async () => {
  const pool = new GalleryPool()
  pool.configure(false)
  const requests = Array.from({ length: 10 }, pendingResponse)
  let index = 0
  const fetcher = vi.fn(() => requests[index++]!.promise)
  const decode = vi.fn(() => requests[0]!.promise)
  vi.stubGlobal('fetch', fetcher)
  const sameOrigin = Array.from({ length: 4 }, () => pool.read({ url, kind: 'still' }, 'one', signal))
  expect(fetcher).toHaveBeenCalledTimes(3)
  const secondOrigin = Array.from({ length: 4 }, () => pool.read({ url: 'https://cdn2.example.test/file', kind: 'still' }, 'two', signal))
  expect(fetcher).toHaveBeenCalledTimes(6)
  const metaTask = pool.read({ url: 'https://api.example.test/meta', kind: 'metadata' }, 'three', signal)
  expect(fetcher).toHaveBeenCalledTimes(7)
  const frames = [0, 1, 2].map(() => pool.decode(signal, decode))
  expect(decode).toHaveBeenCalledTimes(2)
  for (const request of requests)
    request.resolve(new Response('image'))
  await Promise.all([...sameOrigin, ...secondOrigin, metaTask, ...frames])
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
    : kind === 'nfo' ? { url, kind, size: 5 } as const : { url, kind: 'metadata', limit: 5 } as const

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
    const read = new GalleryPool().read(request, 'one', signal)
    if (length === 6) {
      await expect(read).rejects.toThrow('length')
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
  const read = new GalleryPool().read({ url, kind: 'nfo', size: 5 }, 'one', controller.signal)
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
  expect(body.locked).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['Content-Range', 'bytes 0-9/10'],
  ['Content-Length', '10'],
])('206 仅可读 %s 时仍核对末块实收长度', async (header, value) => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const pool = new GalleryPool()
  for (const size of [10, 9, 11]) {
    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(size), { status: 206, headers: { [header]: value } }))
    const read = pool.read(segment, 'video', signal)
    if (size === 10)
      expect((await read).bytes).toHaveLength(size)
    else
      await expect(read).rejects.toThrow('length')
  }
})

it('在线资料请求采用 manual 不跟随重定向并携带 Location，图片仍保持 error', async () => {
  const { GMRequestInstance } = await import('@/utils/request/gmRequest')
  const cancel = vi.fn()
  const body = new ReadableStream({ cancel })
  const get = vi.spyOn(GMRequestInstance, 'get')
    .mockResolvedValueOnce(new Response(body, { status: 302, headers: { location: 'https://bus.example.test/doc/driver-verify' } }))
    .mockResolvedValueOnce(new Response('img'))
  try {
    const pool = new GalleryPool()
    await expect(pool.read({ kind: 'metadata', url: 'https://bus.example.test/ABC-123', online: true }, 'one', signal)).rejects.toMatchObject({
      code: 'redirect',
      status: 302,
      location: 'https://bus.example.test/doc/driver-verify',
    })
    expect(cancel).toHaveBeenCalledOnce()
    expect(get.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'manual' })
    await pool.read({ kind: 'still', url: 'https://bus.example.test/s.jpg', online: true }, 'one', signal)
    expect(get.mock.calls[1]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(get.mock.calls[1]?.[1]?.headers).toBeUndefined()

    get.mockResolvedValueOnce(new Response('douban-img'))
    await pool.read({
      kind: 'poster',
      url: 'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg',
      online: true,
      referer: 'https://m.douban.com/',
    }, 'one', signal)
    expect(get.mock.calls[2]?.[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      headers: { Referer: 'https://m.douban.com/' },
    })
  }
  finally {
    get.mockRestore()
  }
})

it('同一图片主机跨来源和图种共享名额，慢请求不阻塞另一主机的启动间隔', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const pool = new GalleryPool(undefined, true)
  const slow = pendingResponse()
  const starts: [string, number][] = []
  function read(name: string, host: string, kind: 'poster' | 'still' = 'poster') {
    return pool.read({
      kind,
      url: `${host}/${name}.jpg`,
      referer: `https://${name}.source.test/`,
      send: async () => {
        starts.push([name, Date.now()])
        return name === 'first' ? slow.promise : new Response('img')
      },
    }, name, signal)
  }
  const first = read('first', 'https://IMG.example.test.:8443')
  const second = read('second', 'http://img.example.test', 'still')
  const third = read('third', 'https://img.example.test')
  const other = read('other', 'https://cdn.example.test')
  const next = read('next', 'https://cdn.example.test')
  await vi.advanceTimersByTimeAsync(1200)
  expect(starts).toEqual([['first', 0], ['other', 0], ['next', 1000]])
  slow.resolve(new Response('img'))
  await first
  expect(starts[starts.length - 1]).toEqual(['second', 1200])
  await vi.advanceTimersByTimeAsync(1000)
  await Promise.all([second, third, other, next])
  expect(starts[starts.length - 1]).toEqual(['third', 2200])
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['WWW.JAVBUS.COM.:8443', 500],
  ['pics.dmm.co.jp', 400],
] as const)('%s 按图片主机独立唤醒，后排的较早期限不会错过', async (host, interval) => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const pool = new GalleryPool(undefined, true)
  const starts: number[] = []
  const read = (domain: string) => pool.read({
    kind: 'poster',
    url: `https://${domain}/image.jpg`,
    referer: 'https://www.javbus.com/',
    send: async () => {
      starts.push(Date.now())
      return new Response('img')
    },
  }, domain, signal)
  const unknown = 'www.javbus.com.example.test'
  await read(host)
  await vi.advanceTimersByTimeAsync(300)
  await read(unknown)
  const pending = Promise.all([read(unknown), read(host)])
  await vi.advanceTimersByTimeAsync(1000)
  await pending
  expect(starts).toEqual([0, 300, interval, 1300])
})

it('每页 DMM 只缩短前三个启动间隔，慢图仍独占名额，离屏取消不消耗次数', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const pool = new GalleryPool(undefined, true)
  const slow = pendingResponse()
  const starts: number[] = []
  const read = (index: number, active = signal) => pool.read({
    kind: index % 2 ? 'poster' : 'still',
    url: `https://${index % 2 ? 'PICS.DMM.CO.JP.:8443' : 'pics.dmm.co.jp'}/${index}.jpg`,
    send: async () => {
      starts.push(Date.now())
      return index === 0 ? slow.promise : new Response('img')
    },
  }, String(index), active)
  const first = read(0)
  const offscreen = new AbortController()
  const cancelled = read(1, offscreen.signal)
  const rest = [2, 3, 4, 5].map(index => read(index))
  offscreen.abort()
  await expect(cancelled).rejects.toBe(offscreen.signal.reason)
  await vi.advanceTimersByTimeAsync(650)
  expect(starts).toEqual([0])
  slow.resolve(new Response('img'))
  await first
  await vi.advanceTimersByTimeAsync(2000)
  await Promise.all(rest)
  const later = Promise.all([read(6), read(7)])
  await vi.advanceTimersByTimeAsync(500)
  await later
  expect(starts).toEqual([0, 650, 1050, 1450, 1950, 2650, 3150])
  expect(vi.getTimerCount()).toBe(0)
})

it.each([429, 403, 503])('图片 HTTP %i 只冷却同主机，跨端口遵守较长的 Retry-After', async (status) => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const pool = new GalleryPool(undefined, true)
  const send = vi.fn(async () => new Response('img'))
  const read = (host: string) => pool.read({ kind: 'still', url: `https://${host}/a.jpg`, send }, host, signal)
  await expect(pool.read({
    kind: 'poster',
    url: 'https://IMG.example.test.:8443/b.jpg',
    send: async () => new Response(null, { status, headers: { 'Retry-After': new Date(65_000).toUTCString() } }),
  }, 'first', signal)).rejects.toMatchObject({ status, retryAt: 65_000 })
  await expect(read('cdn.example.test')).resolves.toMatchObject({ status: 200 })
  await vi.advanceTimersByTimeAsync(64_999)
  await expect(read('img.example.test')).rejects.toMatchObject({ retryAt: 65_000 })
  expect(send).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  await expect(read('img.example.test')).resolves.toMatchObject({ status: 200 })
  expect(send).toHaveBeenCalledTimes(2)
})

it('同域在线封面优先交互，移除离屏队列项并平滑恢复', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const pool = new GalleryPool(undefined, true)
  const starts: [string, number][] = []
  const waiting = new AbortController()
  function read(name: string, status: number, interactive = false, active = signal) {
    return pool.read({
      kind: 'poster',
      url: `${url}/${name}`,
      interactive,
      send: async () => {
        starts.push([name, Date.now()])
        return new Response(status === 200 ? 'img' : null, {
          status,
          headers: status === 429 ? { 'Retry-After': '60' } : {},
        })
      },
    }, name, active).catch(error => error)
  }
  const first = read('limited', 429)
  const offscreen = read('offscreen', 200, false, waiting.signal)
  const cooled = Array.from({ length: 8 }, (_, index) => read(`cooled-${index}`, 200))
  waiting.abort()
  await vi.advanceTimersByTimeAsync(1000)
  expect(await first).toMatchObject({ status: 429, retryAt: 60_000 })
  for (const result of await Promise.all(cooled))
    expect(result).toMatchObject({ status: 429, retryAt: 60_000 })
  expect(await offscreen).toBe(waiting.signal.reason)

  await vi.advanceTimersByTimeAsync(59_000)
  const resumed = read('resumed', 200)
  const background = read('background', 200)
  const interactive = read('interactive', 200, true)
  await vi.advanceTimersByTimeAsync(2000)
  await Promise.all([resumed, background, interactive])
  expect(starts).toEqual([
    ['limited', 0],
    ['resumed', 60_000],
    ['interactive', 61_000],
    ['background', 62_000],
  ])
})
