import type { DemuxerTsNew } from '../demuxerTsNew'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { M3U8ClipperNew } from '../m3u8Clipper'

const control = vi.hoisted(() => ({
  chunks: [[10, 11, 13, 15]],
  delayUntilFlush: false,
  decodeTimes: [] as number[],
  closedTimes: [] as number[],
  flushSizes: [] as number[],
  decoders: 0,
  demuxers: 0,
  eof: 0,
  configBeforePts: [] as number[],
  keyframePts: [10],
  repeatedCodec: 'avc1.42E01E',
  configureAtStart: true,
  durations: new Map<number, number | undefined>(),
  loadDemuxer: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('../demuxerTsNew', () => ({
  loadTsDemuxer: control.loadDemuxer,
  DemuxerTsNew: class {
    private configured = false
    constructor(private options: ConstructorParameters<typeof DemuxerTsNew>[0]) {
      control.demuxers++
    }

    push(_bytes: ArrayBuffer, options?: { done: boolean }) {
      if (!this.configured && control.configureAtStart) {
        this.options.onConfig({ codec: 'avc1.42E01E', width: 320, height: 180 })
        this.configured = true
      }
      for (const pts of control.chunks.shift() ?? []) {
        if (control.configBeforePts.includes(pts))
          this.options.onConfig({ codec: control.repeatedCodec, width: 320, height: 180 })
        const duration = control.durations.has(pts) ? control.durations.get(pts) : 1
        const avcFrame = { pts, duration, keyframe: control.keyframePts.includes(pts) }
        this.options.onAvcFrameData({ avcFrame, rawData: new Uint8Array([pts]) })
      }
      if (options?.done)
        control.eof++
      this.options.onDone()
    }

    destroy() {}
  },
}))

beforeEach(() => {
  control.chunks = [[10, 11, 13, 15]]
  control.delayUntilFlush = false
  control.decodeTimes = []
  control.closedTimes = []
  control.flushSizes = []
  control.decoders = 0
  control.demuxers = 0
  control.eof = 0
  control.configBeforePts = []
  control.keyframePts = [10]
  control.repeatedCodec = 'avc1.42E01E'
  control.configureAtStart = true
  control.durations.clear()
  control.loadDemuxer.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('EncodedVideoChunk', class {
    timestamp: number
    type: EncodedVideoChunkType
    constructor(options: EncodedVideoChunkInit) {
      this.timestamp = Math.trunc(options.timestamp)
      this.type = options.type
    }
  })
  vi.stubGlobal('VideoFrame', class {
    timestamp: number
    constructor(_source: unknown, options: { timestamp: number }) {
      this.timestamp = options.timestamp
    }

    clone() {
      return frame(this.timestamp)
    }

    close() {
      control.closedTimes.push(this.timestamp)
    }
  })
  vi.stubGlobal('VideoDecoder', class {
    state = 'unconfigured'
    decodeQueueSize = 0
    ondequeue: (() => void) | undefined
    delayed: EncodedVideoChunk[] = []
    keyRequired = true
    constructor(private options: VideoDecoderInit) {
      control.decoders++
    }

    configure() {
      this.state = 'configured'
      this.keyRequired = true
    }

    decode(chunk: EncodedVideoChunk) {
      if (this.state !== 'configured')
        throw new DOMException('Decoder is not configured', 'InvalidStateError')
      if (this.keyRequired && chunk.type !== 'key')
        throw new DOMException('A key frame is required', 'DataError')
      this.keyRequired = false
      control.decodeTimes.push(chunk.timestamp)
      if (control.delayUntilFlush)
        this.delayed.push(chunk)
      else
        this.options.output(frame(chunk.timestamp))
    }

    async flush() {
      control.flushSizes.push(control.decodeTimes.length)
      for (const chunk of this.delayed.sort((a, b) => a.timestamp - b.timestamp))
        this.options.output(frame(chunk.timestamp))
    }

    close() {
      this.state = 'closed'
    }
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]))))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function frame(timestamp: number) {
  return new VideoFrame(new Uint8Array(4), { timestamp, format: 'RGBA', codedWidth: 1, codedHeight: 1 })
}
function clipper(baseTime = 0, originTimestamp = 10 * 1e6) {
  const result = new M3U8ClipperNew({ url: 'https://example.test/video.m3u8' })
  result.hlsIo.segments = [{ timestamp: baseTime, endTime: baseTime + 6, duration: 6, url: 'https://example.test/0.ts', uri: '0.ts', timeline: 0, presentationTimeline: { time: baseTime, originTimestamp } }]
  result.hlsIo.duration = baseTime + 6
  return result
}

it('分片首帧模式跳过所有时间轴的校准，只下载目标分片，并以分片起点标记封面', async () => {
  const playlist = '#EXTM3U\n#EXTINF:6,\n0.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:6,\n1.ts\n#EXTINF:6,\n2.ts\n#EXT-X-ENDLIST\n'
  vi.mocked(fetch).mockResolvedValueOnce(new Response(playlist))
  const source = new M3U8ClipperNew({ url: 'https://example.test/video.m3u8', timelineMode: 'segment' })
  await source.open()
  expect(fetch).toHaveBeenCalledOnce()
  expect(control.loadDemuxer).not.toHaveBeenCalled()
  await expect(source.seek(13, false)).rejects.toThrow('首帧')

  const result = await source.seek(13)
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    'https://example.test/video.m3u8',
    'https://example.test/2.ts',
  ])
  expect(result).toMatchObject({ frameTime: 12, seekTime: 13 })
  expect(result?.videoFrame.timestamp).toBe(10 * 1e6)
  result?.videoFrame.close()
  source.destroy()
})

