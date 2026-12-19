// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import * as tsDemuxer from '../demuxerTsNew'
import { HlsIO } from '../io/HlsIO'

function packet(pid: number, payload: number[], counter = 0) {
  const bytes = new Uint8Array(188).fill(0xFF)
  const adaptationLength = 183 - payload.length
  bytes.set([0x47, 0x40 | (pid >> 8), pid & 0xFF, 0x30 | counter, adaptationLength, 0])
  bytes.set(payload, 5 + adaptationLength)
  return bytes
}

function transportStream(times: number[]) {
  const packets = [
    packet(0, [0, 0, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0, 0xE8, 0xF9, 0x5E, 0x7D]),
    packet(0x100, [0, 2, 0xB0, 18, 0, 1, 0xC1, 0, 0, 0xE1, 1, 0xF0, 0, 0x1B, 0xE1, 1, 0xF0, 0, 0x4F, 0xC4, 0x3D, 0x1B]),
  ]
  times.forEach((time, index) => {
    const ticks = Math.round(time * 90_000) % 2 ** 33
    const pts = [
      0x21 | ((Math.floor(ticks / 2 ** 30) & 7) << 1),
      Math.floor(ticks / 2 ** 22) & 0xFF,
      ((Math.floor(ticks / 2 ** 15) & 0x7F) << 1) | 1,
      Math.floor(ticks / 2 ** 7) & 0xFF,
      ((ticks & 0x7F) << 1) | 1,
    ]
    const nalus = [0, 0, 1, 9, 0xF0, 0, 0, 1, index === 0 ? 0x65 : 0x41, 0x80]
    packets.push(packet(0x101, [0, 0, 1, 0xE0, 0, 8 + nalus.length, 0x80, 0x80, 5, ...pts, ...nalus], index))
  })
  const bytes = new Uint8Array(packets.length * 188)
  packets.forEach((value, index) => bytes.set(value, index * 188))
  return bytes
}

function playlist(body = '#EXTINF:2,\n0.ts\n#EXTINF:2,\n1.ts') {
  return `#EXTM3U\n#EXT-X-TARGETDURATION:2\n${body}\n#EXT-X-ENDLIST\n`
}

function responses(text: string, media: Record<string, number[]>) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('.m3u8'))
      return new Response(text)
    const times = media[url.slice(url.lastIndexOf('/') + 1)]
    if (!times)
      throw new Error(`未预期的分片请求 ${url}`)
    return new Response(transportStream(times))
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('同一连续时间轴共用首分片锚点，后续分片不再按 EXTINF 重新归零', async () => {
  const fetch = responses(playlist(), { '0.ts': [1.433333333, 1.533333333] })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(io.segments[0]?.presentationTimeline).toEqual({ time: 0, originTimestamp: 1_433_333 })
  expect(io.segments[1]?.presentationTimeline).toBe(io.segments[0]?.presentationTimeline)
  expect(io.segments[1]?.timestamp).toBe(2)
  expect(fetch).toHaveBeenCalledTimes(2)
  io.destroy()
})

it('首分片按全部展示 PTS 校准，保留解码顺序中较晚出现的早期 B 帧', async () => {
  responses(playlist(), { '0.ts': [10.2, 10, 10.1] })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(io.segments[0]?.presentationTimeline).toEqual({ time: 0, originTimestamp: 10_000_000 })
  io.destroy()
})

it('discontinuity 后使用新的 PTS 锚点，并保留全片累计时间', async () => {
  const fetch = responses(playlist('#EXTINF:2,\n0.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n1.ts\n#EXTINF:2,\n2.ts'), {
    '0.ts': [10, 10.1],
    '1.ts': [1.5, 1.6],
  })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(io.segments[0]?.presentationTimeline).toEqual({ time: 0, originTimestamp: 10_000_000 })
  expect(io.segments[1]?.presentationTimeline).toEqual({ time: 2, originTimestamp: 1_500_000 })
  expect(io.segments[2]?.presentationTimeline).toBe(io.segments[1]?.presentationTimeline)
  expect(fetch).toHaveBeenCalledTimes(3)
  io.destroy()
})

it('首分片跨 33 位 PTS 回绕时，回绕后的帧不被误认为时间零点', async () => {
  const period = 2 ** 33 / 90_000
  responses(playlist(), { '0.ts': [period - 0.1, 0, 0.1] })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(io.segments[0]?.presentationTimeline).toEqual({ time: 0, originTimestamp: Math.round((period - 0.1) * 1_000_000) })
  io.destroy()
})

it('精确分片边界选择后一片，全片终点仍可选择末片', async () => {
  responses(playlist(), { '0.ts': [10, 10.1] })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(io.readSegment(0)).toBe(io.segments[0])
  expect(io.readSegment(2)).toBe(io.segments[1])
  expect(io.readSegment(4)).toBe(io.segments[1])
  expect(() => io.readSegment(4.1)).toThrow('时间超出范围')
  io.destroy()
})

it('长视频悬停到片尾时只需对数次分片查找', () => {
  const io = new HlsIO()
  let endTimeReads = 0
  io.segments = Array.from({ length: 720 }, (_, index) => ({
    uri: `${index}.ts`,
    url: `https://example.test/${index}.ts`,
    timeline: 0,
    duration: 10,
    timestamp: index * 10,
    get endTime() {
      endTimeReads++
      return (index + 1) * 10
    },
  }))

  expect(io.readSegment(7199)).toBe(io.segments[719])
  expect(endTimeReads).toBeLessThanOrEqual(Math.ceil(Math.log2(io.segments.length)) + 1)
})

