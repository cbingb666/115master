import type { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { image } from '@115master/utils'

export async function encodeVideoCover(result: { videoFrame: VideoFrame, frameTime: number }, time: number, signal: AbortSignal, size: number) {
  let bitmap: ImageBitmap | undefined
  try {
    signal.throwIfAborted()
    const resize = image.resize(
      result.videoFrame.displayWidth,
      result.videoFrame.displayHeight,
      size,
      size,
    )
    const canvas = new OffscreenCanvas(resize.width, resize.height)
    const ctx = canvas.getContext('2d')
    if (!ctx)
      throw new Error('无法绘制视频封面')

    bitmap = await createImageBitmap(result.videoFrame, {
      resizeQuality: 'pixelated',
      resizeWidth: resize.width,
      resizeHeight: resize.height,
    })
    signal.throwIfAborted()
    ctx.drawImage(bitmap, 0, 0, resize.width, resize.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
    signal.throwIfAborted()
    return { blob, width: resize.width, height: resize.height, frameTime: result.frameTime, seekTime: time }
  }
  finally {
    bitmap?.close()
    result.videoFrame.close()
  }
}

/**
 * 生成单个视频封面原始数据
 */
export async function generateVideoCoverRaw(clipper: M3U8ClipperNew, time: number, signal: AbortSignal) {
  const result = await clipper.seek(time, true, 1, undefined, signal)
  if (!result)
    throw new Error('未能提取视频封面')

  return encodeVideoCover(result, time, signal, 1280)
}