it('中途分片沿用首分片的展示时间轴，保留与 EXTINF 边界的 100ms 偏移', async () => {
  const source = clipper()
  source.hlsIo.segments = [{ timestamp: 2300, endTime: 2306, duration: 6, url: 'https://example.test/middle.ts', uri: 'middle.ts', timeline: 0, presentationTimeline: { time: 0, originTimestamp: 10 * 1e6 } }]
  control.chunks = [[2309.9, 2310.1, 2311]]
  control.keyframePts = [2309.9]
  const result = await source.seek(2300.1, true, 1)
  expect(result?.frameTime).toBe(2299.9)
  expect(result?.videoFrame.timestamp).toBe(2309.9 * 1e6)
  result?.videoFrame.close()
})

it('精确选帧不将目标前一秒内的旧画面提前交付', async () => {
  control.chunks = [[10, 10.1, 10.2, 11]]
  const result = await clipper().seek(0.2, false, 1)
  expect(result?.frameTime).toBe(0.2)
  expect(result?.videoFrame.timestamp).toBe(10.2 * 1e6)
  result?.videoFrame.close()
})

it('时间戳回绕后的分片继续使用同一展示时间轴', async () => {
  const period = 2 ** 33 / 90000
  const source = clipper()
  source.hlsIo.segments = [{ timestamp: 2, endTime: 8, duration: 6, url: 'https://example.test/wrap.ts', uri: 'wrap.ts', timeline: 0, presentationTimeline: { time: 0, originTimestamp: Math.round((period - 1) * 1e6) } }]
  control.chunks = [[1, 1.2, 2]]
  control.keyframePts = [1]
  const result = await source.seek(2, false, 1)
  expect(result?.frameTime).toBe(2)
  result?.videoFrame.close()
})

it('discontinuity 累计时间的浮点误差不会将整秒帧标到前一秒', async () => {
  const groupStart = Array.from({ length: 10 }).reduce<number>(total => total + 0.1, 0)
  const result = await clipper(groupStart).seek(groupStart, true, 1)
  expect(result?.frameTime).toBe(1)
  result?.videoFrame.close()
})

