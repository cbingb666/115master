import type { CaptureDecodedFrame } from '@115master/player-features'
import type { VideoSource } from '@115master/player-session'
import type { Segment } from './io/HlsIO'
import { isHlsSource } from '@115master/player-features'
import { M3U8ClipperNew } from './m3u8Clipper'

export interface ExtractHlsFramesOptions {
  readonly url: string
  readonly start: number
  readonly end: number
  readonly fps: number
  readonly signal: AbortSignal
  readonly onProgress: (progress: number) => void
}

/** 复用 `M3U8ClipperNew` (WebCodecs) 按目标帧率离线提取 A-B 区间帧，不打断主播放器。 */
export function extractHlsClipFrames(options: ExtractHlsFramesOptions): AsyncIterable<CaptureDecodedFrame> {
  const { url, start, end, fps, signal, onProgress } = options

  return {
    async* [Symbol.asyncIterator]() {
      signal.throwIfAborted()
      const clipper = new M3U8ClipperNew({ url, timelineMode: 'presentation' })
      try {
        await clipper.open(signal)
        signal.throwIfAborted()

        const duration = Math.max(0.1, end - start)
        const totalFrames = Math.max(2, Math.round(duration * fps))
        const step = duration / totalFrames
        const times = Array.from(
          { length: totalFrames },
          (_, index) => Math.min(clipper.hlsIo.duration, Math.max(0, start + index * step)),
        )

        const segmentGroups = new Map<Segment, number[]>()
        for (const time of times) {
          const segment = clipper.hlsIo.readSegment(time)
          const list = segmentGroups.get(segment)
          if (list)
            list.push(time)
          else
            segmentGroups.set(segment, [time])
        }

        let completed = 0
        for (const groupTimes of segmentGroups.values()) {
          signal.throwIfAborted()
          const batch = clipper.seekBatch({
            requests: groupTimes.map(time => ({ time, signal })),
            firstFramePriority: false,
            samplingInterval: step,
          })
          try {
            for (const ticket of batch.frames) {
              signal.throwIfAborted()
              const frame = await ticket.result
              completed++
              onProgress(Math.min(100, Math.round((completed / totalFrames) * 100)))
              if (!frame)
                continue
              yield {
                image: frame.videoFrame,
                width: frame.videoFrame.displayWidth || frame.videoFrame.codedWidth,
                height: frame.videoFrame.displayHeight || frame.videoFrame.codedHeight,
                time: frame.frameTime,
                release: () => frame.videoFrame.close(),
              }
            }
          }
          finally {
            await batch.finished
          }
        }
      }
      finally {
        clipper.destroy()
      }
    },
  }
}

/** 使用 HLS 源离屏解码单帧（用于 AvPlayer GPU 暂停态或受限场景兜底）。 */
export async function decodeHlsFrameAt(params: {
  readonly sources: readonly VideoSource[]
  readonly time: number
  readonly signal: AbortSignal
}): Promise<CaptureDecodedFrame | undefined> {
  const hlsSources = params.sources
    .filter(isHlsSource)
    .slice()
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0))

  const target = hlsSources[0]
  if (!target)
    return undefined

  const clipper = new M3U8ClipperNew({ url: target.url, timelineMode: 'presentation' })
  try {
    await clipper.open(params.signal)
    const clampedTime = Math.max(0, Math.min(params.time, clipper.hlsIo.duration))
    const frame = await clipper.seek(clampedTime, false, 0.1, undefined, params.signal)
    if (!frame)
      return undefined
    return {
      image: frame.videoFrame,
      width: frame.videoFrame.displayWidth || frame.videoFrame.codedWidth,
      height: frame.videoFrame.displayHeight || frame.videoFrame.codedHeight,
      time: frame.frameTime,
      release: () => frame.videoFrame.close(),
    }
  }
  finally {
    clipper.destroy()
  }
}