it.each([
  { count: 26, duration: 2.2, time: 55, index: 25 },
  { count: 10, duration: 0.1, time: 0.3, index: 3 },
  { count: 10, duration: 0.1, time: 0.1 + 0.7, index: 8 },
  { count: 10, duration: 0.1, time: 1, index: 9 },
])('小数分片时长 $duration 下，$time 秒选中第 $index 片', async ({ count, duration, time, index }) => {
  const body = Array.from({ length: count }, (_, position) => `#EXTINF:${duration},\n${position}.ts`).join('\n')
  responses(playlist(body), { '0.ts': [10, 10.1] })
  const io = new HlsIO()
  try {
    await io.open({ url: 'https://example.test/video.m3u8' })
    expect(io.readSegment(time)).toBe(io.segments[index])
    expect(io.duration).toBe(count * duration)
    expect(() => io.readSegment(-0.000001)).toThrow('时间超出范围')
    expect(() => io.readSegment(count * duration + 0.000001)).toThrow('时间超出范围')
  }
  finally {
    io.destroy()
  }
})

it('累计不足一微秒的分片时长余量，不把取整误差逐片累加', async () => {
  const body = Array.from({ length: 30 }, (_, index) => `#EXTINF:${1001 / 30000},\n${index}.ts`).join('\n')
  responses(playlist(body), { '0.ts': [10, 10.01] })
  const io = new HlsIO()
  try {
    await io.open({ url: 'https://example.test/video.m3u8' })
    expect(io.duration).toBe(1.001)
    expect(io.readSegment(1.001)).toBe(io.segments[29])
  }
  finally {
    io.destroy()
  }
})

it('校准首分片没有有效视频 PTS 时拒绝打开，不发布未校准分片', async () => {
  responses(playlist(), { '0.ts': [] })
  const io = new HlsIO()
  await expect(io.open({ url: 'https://example.test/video.m3u8' })).rejects.toThrow('视频分片缺少有效时间戳')
  expect(io.segments).toEqual([])
  io.destroy()
})

it.each(['abort', 'destroy', 'timeout'] as const)('%s 中止锚点读取，并释放解复用器', async (action) => {
  vi.useFakeTimers()
  let started: () => void = () => {}
  const reading = new Promise<void>((resolve) => {
    started = resolve
  })
  let networkSignal: AbortSignal | null | undefined
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input).endsWith('.m3u8'))
      return new Response(playlist())
    networkSignal = options?.signal
    started()
    return new Promise<Response>((_resolve, reject) => {
      networkSignal?.addEventListener('abort', () => reject(networkSignal?.reason), { once: true })
    })
  }))
  const destroy = vi.spyOn(tsDemuxer.DemuxerTsNew.prototype, 'destroy')
  const io = new HlsIO()
  const controller = new AbortController()
  const open = io.open({ url: 'https://example.test/video.m3u8' }, controller.signal)
  const expectedError = action === 'timeout'
    ? { name: 'TimeoutError', message: '视频时间轴校准超时' }
    : { name: 'AbortError' }
  const rejected = expect(open).rejects.toMatchObject(expectedError)
  await reading
  if (action === 'abort')
    controller.abort()
  else if (action === 'destroy')
    io.destroy()
  else
    await vi.advanceTimersByTimeAsync(5000)
  await rejected
  expect(networkSignal?.aborted).toBe(true)
  expect(destroy).toHaveBeenCalledOnce()
  expect(io.segments).toEqual([])
  io.destroy()
})

it('时间轴校准等待解复用模块时取消打开，且不读取分片', async () => {
  const fetch = responses(playlist(), {})
  let started: () => void = () => {}
  const loading = new Promise<void>((resolve) => {
    started = resolve
  })
  vi.spyOn(tsDemuxer, 'loadTsDemuxer').mockImplementationOnce(() => new Promise<never>(() => started()))
  const io = new HlsIO()
  const controller = new AbortController()
  const open = io.open({ url: 'https://example.test/video.m3u8' }, controller.signal)
  const rejected = expect(open).rejects.toMatchObject({ name: 'AbortError' })
  await loading
  controller.abort()
  await rejected
  expect(fetch).toHaveBeenCalledOnce()
  expect(io.segments).toEqual([])
  io.destroy()
})

it('多条时间轴最多并发校准三条，结果按清单顺序发布', async () => {
  const body = Array.from({ length: 5 }, (_, i) => `#EXTINF:2,\n${i}.ts`).join('\n#EXT-X-DISCONTINUITY\n')
  let inFlight = 0
  let peak = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('.m3u8'))
      return new Response(playlist(body))
    const index = Number(url.slice(-4, -3))
    peak = Math.max(peak, ++inFlight)
    await new Promise(resolve => setTimeout(resolve, index ? 1 : 10))
    inFlight--
    return new Response(transportStream([index + 1]))
  })
  const io = new HlsIO()
  await io.open({ url: 'https://example.test/video.m3u8' })
  expect(peak).toBe(3)
  expect(io.segments.map(segment => segment.presentationTimeline?.originTimestamp))
    .toEqual([1, 2, 3, 4, 5].map(i => i * 1_000_000))
  io.destroy()
})