it('同分片多个时间点共享一次读取和解码，分别返回匹配帧', async () => {
  const batch = clipper().seekBatch({ requests: [1, 3, 5].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([1, 3, 5])
  expect(results.map(result => result?.seekTime)).toEqual([1, 3, 5])
  expect(control.decoders).toBe(1)
  expect(control.demuxers).toBe(1)
  expect(fetch).toHaveBeenCalledOnce()
  expect(control.closedTimes).toHaveLength(4)
  for (const result of results)
    result?.videoFrame.close()
  expect(control.closedTimes).toHaveLength(7)
})

it.each([0, 100.25])('非整数微秒 PTS 在分片起点 %s 返回准确的零点和整秒帧时间', async (baseTime) => {
  const pts = [129000, 219000, 309000].map(ticks => ticks / 90000)
  control.chunks = [pts]
  control.keyframePts = [pts[0]!]
  const times = [baseTime, baseTime + 1, baseTime + 2]
  const batch = clipper(baseTime, Math.round(pts[0]! * 1e6)).seekBatch({ requests: times.map(time => ({ time })), firstFramePriority: false })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual(times)
  expect(results.map(result => result?.seekTime)).toEqual(times)
  for (const result of results)
    result?.videoFrame.close()
})

it('零时长前导帧的非整数微秒 PTS 仍保持首个关键帧的真实时间偏移', async () => {
  const pts = [129000, 219000, 309000].map(ticks => ticks / 90000)
  control.chunks = [pts]
  control.keyframePts = [pts[1]!]
  control.durations.set(pts[0]!, 0)
  const batch = clipper(100.25, Math.round(pts[0]! * 1e6)).seekBatch({ requests: [{ time: 101.25 }, { time: 102.25 }], firstFramePriority: false })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([101.25, 102.25])
  for (const result of results)
    result?.videoFrame.close()
})

it('先匹配的点在剩余分片读取完成前交付', async () => {
  control.chunks = [[10, 11], [13, 15]]
  let finishRead: (response: Response) => void = () => {
    throw new Error('没有等待中的读取')
  }
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array(188 * 1024 * 2), { status: 206 }))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => {
      finishRead = resolve
    })))
  const batch = clipper().seekBatch({ requests: [1, 3, 5].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  let lastFinished = false
  void batch.frames[2]!.result.then(() => {
    lastFinished = true
  })
  const first = await batch.frames[0]!.result
  expect(first?.frameTime).toBe(1)
  expect(lastFinished).toBe(false)
  expect(control.flushSizes).toEqual([])
  finishRead(new Response(new Uint8Array([1]), { status: 206 }))
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  for (const result of results)
    result?.videoFrame.close()
})

