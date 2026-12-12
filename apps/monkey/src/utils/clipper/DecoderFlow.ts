import type { AvcFrameData, TsDemuxerModule } from './demuxerTsNew'
import type { ChunkReader } from './io/ChunkIO'
import type { FetchIO } from './io/FetchIO'
import type { PresentationTimeline } from './presentationTimeline'
import type { Logger } from '@/utils/logger'
import { time as timeUtils } from '@115master/utils'
import { DecoderFlowError } from './DecoderFlowError'
import { DemuxerTsNew, loadTsDemuxer } from './demuxerTsNew'
import { unwrapTimestamp } from './presentationTimeline'

export interface FrameData {
  videoFrame: VideoFrame
  frameTime: number
  seekTime: number
  consumedTime: number
}

export interface FrameRequest {
  readonly time: number
  readonly signal?: AbortSignal
}

export interface FrameTicket {
  readonly time: number
  readonly result: Promise<FrameData | undefined>
}

type DecoderInput
  = | { kind: 'config', codec: string }
    | { kind: 'chunk', chunk: EncodedVideoChunk }

interface PendingFrame {
  time: number
  resolve: (frame: FrameData | undefined) => void
  reject: (error: unknown) => void
  detach: () => void
}

export interface DecoderFlowOptions {
  requests: readonly FrameRequest[]
  baseTime: number
  timeline: PresentationTimeline | undefined
  segmentUrl: string
  firstFramePriority: boolean
  io: FetchIO
  logger?: Logger
}

/** 一个分片的固定采样集合；每点独立交付，最后一个需求结束后释放共享资源。 */
export class DecoderFlow {
  readonly frames: readonly FrameTicket[]
  private controller = new AbortController()
  private pending = new Set<PendingFrame>()
  private videoDecoder: VideoDecoder | undefined
  private demuxer: DemuxerTsNew | undefined
  private reader: ChunkReader | undefined
  private sampleQueue: DecoderInput[] = []
  private configuredCodec: string | undefined
  private timestampReference?: number
  private keyFrameRequired = true
  private stopped = false
  private startedAt = 0
  private notify: () => void
  private changed: Promise<void>
  private interrupted: Promise<never>

