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