it('输入结束提交全部样本后才排空解码器，尾帧可匹配，未找到点返回空', async () => {
  control.delayUntilFlush = true
  const batch = clipper().seekBatch({ requests: [1, 5, 6].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(control.eof).toBe(1)
  expect(control.flushSizes).toEqual([4])
  expect(results.map(result => result?.frameTime)).toEqual([1, 5, undefined])
  for (const result of results)
    result?.videoFrame.close()
})

it('相同时间的消费者独立取消，仍需要的点继续取得结果', async () => {
  const controller = new AbortController()
  const batch = clipper().seekBatch({ requests: [{ time: 3, signal: controller.signal }, { time: 3 }], firstFramePriority: false })
  const rejected = expect(batch.frames[0]!.result).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejected
  const result = await batch.frames[1]!.result
  expect(result?.frameTime).toBe(3)
  result?.videoFrame.close()
  await batch.finished
})

it('首帧优先兼容单点 seek，采样间隔超过分片时也自动启用', async () => {
  const first = await clipper().seek(5, true, 1)
  expect(first?.frameTime).toBe(0)
  first?.videoFrame.close()
  control.chunks = [[10, 11, 13, 15]]
  const batch = clipper().seekBatch({ requests: [{ time: 5 }], firstFramePriority: false, samplingInterval: 10 })
  const result = await batch.frames[0]!.result
  expect(result?.frameTime).toBe(0)
  result?.videoFrame.close()
  await batch.finished
})

it('首次网络读取悬挂也会超时终止，finished 等待清理完成', async () => {
  vi.useFakeTimers()
  let signal: AbortSignal | undefined
  vi.stubGlobal('fetch', vi.fn((_url, options) => {
    signal = options.signal
    return new Promise<Response>(() => {})
  }))
  const batch = clipper().seekBatch({ requests: [{ time: 1 }] })
  const rejected = expect(batch.frames[0]!.result).rejects.toMatchObject({ name: 'DecoderFlowTimeout' })
  await vi.advanceTimersByTimeAsync(5000)
  await rejected
  await batch.finished
  expect(signal?.aborted).toBe(true)
})

it.each(['abort', 'timeout'])('%s 结束仍在等待解复用模块的批次', async (action) => {
  vi.useFakeTimers()
  let finishLoad: () => void = () => {}
  const loading = new Promise<void>((resolve) => {
    finishLoad = resolve
  })
  control.loadDemuxer.mockReturnValueOnce(loading)
  const controller = new AbortController()
  const batch = clipper().seekBatch({ requests: [{ time: 1, signal: controller.signal }] })
  const name = action === 'abort' ? 'AbortError' : 'DecoderFlowTimeout'
  const rejected = expect(batch.frames[0]!.result).rejects.toMatchObject({ name })
  if (action === 'abort')
    controller.abort()
  else
    await vi.advanceTimersByTimeAsync(5000)
  await rejected
  await batch.finished
  finishLoad()
  await loading
  expect(control.demuxers).toBe(0)
  expect(control.decoders).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['avc1.42E01E', 'avc1.640028'])('分片配置 %s 按样本顺序生效，不破坏先前增量帧的解码上下文', async (codec) => {
  control.repeatedCodec = codec
  control.chunks = [[10, 11], [12, 13, 15]]
  control.configBeforePts = [13]
  control.keyframePts = [10, 13]
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array(188 * 1024 * 2), { status: 206 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 206 })))
  const batch = clipper().seekBatch({ requests: [1, 3, 5].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(async (ticket) => {
    const result = await ticket.result
    result?.videoFrame.close()
    return result?.frameTime
  }))
  await batch.finished
  expect(results).toEqual([1, 3, 5])
  expect(control.decodeTimes).toEqual([10, 11, 12, 13, 15].map(time => time * 1e6))
})

it.each([false, true])('跳过前导帧保留原时间轴，初始配置 %s 时画面与时间对应', async (configureAtStart) => {
  control.configureAtStart = configureAtStart
  control.configBeforePts = configureAtStart ? [] : [12]
  control.keyframePts = [12]
  control.chunks = [[10, 11, 12, 13, 15]]
  const batch = clipper(100).seekBatch({ requests: [101, 103, 105].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([102, 103, 105])
  expect(results.map(result => result?.videoFrame.timestamp)).toEqual([12, 13, 15].map(time => time * 1e6))
  expect(results.map(result => result?.seekTime)).toEqual([101, 103, 105])
  expect(control.decodeTimes).toEqual([12, 13, 15].map(time => time * 1e6))
  for (const result of results)
    result?.videoFrame.close()
})

it('前导帧和解码后的帧发生重排时仍按原展示时间定位', async () => {
  control.configureAtStart = false
  control.configBeforePts = [12]
  control.keyframePts = [12]
  control.chunks = [[11], [10, 12, 15, 13, 14]]
  control.delayUntilFlush = true
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array(188 * 1024 * 2), { status: 206 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 206 })))
  const batch = clipper(100).seekBatch({ requests: [101, 103, 105].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([102, 103, 105])
  expect(results.map(result => result?.videoFrame.timestamp)).toEqual([12, 13, 15].map(time => time * 1e6))
  expect(control.decodeTimes).toEqual([12, 15, 13, 14].map(time => time * 1e6))
  for (const result of results)
    result?.videoFrame.close()
})

it('首帧优先保留关键帧在原时间轴上的实际位置', async () => {
  control.configureAtStart = false
  control.configBeforePts = [12]
  control.keyframePts = [12]
  control.chunks = [[10, 11, 12, 13, 15]]
  const result = await clipper(100).seek(101, true, 2)
  expect(result?.frameTime).toBe(102)
  expect(result?.videoFrame.timestamp).toBe(12 * 1e6)
  result?.videoFrame.close()
})

it('前导帧的零时间戳仍作为原时间轴起点保留', async () => {
  control.configureAtStart = false
  control.configBeforePts = [1]
  control.keyframePts = [1]
  control.chunks = [[0, 1, 2, 3]]
  const batch = clipper(100, 0).seekBatch({ requests: [101, 103].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([101, 103])
  expect(results.map(result => result?.videoFrame.timestamp)).toEqual([1, 3].map(time => time * 1e6))
  for (const result of results)
    result?.videoFrame.close()
})

it.each([false, true])('分片结束仍无关键帧时返回空，初始配置 %s 不提交不可解码帧', async (configureAtStart) => {
  control.configureAtStart = configureAtStart
  control.keyframePts = []
  control.chunks = [[10, 11, 13]]
  const batch = clipper().seekBatch({ requests: [1, 3].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  expect(await Promise.all(batch.frames.map(ticket => ticket.result))).toEqual([undefined, undefined])
  await batch.finished
  expect(control.decodeTimes).toEqual([])
})

it.each([0, undefined])('前导帧时长为 %s 时仍保留零时间戳锚点，不提交该帧解码', async (duration) => {
  control.configureAtStart = false
  control.configBeforePts = [2]
  control.keyframePts = [2]
  control.chunks = [[0, 2, 3, 5]]
  control.durations.set(0, duration)
  const batch = clipper(100, 0).seekBatch({ requests: [101, 103, 105].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([102, 103, 105])
  expect(results.map(result => result?.videoFrame.timestamp)).toEqual([2, 3, 5].map(time => time * 1e6))
  expect(results.map(result => result?.seekTime)).toEqual([101, 103, 105])
  expect(control.decodeTimes).toEqual([2, 3, 5].map(time => time * 1e6))
  for (const result of results)
    result?.videoFrame.close()
})
