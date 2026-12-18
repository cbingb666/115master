import type { AACFrame, AvcConfig, AvcFrame } from '@115master/demuxer'
import type { Segment } from './io/HlsIO'
import type { Mp4AacTrackConfig, Mp4AvcTrackConfig, Mp4MuxSample, Mp4MuxTrack } from './mp4Muxer'
import { AdtsStream, AvcStream, Events, NaluTypes, StreamTypes, TSDemux } from '@115master/demuxer'
import { HlsIO } from './io/HlsIO'
import { muxMp4 } from './mp4Muxer'

const TS_TIMESCALE = 90_000
const WRAP_TICKS_33BIT = 2 ** 33
const HALF_WRAP_TICKS = WRAP_TICKS_33BIT / 2

export interface HlsSegmentSlice {
  readonly segments: readonly Segment[]
  readonly start: number
  readonly end: number
}

export interface HlsClipProgress {
  readonly stage: 'downloading' | 'muxing'
  readonly progress: number
  readonly completedSegments?: number
  readonly totalSegments?: number
}

export interface ExportHlsClipOptions {
  readonly url: string
  readonly start: number
  readonly end: number
  readonly signal?: AbortSignal
  readonly onProgress?: (info: HlsClipProgress) => void
  readonly fetchSegment?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>
}

export interface ExportHlsClipResult {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly blob: Blob
  readonly actualStart: number
  readonly actualEnd: number
  readonly videoFrameCount: number
  readonly audioFrameCount: number
}

/** 筛选覆盖 `[start, end]` 区间的连续 HLS 分片。 */
export function selectHlsSegmentsForRange(
  segments: readonly Segment[],
  start: number,
  end: number,
): Segment[] {
  if (!segments.length)
    return []

  const totalDuration = segments[segments.length - 1]!.endTime
  const clampedStart = Math.max(0, Math.min(start, totalDuration))
  const clampedEnd = Math.max(clampedStart, Math.min(end, totalDuration))

  const selected = segments.filter(segment =>
    segment.endTime > clampedStart && segment.timestamp < clampedEnd,
  )

  if (selected.length)
    return selected

  /** 当区间落在精确边界时，返回包含起点的最近分片。 */
  const fallback = segments.find(segment => clampedStart >= segment.timestamp && clampedStart <= segment.endTime)
    ?? segments[segments.length - 1]!
  return [fallback]
}

function unwrapTicks(rawTicks: number, reference: number): number {
  let value = rawTicks
  while (value - reference > HALF_WRAP_TICKS)
    value -= WRAP_TICKS_33BIT
  while (reference - value > HALF_WRAP_TICKS)
    value += WRAP_TICKS_33BIT
  return value
}

/** 将 Annex-B 帧字节拆分为 4 字节长度前缀的 AVCC 样本，并顺带提取 SPS/PPS。 */
function convertAnnexBToAvcc(
  annexB: Uint8Array,
  spsList: Uint8Array[],
  ppsList: Uint8Array[],
): Uint8Array {
  const nalus: Uint8Array[] = []
  let offset = 0
  const len = annexB.byteLength

  const findStartCode = (from: number): { start: number, next: number } | undefined => {
    for (let i = from; i + 2 < len; i++) {
      if (annexB[i] === 0 && annexB[i + 1] === 0) {
        if (annexB[i + 2] === 1)
          return { start: i, next: i + 3 }
        if (i + 3 < len && annexB[i + 2] === 0 && annexB[i + 3] === 1)
          return { start: i, next: i + 4 }
      }
    }
    return undefined
  }

  let current = findStartCode(offset)
  while (current) {
    const next = findStartCode(current.next)
    const naluEnd = next ? next.start : len
    const nalu = annexB.subarray(current.next, naluEnd)
    if (nalu.byteLength > 0) {
      const unitType = nalu[0]! & 0x1F
      if (unitType === NaluTypes.SPS) {
        if (!spsList.some(item => item.byteLength === nalu.byteLength && item.every((b, idx) => b === nalu[idx])))
          spsList.push(nalu.slice())
      }
      else if (unitType === NaluTypes.PPS) {
        if (!ppsList.some(item => item.byteLength === nalu.byteLength && item.every((b, idx) => b === nalu[idx])))
          ppsList.push(nalu.slice())
      }
      else if (unitType !== NaluTypes.AUD) {
        nalus.push(nalu)
      }
    }
    offset = naluEnd
    current = next
  }

  let totalBytes = 0
  for (const nalu of nalus)
    totalBytes += 4 + nalu.byteLength

  const out = new Uint8Array(totalBytes)
  const view = new DataView(out.buffer)
  let writePos = 0
  for (const nalu of nalus) {
    view.setUint32(writePos, nalu.byteLength, false)
    out.set(nalu, writePos + 4)
    writePos += 4 + nalu.byteLength
  }
  return out
}

