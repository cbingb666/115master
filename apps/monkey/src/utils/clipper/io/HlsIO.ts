import type { Segment as M3U8Segment } from 'm3u8-parser'
import type { PresentationTimeline } from '../presentationTimeline'
import { time as timeUtils } from '@115master/utils'
import { Parser } from 'm3u8-parser'
import { DemuxerTsNew, loadTsDemuxer } from '../demuxerTsNew'
import { unwrapTimestamp } from '../presentationTimeline'
import { FetchIO } from './FetchIO'

/**
 * 请求信息
 */
interface FetchInfo {
  /** 请求 URL */
  url: string
  /** 请求头 */
  headers?: Record<string, string>
  /** 请求选项 */
  fetchOptions?: RequestInit
}

/**
 * 分段
 */
export type Segment = M3U8Segment & {
  /** 分段 URL */
  url: string
  /** 分段时间戳 */
  timestamp: number
  /** 分段结束时间 */
  endTime: number
  presentationTimeline: PresentationTimeline
}

type UncalibratedSegment = Omit<Segment, 'presentationTimeline'>

/**
 * HlsIO 类 - 负责从URL获取指定范围的视频数据
 * 处理数据块的读取和管理
 */
export class HlsIO extends FetchIO {
  /** 请求信息 */
  info: FetchInfo | undefined

  /** 当前分片索引 */
  segmentIndex = 0

  /** 分片列表 */
  segments: Segment[] = []

  /** 总时长 */
  duration = 0
  private controller = new AbortController()

  constructor() {
    super()
  }

  /**
   * 打开
   * @param info 请求信息
   */
  async open(info: FetchInfo, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    this.info = info
    const abort = () => this.controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      await this.fetchMasterPlaylist()
    }
    finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  /**
   * 读取分片
   * @param time 时间/秒
   * @returns 读取到的分片
   */
  readSegment(time: number): Segment {
    const timestamp = timeUtils.secondsToMicroseconds(time)
    const last = this.segments[this.segments.length - 1]
    if (last && timestamp === timeUtils.secondsToMicroseconds(last.endTime))
      return last
    const index = this.segments.findIndex(
      i => timeUtils.secondsToMicroseconds(i.timestamp) <= timestamp && timestamp < timeUtils.secondsToMicroseconds(i.endTime),
    )
    if (index === -1) {
      throw new Error('时间超出范围')
    }
    return this.segments[index]
  }

  /**
   * 销毁
   */
  destroy() {
    this.controller.abort()
    this.segments = []
    this.duration = 0
    this.info = undefined
  }

  /**
   * 获取主播放列表
   */
  private async fetchMasterPlaylist(): Promise<void> {
    if (!this.info) {
      throw new Error('info is undefined')
    }
    const response = await fetch(this.info.url, {
      headers: this.info.headers,
      signal: this.controller.signal,
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Error(`视频播放源加载失败（HTTP ${response.status}）`)
    }
    const m3u8Text = await response.text()
    if (!m3u8Text.trimStart().startsWith('#EXTM3U'))
      throw new Error('未获取到可用的视频播放源')
    this.controller.signal.throwIfAborted()
    const parser = new Parser({
      uri: this.info.url,
    })
    parser.push(m3u8Text)
    parser.end()
    if (!parser.manifest.segments.length)
      throw new Error('未获取到可用的视频播放源')
    let endMicroseconds = 0
    let fractionalMicroseconds = 0
    const uncalibratedSegments = parser.manifest.segments.map((segment) => {
      const startMicroseconds = endMicroseconds
      const exactDuration = timeUtils.secondsToMicroseconds(segment.duration, 'none') + fractionalMicroseconds
      const durationMicroseconds = timeUtils.roundTimestamp(exactDuration)
      fractionalMicroseconds = exactDuration - durationMicroseconds
      endMicroseconds += durationMicroseconds
      return {
        ...segment,
        duration: timeUtils.microsecondsToSeconds(durationMicroseconds),
        timestamp: timeUtils.microsecondsToSeconds(startMicroseconds),
        endTime: timeUtils.microsecondsToSeconds(endMicroseconds),
        url: new URL(segment.uri, this.info?.url).href,
      }
    })
    const timelines = new Map<number, PresentationTimeline>()
    const segments: Segment[] = []
    for (const segment of uncalibratedSegments) {
      const sequence = segment.timeline ?? 0
      let presentationTimeline = timelines.get(sequence)
      if (!presentationTimeline) {
        presentationTimeline = await this.readPresentationTimeline(segment)
        timelines.set(sequence, presentationTimeline)
      }
      segments.push({ ...segment, presentationTimeline })
    }
    this.controller.signal.throwIfAborted()
    this.segments = segments
    this.duration = timeUtils.microsecondsToSeconds(endMicroseconds)
  }

  private async readPresentationTimeline(segment: UncalibratedSegment): Promise<PresentationTimeline> {
    const controller = new AbortController()
    const abort = () => controller.abort(this.controller.signal.reason)
    this.controller.signal.addEventListener('abort', abort, { once: true })
    if (this.controller.signal.aborted)
      abort()
    const timer = setTimeout(() => controller.abort(new DOMException('视频时间轴校准超时', 'TimeoutError')), 5000)
    const interrupted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
      if (controller.signal.aborted)
        reject(controller.signal.reason)
    })
    void interrupted.catch(() => {})
    let firstTimestamp: number | undefined
    let originTimestamp: number | undefined
    let demuxer: DemuxerTsNew | undefined
    try {
      controller.signal.throwIfAborted()
      const demuxerModule = await Promise.race([loadTsDemuxer(), interrupted])
      controller.signal.throwIfAborted()
      demuxer = new DemuxerTsNew({
        onConfig: () => {},
        onDone: () => {},
        onAvcFrameData: ({ avcFrame }) => {
          if (avcFrame.pts === undefined || !Number.isFinite(avcFrame.pts))
            return
          const timestamp = timeUtils.secondsToMicroseconds(avcFrame.pts)
          firstTimestamp ??= timestamp
          const unwrapped = unwrapTimestamp(timestamp, firstTimestamp)
          originTimestamp = Math.min(originTimestamp ?? unwrapped, unwrapped)
        },
      }, demuxerModule)
      const reader = this.createChunkReader(segment.url, 0, undefined, controller.signal)
      while (!reader.isDoned) {
        const bytes = await Promise.race([reader.next(), interrupted])
        controller.signal.throwIfAborted()
        demuxer.push(bytes ?? new ArrayBuffer(0), { done: reader.isDoned, takeOwnership: true })
      }
      if (originTimestamp === undefined)
        throw new Error('视频分片缺少有效时间戳')
      return { time: segment.timestamp, originTimestamp }
    }
    finally {
      clearTimeout(timer)
      this.controller.signal.removeEventListener('abort', abort)
      demuxer?.destroy()
    }
  }
}
