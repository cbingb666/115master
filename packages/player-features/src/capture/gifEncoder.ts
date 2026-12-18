import { applyPalette, GIFEncoder, quantize } from 'gifenc'

export interface GifFrameInput {
  readonly rgba: Uint8Array | Uint8ClampedArray
  readonly delayMs: number
}

export interface EncodeGifOptions {
  readonly width: number
  readonly height: number
  readonly frames: readonly GifFrameInput[]
  readonly maxColors?: number
  readonly onProgress?: (progress: number) => void
  readonly isCancelled?: () => boolean
}

function toTightRgba(rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  if (rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength)
    return rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer)
  return new Uint8Array(rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength))
}

/** 将 RGBA 帧序列编码为标准循环 GIF89a 字节流。 */
export function encodeGifFrames({
  width,
  height,
  frames,
  maxColors = 256,
  onProgress,
  isCancelled,
}: EncodeGifOptions): Uint8Array {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0)
    throw new RangeError('GIF 尺寸必须为正整数')
  if (!frames.length)
    throw new RangeError('GIF 编码至少需要 1 帧画面')

  const expectedBytes = width * height * 4
  const encoder = GIFEncoder()

  for (let index = 0; index < frames.length; index++) {
    if (isCancelled?.())
      throw new DOMException('GIF 编码已取消', 'AbortError')

    const frame = frames[index]!
    if (frame.rgba.byteLength !== expectedBytes)
      throw new RangeError(`第 ${index + 1} 帧像素字节数不匹配`)

    const tight = toTightRgba(frame.rgba)
    const palette = quantize(tight, maxColors, { format: 'rgb565' })
    const indexed = applyPalette(tight, palette, 'rgb565')
    const delay = Math.max(20, Math.round(frame.delayMs))

    encoder.writeFrame(indexed, width, height, {
      palette,
      delay,
      repeat: index === 0 ? 0 : undefined,
    })

    onProgress?.(Math.min(100, Math.round(((index + 1) / frames.length) * 100)))
  }

  encoder.finish()
  return encoder.bytes()
}