interface RawVideoFrame {
  readonly data: Uint8Array
  readonly ptsTicks: number
  readonly dtsTicks: number
  readonly keyframe: boolean
}

interface RawAudioFrame {
  readonly data: Uint8Array
  readonly ptsTicks: number
  readonly sampleRate: number
  readonly channelCount: number
  readonly audioObjectType: number
  readonly samplingFrequencyIndex: number
  readonly sampleCount: number
}

export interface DemuxedTsStreams {
  readonly width: number
  readonly height: number
  readonly sps: readonly Uint8Array[]
  readonly pps: readonly Uint8Array[]
  readonly videoFrames: readonly RawVideoFrame[]
  readonly audioFrames: readonly RawAudioFrame[]
}

/** 解复用一段或多段连续 MPEG-TS 分片中的 H.264 与 AAC 样本。 */
export function demuxTsBuffers(segmentBuffers: readonly Uint8Array[]): DemuxedTsStreams {
  const sps: Uint8Array[] = []
  const pps: Uint8Array[] = []
  const videoFrames: RawVideoFrame[] = []
  const audioFrames: RawAudioFrame[] = []

  let width = 0
  let height = 0
  let videoReference: number | undefined
  let audioReference: number | undefined

  const avcStream = new AvcStream({
    onConfig(config: AvcConfig) {
      if (config.width > 0 && config.height > 0) {
        width = config.width
        height = config.height
      }
    },
    onFrame(frame: AvcFrame) {
      const avcc = convertAnnexBToAvcc(frame.rawData, sps, pps)
      if (!avcc.byteLength)
        return
      const rawPts = Math.round(frame.pts * TS_TIMESCALE)
      const rawDts = Math.round(frame.dts * TS_TIMESCALE)
      videoReference ??= rawDts
      const dtsTicks = unwrapTicks(rawDts, videoReference)
      const ptsTicks = unwrapTicks(rawPts, dtsTicks)
      videoReference = dtsTicks
      videoFrames.push({
        data: avcc,
        ptsTicks,
        dtsTicks,
        keyframe: frame.keyframe,
      })
    },
  })

  const adtsStream = new AdtsStream()
  let audioPid: number | undefined

  const drainAudio = () => {
    if (audioPid === undefined)
      return
    const frames = adtsStream.take(audioPid)
    if (!frames)
      return
    for (const frame of frames as AACFrame[]) {
      const rawPts = Math.round(frame.pts)
      audioReference ??= rawPts
      const ptsTicks = unwrapTicks(rawPts, audioReference)
      audioReference = ptsTicks
      audioFrames.push({
        data: frame.data.slice(),
        ptsTicks,
        sampleRate: frame.sampleRate,
        channelCount: frame.channelCount,
        audioObjectType: frame.audioObjectType,
        samplingFrequencyIndex: frame.samplingFrequencyIndex,
        sampleCount: frame.sampleCount,
      })
    }
  }

  const demux = new TSDemux({ decodeCodec: false })
  demux.on(Events.DEMUX_DATA, (packet: { pid: number, stream_type: number, pes: { PTS: number, DTS: number, data_byte: Uint8Array } }) => {
    const { pid, stream_type: streamType, pes } = packet
    if (streamType === StreamTypes.H264) {
      avcStream.push(pes.data_byte, pes.PTS, pes.DTS)
    }
    else if (streamType === StreamTypes.ADTS) {
      audioPid = pid
      adtsStream.push(pes.data_byte, pes.PTS, pes.DTS)
    }
  })

  for (let i = 0; i < segmentBuffers.length; i++)
    demux.push(segmentBuffers[i]!, { done: i === segmentBuffers.length - 1 })

  avcStream.flush()
  drainAudio()
  demux.destroy()

  return { width, height, sps, pps, videoFrames, audioFrames }
}

