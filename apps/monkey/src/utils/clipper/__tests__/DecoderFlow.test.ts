import type { AVCFrame } from '@cbingbing/demuxer'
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
}))
vi.mock('../demuxerTsNew', () => ({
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
        const avcFrame: AVCFrame = Object.assign([], { pts, duration: 1, keyframe: control.keyframePts.includes(pts) })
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
  vi.stubGlobal('EncodedVideoChunk', class {
    timestamp: number
    type: EncodedVideoChunkType
    constructor(options: EncodedVideoChunkInit) {
      this.timestamp = options.timestamp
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
      for (const chunk of this.delayed)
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
function clipper() {
  const result = new M3U8ClipperNew({ url: 'https://example.test/video.m3u8' })
  result.hlsIo.segments = [{ timestamp: 0, endTime: 6, duration: 6, url: 'https://example.test/0.ts', uri: '0.ts', timeline: 0 }]
  return result
}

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
  const rejected = expect(batch.frames[0]!.result).rejects.toBeDefined()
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

it.each([false, true])('前导增量帧在首个关键帧前跳过，初始配置 %s 时正确校准采样时间', async (configureAtStart) => {
  control.configureAtStart = configureAtStart
  control.configBeforePts = configureAtStart ? [] : [12]
  control.keyframePts = [12]
  control.chunks = [[10, 11, 12, 13, 15]]
  const batch = clipper().seekBatch({ requests: [1, 3].map(time => ({ time })), firstFramePriority: false, samplingInterval: 2 })
  const results = await Promise.all(batch.frames.map(ticket => ticket.result))
  await batch.finished
  expect(results.map(result => result?.frameTime)).toEqual([1, 3])
  expect(control.decodeTimes).toEqual([12, 13, 15].map(time => time * 1e6))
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
