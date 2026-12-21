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
export interface HlsOpenOptions {
  /** 请求 URL */
  url: string
  /** 请求头 */
  headers?: Record<string, string>
  /** 请求选项 */
  fetchOptions?: RequestInit
  /** 默认校准展示时间轴。只取分片首帧时可按清单定位，跳过校准下载。 */
  timelineMode?: 'presentation' | 'segment'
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
  presentationTimeline?: PresentationTimeline
}

/**
 * HlsIO 类 - 负责从URL获取指定范围的视频数据
 * 处理数据块的读取和管理
 */
export class HlsIO extends FetchIO {
  /** 请求信息 */
  info: HlsOpenOptions | undefined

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
  async open(info: HlsOpenOptions, signal?: AbortSignal): Promise<void> {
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
    /** 分片边界已按微秒对齐，只需对齐一次查询时间。 */
    const timestamp = timeUtils.microsecondsToSeconds(timeUtils.secondsToMicroseconds(time))
    let low = 0
    let high = this.segments.length - 1
    // 分片结束时间递增，边界归下一片，全片终点归末片。
    while (low < high) {
      const mid = (low + high) >>> 1
      if (timestamp < this.segments[mid].endTime)
        high = mid
      else
        low = mid + 1
    }
    const segment = this.segments[low]
    if (segment && timestamp >= segment.timestamp && timestamp <= segment.endTime)
      return segment
    throw new Error('时间超出范围')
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

  async calibrateSegment(time: number, signal: AbortSignal) {
    const target = this.readSegment(time)
    if (target.presentationTimeline)
      return
    const group = this.segments.filter(segment => segment.timeline === target.timeline)
    const timeline = await this.readPresentationTimeline(group[0], signal, true)
    for (const segment of group)
      segment.presentationTimeline = timeline
  }

  protected async readPlaylist(info: HlsOpenOptions, signal: AbortSignal) {
    const response = await fetch(info.url, {
      headers: info.headers,
      signal,
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Error(`视频播放源加载失败（HTTP ${response.status}）`)
    }
    return response.text()
  }

  /**
   * 获取主播放列表
   */
  private async fetchMasterPlaylist(): Promise<void> {
    if (!this.info) {
      throw new Error('info is undefined')
    }
    const m3u8Text = await this.readPlaylist(this.info, this.controller.signal)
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
    const segments: Segment[] = parser.manifest.segments.map((segment) => {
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
    if (this.info.timelineMode !== 'segment')
      await this.calibrateTimelines(segments)
    this.controller.signal.throwIfAborted()
    this.segments = segments
    this.duration = timeUtils.microsecondsToSeconds(endMicroseconds)
  }

  private async calibrateTimelines(segments: Segment[]) {
    const groups = new Map<number, Segment[]>()
    for (const segment of segments) {
      const sequence = segment.timeline ?? 0
      const group = groups.get(sequence)
      if (group)
        group.push(segment)
      else
        groups.set(sequence, [segment])
    }

    /** 每条连续时间轴只读一次首分片，同时限制并发下载和解复用器数量。 */
    const pending = groups.values()
    const batch = new AbortController()
    const abort = () => batch.abort(this.controller.signal.reason)
    this.controller.signal.addEventListener('abort', abort, { once: true })
    const calibrate = async () => {
      for (let item = pending.next(); !item.done; item = pending.next()) {
        batch.signal.throwIfAborted()
        const timeline = await this.readPresentationTimeline(item.value[0], batch.signal)
        for (const segment of item.value)
          segment.presentationTimeline = timeline
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(groups.size, 3) }, calibrate))
    }
    finally {
      this.controller.signal.removeEventListener('abort', abort)
      batch.abort()
    }
  }

  private async readPresentationTimeline(segment: Segment, signal: AbortSignal, stopAtFirstPts = false): Promise<PresentationTimeline> {
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted)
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
        if (stopAtFirstPts && originTimestamp !== undefined)
          break
      }
      if (originTimestamp === undefined)
        throw new Error('视频分片缺少有效时间戳')
      return { time: segment.timestamp, originTimestamp }
    }
    finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      demuxer?.destroy()
    }
  }
}