/** 将解复用的 MPEG-TS 流裁剪到 `[start, end]`（以首个涵盖起点的关键帧对齐）并封装为 MP4。 */
export function remuxTsStreamsToMp4(params: {
  readonly streams: DemuxedTsStreams
  readonly segmentOriginSeconds: number
  readonly start: number
  readonly end: number
}): ExportHlsClipResult {
  const { streams, segmentOriginSeconds, start, end } = params
  if (!streams.videoFrames.length)
    throw new Error('未在 HLS 分片中找到有效的 H.264 视频帧')
  if (!streams.sps.length || !streams.pps.length)
    throw new Error('HLS 视频流缺少 SPS/PPS 解码配置')

  const firstVideoPtsTicks = Math.min(...streams.videoFrames.map(frame => frame.ptsTicks))
  const frameRelTime = (ptsTicks: number) => segmentOriginSeconds + (ptsTicks - firstVideoPtsTicks) / TS_TIMESCALE

  /** 在不晚于 start 的位置找到最近的关键帧，确保首帧独立可解码。 */
  let startIndex = 0
  for (let i = 0; i < streams.videoFrames.length; i++) {
    const frame = streams.videoFrames[i]!
    if (frame.keyframe && frameRelTime(frame.ptsTicks) <= start + 0.05)
      startIndex = i
  }
  if (!streams.videoFrames[startIndex]!.keyframe) {
    const firstKey = streams.videoFrames.findIndex(frame => frame.keyframe)
    if (firstKey >= 0)
      startIndex = firstKey
  }

  let endIndex = startIndex
  for (let i = startIndex; i < streams.videoFrames.length; i++) {
    const rel = frameRelTime(streams.videoFrames[i]!.ptsTicks)
    if (rel <= end + 0.05)
      endIndex = i
  }

  const trimmedVideo = streams.videoFrames.slice(startIndex, Math.max(startIndex + 1, endIndex + 1))
  const defaultFrameDuration = trimmedVideo.length > 1
    ? Math.max(1, Math.round((trimmedVideo[trimmedVideo.length - 1]!.dtsTicks - trimmedVideo[0]!.dtsTicks) / (trimmedVideo.length - 1)))
    : Math.round(TS_TIMESCALE / 30)

  const baseVideoDts = trimmedVideo[0]!.dtsTicks
  const startPresentationTicks = trimmedVideo[0]!.ptsTicks
  const endPresentationTicks = Math.max(...trimmedVideo.map(frame => frame.ptsTicks)) + defaultFrameDuration

  /** 若存在负 CTS（pts < dts），整体将 DTS 向前平移使 CTS 非负，兼顾全平台播放器。 */
  let minCts = 0
  for (const frame of trimmedVideo)
    minCts = Math.min(minCts, frame.ptsTicks - frame.dtsTicks)
  const dtsShift = minCts < 0 ? -minCts : 0

  const videoSamples: Mp4MuxSample[] = trimmedVideo.map((frame, index) => {
    const next = trimmedVideo[index + 1]
    const rawDuration = next ? next.dtsTicks - frame.dtsTicks : defaultFrameDuration
    const duration = rawDuration > 0 && rawDuration < TS_TIMESCALE * 2 ? rawDuration : defaultFrameDuration
    const dts = frame.dtsTicks - baseVideoDts
    const pts = frame.ptsTicks - baseVideoDts + dtsShift
    return {
      data: frame.data,
      dts,
      pts,
      duration,
      keyframe: frame.keyframe,
    }
  })

  const videoMediaOffset = Math.max(0, startPresentationTicks - baseVideoDts + dtsShift)
  const tracks: Mp4MuxTrack[] = [
    {
      kind: 'avc',
      width: streams.width || 1280,
      height: streams.height || 720,
      timescale: TS_TIMESCALE,
      sps: streams.sps,
      pps: streams.pps,
      samples: videoSamples,
      mediaOffset: videoMediaOffset,
    } satisfies Mp4AvcTrackConfig,
  ]

  const trimmedAudio = streams.audioFrames.filter(frame =>
    frame.ptsTicks >= startPresentationTicks - Math.round(TS_TIMESCALE * 0.03)
    && frame.ptsTicks <= endPresentationTicks,
  )

  if (trimmedAudio.length) {
    const firstAudio = trimmedAudio[0]!
    const sampleRate = firstAudio.sampleRate || 48_000
    const audioOffsetTicks = firstAudio.ptsTicks - startPresentationTicks
    const emptyOffsetMs = audioOffsetTicks > 0 ? Math.round((audioOffsetTicks / TS_TIMESCALE) * 1000) : 0
    const audioMediaOffset = audioOffsetTicks < 0 ? Math.round((-audioOffsetTicks / TS_TIMESCALE) * sampleRate) : 0

    let cursor = 0
    const audioSamples: Mp4MuxSample[] = trimmedAudio.map((frame) => {
      const duration = frame.sampleCount || 1024
      const sample: Mp4MuxSample = {
        data: frame.data,
        dts: cursor,
        pts: cursor,
        duration,
        keyframe: true,
      }
      cursor += duration
      return sample
    })

    tracks.push({
      kind: 'aac',
      sampleRate,
      channelCount: firstAudio.channelCount || 2,
      audioObjectType: firstAudio.audioObjectType || 2,
      samplingFrequencyIndex: firstAudio.samplingFrequencyIndex,
      timescale: sampleRate,
      samples: audioSamples,
      mediaOffset: audioMediaOffset,
      emptyOffsetMs,
    } satisfies Mp4AacTrackConfig)
  }

  const bytes = muxMp4(tracks)
  const actualStart = Math.max(0, frameRelTime(startPresentationTicks))
  const actualEnd = Math.max(actualStart + 0.1, frameRelTime(endPresentationTicks))

  return {
    bytes,
    blob: new Blob([bytes], { type: 'video/mp4' }),
    actualStart,
    actualEnd,
    videoFrameCount: videoSamples.length,
    audioFrameCount: trimmedAudio.length,
  }
}