  constructor(private options: DecoderFlowOptions) {
    const { timeline, baseTime } = options
    if (timeline)
      this.timestampReference = timeline.originTimestamp + timeUtils.secondsToMicroseconds(baseTime - timeline.time, 'none')
    this.notify = () => {}
    this.changed = new Promise<void>((resolve) => {
      this.notify = resolve
    })
    this.interrupted = new Promise<never>((_resolve, reject) => {
      this.controller.signal.addEventListener('abort', () => reject(this.controller.signal.reason), { once: true })
    })
    void this.interrupted.catch(() => {})
    this.frames = options.requests.map(({ time, signal }) => {
      const result = new Promise<FrameData | undefined>((resolve, reject) => {
        let request: PendingFrame
        const abort = () => {
          this.settle(request, () => reject(signal?.reason))
          if (!this.pending.size)
            this.destroy()
        }
        request = { time, resolve, reject, detach: () => signal?.removeEventListener('abort', abort) }
        this.pending.add(request)
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted)
          this.settle(request, () => reject(signal.reason))
      })
      return { time, result }
    })
    if (!this.pending.size)
      this.destroy()
  }

  /** 包含网络读取的完整期限；返回时底层资源已经关闭。 */
  async run(timeoutMs: number): Promise<void> {
    const targetTime = this.pending.values().next().value?.time ?? 0
    const timer = setTimeout(() => this.destroy(new DecoderFlowError.Timeout(targetTime, timeoutMs)), timeoutMs)
    this.startedAt = Date.now()
    try {
      if (!this.pending.size)
        return
      this.controller.signal.throwIfAborted()
      const demuxerModule = await Promise.race([loadTsDemuxer(), this.interrupted])
      this.controller.signal.throwIfAborted()
      this.initialize(demuxerModule)
      while (!this.stopped && this.pending.size) {
        const changed = this.changed
        const decoder = this.videoDecoder
        const reader = this.reader
        if (!decoder || !reader)
          throw new DecoderFlowError.NotInitialized(!decoder ? 'videoDecoder' : 'reader')
        while (this.sampleQueue.length && decoder.decodeQueueSize < 16 && !this.stopped) {
          const input = this.sampleQueue.shift()
          if (input?.kind === 'config') {
            if (input.codec !== this.configuredCodec) {
              try {
                decoder.configure({ codec: input.codec })
                this.configuredCodec = input.codec
                this.keyFrameRequired = true
              }
              catch (error) {
                throw new DecoderFlowError.DecoderConfiguration(input.codec, error)
              }
            }
          }
          else if (input) {
            if (decoder.state !== 'configured' || (this.keyFrameRequired && input.chunk.type !== 'key'))
              continue
            decoder.decode(input.chunk)
            this.keyFrameRequired = false
          }
        }
        if (this.stopped)
          break
        if (!this.sampleQueue.length && reader.isDoned) {
          if (decoder.state === 'configured')
            await Promise.race([decoder.flush(), this.interrupted])
          for (const request of this.pending)
            this.settle(request, () => request.resolve(undefined))
          break
        }
        if (!this.sampleQueue.length && !reader.isDoned && decoder.decodeQueueSize < 16) {
          await this.readChunk()
          continue
        }
        await Promise.race([changed, this.interrupted])
      }
    }
    catch (error) {
      this.destroy(error)
    }
    finally {
      clearTimeout(timer)
      this.destroy()
    }
  }

  destroy(reason: unknown = new DOMException('The operation was aborted', 'AbortError')) {
    if (this.stopped)
      return
    this.stopped = true
    for (const request of this.pending)
      this.settle(request, () => request.reject(reason))
    this.controller.abort(reason)
    this.sampleQueue = []
    this.demuxer?.destroy()
    this.demuxer = undefined
    if (this.videoDecoder && this.videoDecoder.state !== 'closed')
      this.videoDecoder.close()
    this.videoDecoder = undefined
    this.wake()
  }

  private initialize(demuxerModule: TsDemuxerModule) {
    this.videoDecoder = new VideoDecoder({
      output: frame => this.processFrame(frame),
      error: error => this.destroy(new DecoderFlowError.DecoderRuntime(error)),
    })
    this.videoDecoder.ondequeue = () => this.wake()
    this.demuxer = new DemuxerTsNew({
      onConfig: ({ codec }) => {
        if (this.stopped)
          return
        this.sampleQueue.push({ kind: 'config', codec })
      },
      onAvcFrameData: frame => this.enqueue(frame),
      onDone: () => this.wake(),
    }, demuxerModule)
    this.reader = this.options.io.createChunkReader(this.options.segmentUrl, 0, undefined, this.controller.signal)
  }

  private async readChunk() {
    const reader = this.reader
    if (!reader)
      throw new DecoderFlowError.NotInitialized('reader')
    try {
      const bytes = await Promise.race([reader.next(), this.interrupted])
      if (!this.stopped)
        this.demuxer?.push(bytes ?? new ArrayBuffer(0), { done: reader.isDoned, takeOwnership: true })
    }
    catch (error) {
      if (this.controller.signal.aborted)
        throw this.controller.signal.reason
      throw new DecoderFlowError.DataRead(error)
    }
  }

  private enqueue({ avcFrame, rawData }: AvcFrameData) {
    if (this.stopped || avcFrame.pts === undefined)
      return
    const pts = timeUtils.secondsToMicroseconds(avcFrame.pts, 'none')
    // 未校准的封面只需在本分片内处理 PTS 回绕。
    this.timestampReference ??= pts
    const timestamp = unwrapTimestamp(pts, this.timestampReference)
    if (!avcFrame.duration)
      return
    this.sampleQueue.push({
      kind: 'chunk',
      chunk: new EncodedVideoChunk({
        type: avcFrame.keyframe ? 'key' : 'delta',
        timestamp,
        data: rawData,
      }),
    })
  }

  private processFrame(frame: VideoFrame) {
    try {
      if (this.stopped)
        return
      const { timeline, baseTime } = this.options
      const frameTime = timeline
        ? timeUtils.microsecondsToSeconds(timeUtils.secondsToMicroseconds(timeline.time) + frame.timestamp - timeline.originTimestamp)
        : baseTime
      for (const request of this.pending) {
        if (this.options.firstFramePriority || frameTime >= request.time) {
          const result: FrameData = { videoFrame: frame.clone(), frameTime, seekTime: request.time, consumedTime: Date.now() - this.startedAt }
          this.settle(request, () => request.resolve(result))
        }
      }
      if (!this.pending.size)
        this.destroy()
    }
    catch (error) {
      this.destroy(new DecoderFlowError.DecoderRuntime(error))
    }
    finally {
      frame.close()
    }
  }

  private settle(request: PendingFrame, complete: () => void) {
    if (!this.pending.delete(request))
      return
    request.detach()
    complete()
    this.wake()
  }

  private wake() {
    this.notify()
    this.changed = new Promise<void>((resolve) => {
      this.notify = resolve
    })
  }
}
