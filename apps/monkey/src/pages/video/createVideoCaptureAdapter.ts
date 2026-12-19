import type { CaptureAdapter } from '@115master/player-features'
import { isHlsSource } from '@115master/player-features'
import { decodeHlsFrameAt, extractHlsClipFrames } from '@/utils/clipper/abGifExporter'
import { exportHlsClipToMp4 } from '@/utils/clipper/hlsClipExporter'
import { extractMp4ClipFrames } from '@/utils/clipper/mp4FrameExtractor'
import { exportMp4RangeClip } from '@/utils/clipper/mp4RangeClipper'

export interface VideoCaptureAdapterOptions {
  readonly canAccelerateTranscode: () => boolean
  readonly accelerateTranscode: () => Promise<void> | void
}

/** 将播放器截取套件连接到应用侧的 HLS/MP4 无损快切与离屏帧解码器。 */
export function createVideoCaptureAdapter(options: VideoCaptureAdapterOptions): CaptureAdapter {
  return {
    async exportVideoClip({ mode, source, start, end, signal, onProgress }) {
      if (mode === 'hls') {
        const result = await exportHlsClipToMp4({
          url: source.url,
          start,
          end,
          signal,
          onProgress,
        })
        return {
          blob: result.blob,
          actualStart: result.actualStart,
          actualEnd: result.actualEnd,
        }
      }

      const result = await exportMp4RangeClip({
        url: source.url,
        start,
        end,
        signal,
        onProgress,
      })
      return {
        blob: result.blob,
        actualStart: result.actualStart,
        actualEnd: result.actualEnd,
      }
    },

    extractClipFrames({ source, start, end, fps, signal, onProgress }) {
      if (isHlsSource(source)) {
        return extractHlsClipFrames({
          url: source.url,
          start,
          end,
          fps,
          signal,
          onProgress,
        })
      }
      return extractMp4ClipFrames({
        url: source.url,
        start,
        end,
        fps,
        signal,
        onProgress,
      })
    },

    decodeFrameAt({ sources, time, signal }) {
      return decodeHlsFrameAt({ sources, time, signal })
    },

    canAccelerateTranscode: options.canAccelerateTranscode,
    accelerateTranscode: options.accelerateTranscode,
  }
}