async function defaultFetchSegment(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, { signal })
  if (!response.ok)
    throw new Error(`分片下载失败（HTTP ${response.status}）`)
  return new Uint8Array(await response.arrayBuffer())
}

/** 从 HLS m3u8 源无损快切 `[start, end]` 区间并封装为标准 MP4。 */
export async function exportHlsClipToMp4(options: ExportHlsClipOptions): Promise<ExportHlsClipResult> {
  const { url, start, end, signal, onProgress, fetchSegment = defaultFetchSegment } = options
  signal?.throwIfAborted()

  const hlsIo = new HlsIO()
  try {
    await hlsIo.open({ url, timelineMode: 'segment' }, signal)
    signal?.throwIfAborted()

    const segments = selectHlsSegmentsForRange(hlsIo.segments, start, end)
    if (!segments.length)
      throw new Error('未能匹配到有效的 HLS 分片')

    const buffers: Uint8Array[] = []
    for (let i = 0; i < segments.length; i++) {
      signal?.throwIfAborted()
      const segment = segments[i]!
      onProgress?.({
        stage: 'downloading',
        progress: Math.round((i / segments.length) * 85),
        completedSegments: i,
        totalSegments: segments.length,
      })
      const bytes = await fetchSegment(segment.url, signal)
      buffers.push(bytes)
      onProgress?.({
        stage: 'downloading',
        progress: Math.round(((i + 1) / segments.length) * 85),
        completedSegments: i + 1,
        totalSegments: segments.length,
      })
    }

    signal?.throwIfAborted()
    onProgress?.({ stage: 'muxing', progress: 90, completedSegments: segments.length, totalSegments: segments.length })

    const streams = demuxTsBuffers(buffers)
    const result = remuxTsStreamsToMp4({
      streams,
      segmentOriginSeconds: segments[0]!.timestamp,
      start,
      end,
    })

    onProgress?.({ stage: 'muxing', progress: 100, completedSegments: segments.length, totalSegments: segments.length })
    return result
  }
  finally {
    hlsIo.destroy()
  }
}
