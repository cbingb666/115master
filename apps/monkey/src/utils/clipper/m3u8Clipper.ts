import type { FrameData, FrameRequest, FrameTicket } from './DecoderFlow'
import type { HlsOpenOptions } from './io/HlsIO'
import type { Logger } from '@/utils/logger'
import { appLogger } from '@/utils/logger'
import { DecoderFlow } from './DecoderFlow'
import { HlsIO } from './io/HlsIO'

export type { FrameRequest, FrameTicket } from './DecoderFlow'

const TIMEOUT_MS = 5000

export interface FrameBatch {
  readonly frames: readonly FrameTicket[]
  /** 仅表示资源清理完成，各采样点的错误由 result 传播。 */
  readonly finished: Promise<void>
}

interface SeekBatchOptions {
  requests: readonly FrameRequest[]
  firstFramePriority?: boolean
  samplingInterval?: number
  logger?: Logger
}

export class M3U8ClipperNew {
  protected logger = appLogger.sub('M3U8ClipperNew')
  private flows = new Set<DecoderFlow>()

  constructor(private options: HlsOpenOptions, public hlsIo = new HlsIO()) {
    this.logger.enableSilentMode()
  }

  destroy() {
    for (const flow of this.flows)
      flow.destroy()
    this.flows.clear()
    this.hlsIo.destroy()
  }

  async open(signal?: AbortSignal): Promise<void> {
    await this.hlsIo.open(this.options, signal)
  }

  /** 固定同分片目标集合，一次解码逐点交付，各点分别拥有返回帧。 */
  seekBatch({ requests, firstFramePriority = true, samplingInterval = 1, logger = this.logger }: SeekBatchOptions): FrameBatch {
    if (!requests.length)
      return { frames: [], finished: Promise.resolve() }
    const segments = requests.map(({ time }) => {
      if (!Number.isFinite(time))
        throw new TypeError('Invalid time')
      return this.hlsIo.readSegment(time)
    })
    const segment = segments[0]
    if (!segment || segments.some(candidate => candidate !== segment))
      throw new RangeError('Batch samples must belong to one segment')
    if (!segment.presentationTimeline && !firstFramePriority)
      throw new Error('未校准展示时间轴时只能提取分片首帧')
    const flow = new DecoderFlow({
      requests,
      baseTime: segment.timestamp,
      timeline: segment.presentationTimeline,
      segmentUrl: segment.url,
      firstFramePriority: firstFramePriority || samplingInterval > segment.duration,
      io: this.hlsIo,
      logger,
    })
    this.flows.add(flow)
    const finished = flow.run(TIMEOUT_MS).catch(error => flow.destroy(error)).finally(() => {
      this.flows.delete(flow)
      logger.clearLogs()
    })
    return { frames: flow.frames, finished }
  }

  async seek(
    time: number,
    firstFramePriority = true,
    samplingInterval = 1,
    logger?: Logger,
    signal?: AbortSignal,
  ): Promise<FrameData | undefined> {
    const batch = this.seekBatch({ requests: [{ time, signal }], firstFramePriority, samplingInterval, logger })
    try {
      return await batch.frames[0]?.result
    }
    finally {
      await batch.finished
    }
  }
}
