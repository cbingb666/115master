import type { GifPalette, GifRgb } from 'gifenc'
import { GIFEncoder } from 'gifenc'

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

const RGB555_BUCKETS = 32_768
const HISTOGRAM_DOWNSAMPLE_THRESHOLD = 32_768
const CAUCHY_SCHWARZ_LUMA_NORM_SQ = 21

interface ColorBox {
  readonly start: number
  readonly end: number
  readonly total: number
  readonly axis: 0 | 1 | 2
  readonly priority: number
}

interface EncoderScratch {
  readonly counts: Uint32Array
  readonly sumR: Uint32Array
  readonly sumG: Uint32Array
  readonly sumB: Uint32Array
  readonly bins: Int32Array
  readonly tmpBins: Int32Array
  readonly bucketCounts: Int32Array
  readonly bucketOffsets: Int32Array
  readonly lut: Int16Array
  readonly pR: Int32Array
  readonly pG: Int32Array
  readonly pB: Int32Array
  readonly pL: Int32Array
  readonly indexed: Uint8Array
}

function createEncoderScratch(pixelCount: number): EncoderScratch {
  return {
    counts: new Uint32Array(RGB555_BUCKETS),
    sumR: new Uint32Array(RGB555_BUCKETS),
    sumG: new Uint32Array(RGB555_BUCKETS),
    sumB: new Uint32Array(RGB555_BUCKETS),
    bins: new Int32Array(RGB555_BUCKETS),
    tmpBins: new Int32Array(RGB555_BUCKETS),
    bucketCounts: new Int32Array(32),
    bucketOffsets: new Int32Array(32),
    lut: new Int16Array(RGB555_BUCKETS),
    pR: new Int32Array(256),
    pG: new Int32Array(256),
    pB: new Int32Array(256),
    pL: new Int32Array(256),
    indexed: new Uint8Array(pixelCount),
  }
}

function makeColorBox(bins: Int32Array, counts: Uint32Array, start: number, end: number): ColorBox {
  let rMin = 31
  let rMax = 0
  let gMin = 31
  let gMax = 0
  let bMin = 31
  let bMax = 0
  let total = 0

  for (let i = start; i < end; i++) {
    const key = bins[i]!
    const r = (key >> 10) & 31
    const g = (key >> 5) & 31
    const b = key & 31
    if (r < rMin)
      rMin = r
    if (r > rMax)
      rMax = r
    if (g < gMin)
      gMin = g
    if (g > gMax)
      gMax = g
    if (b < bMin)
      bMin = b
    if (b > bMax)
      bMax = b
    total += counts[key]!
  }

  const rSpan = rMax - rMin
  const gSpan = gMax - gMin
  const bSpan = bMax - bMin
  const axis: 0 | 1 | 2 = gSpan >= rSpan && gSpan >= bSpan ? 1 : rSpan >= bSpan ? 0 : 2
  const maxSpan = axis === 1 ? gSpan : axis === 0 ? rSpan : bSpan

  return {
    start,
    end,
    total,
    axis,
    priority: maxSpan * Math.sqrt(total),
  }
}

/**
 * 基于 RGB555 直方图与线性计数排序的 Median-Cut 调色板量化。
 * 相比 O(W²) 层次聚类，在高色彩渐变帧上将单帧量化从百毫秒级降至 1-2ms。
 */
function quantizeFrameRgb555(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number,
  scratch: EncoderScratch,
): GifRgb[] {
  const { counts, sumR, sumG, sumB, bins, tmpBins, bucketCounts, bucketOffsets } = scratch
  counts.fill(0)
  sumR.fill(0)
  sumG.fill(0)
  sumB.fill(0)

  const pixelCount = width * height
  if (pixelCount > HISTOGRAM_DOWNSAMPLE_THRESHOLD) {
    // 棋盘格 1/2 下采样，保证奇偶列均匀覆盖同时将直方图构建减半。
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width
      for (let x = y & 1; x < width; x += 2) {
        const p = (rowOffset + x) << 2
        const r = rgba[p]!
        const g = rgba[p + 1]!
        const b = rgba[p + 2]!
        const key = ((r & 0xF8) << 7) | ((g & 0xF8) << 2) | (b >> 3)
        counts[key] = counts[key]! + 1
        sumR[key] = sumR[key]! + r
        sumG[key] = sumG[key]! + g
        sumB[key] = sumB[key]! + b
      }
    }
  }
  else {
    for (let p = 0; p < rgba.length; p += 4) {
      const r = rgba[p]!
      const g = rgba[p + 1]!
      const b = rgba[p + 2]!
      const key = ((r & 0xF8) << 7) | ((g & 0xF8) << 2) | (b >> 3)
      counts[key] = counts[key]! + 1
      sumR[key] = sumR[key]! + r
      sumG[key] = sumG[key]! + g
      sumB[key] = sumB[key]! + b
    }
  }

  let binCount = 0
  for (let key = 0; key < RGB555_BUCKETS; key++) {
    if (counts[key]! > 0)
      bins[binCount++] = key
  }

  if (binCount === 0)
    return [[0, 0, 0]]

  if (binCount <= maxColors) {
    const palette: GifRgb[] = Array.from({ length: binCount })
    for (let i = 0; i < binCount; i++) {
      const key = bins[i]!
      const c = counts[key]!
      palette[i] = [
        Math.round(sumR[key]! / c),
        Math.round(sumG[key]! / c),
        Math.round(sumB[key]! / c),
      ]
    }
    return palette
  }

  const boxes: ColorBox[] = [makeColorBox(bins, counts, 0, binCount)]
  while (boxes.length < maxColors) {
    let bestIndex = -1
    let bestPriority = 0
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!
      if (box.end - box.start > 1 && box.priority > bestPriority) {
        bestPriority = box.priority
        bestIndex = i
      }
    }
    if (bestIndex < 0)
      break

    const box = boxes[bestIndex]!
    const shift = box.axis === 0 ? 10 : box.axis === 1 ? 5 : 0
    bucketCounts.fill(0)
    for (let i = box.start; i < box.end; i++) {
      const channel = (bins[i]! >> shift) & 31
      bucketCounts[channel] = bucketCounts[channel]! + 1
    }

    let acc = 0
    for (let v = 0; v < 32; v++) {
      bucketOffsets[v] = acc
      acc += bucketCounts[v]!
    }

    for (let i = box.start; i < box.end; i++) {
      const key = bins[i]!
      const channel = (key >> shift) & 31
      const pos = bucketOffsets[channel]!
      bucketOffsets[channel] = pos + 1
      tmpBins[pos] = key
    }

    const span = box.end - box.start
    for (let i = 0; i < span; i++)
      bins[box.start + i] = tmpBins[i]!

    const half = box.total * 0.5
    let running = 0
    let mid = box.start + 1
    for (let i = box.start; i < box.end - 1; i++) {
      running += counts[bins[i]!]!
      if (running >= half) {
        mid = i + 1
        break
      }
    }

    boxes[bestIndex] = makeColorBox(bins, counts, box.start, mid)
    boxes.push(makeColorBox(bins, counts, mid, box.end))
  }

  const palette: GifRgb[] = Array.from({ length: boxes.length })
  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b]!
    let rSum = 0
    let gSum = 0
    let bSum = 0
    let count = 0
    for (let i = box.start; i < box.end; i++) {
      const key = bins[i]!
      rSum += sumR[key]!
      gSum += sumG[key]!
      bSum += sumB[key]!
      count += counts[key]!
    }
    palette[b] = [
      Math.round(rSum / count),
      Math.round(gSum / count),
      Math.round(bSum / count),
    ]
  }
  return palette
}

/**
 * 使用亮度排序 + Cauchy-Schwarz 精确下界剪枝将 RGBA 像素映射到 RGB555 缓存表。
 */
function mapFrameToPalette(
  rgba: Uint8Array | Uint8ClampedArray,
  palette: GifRgb[],
  scratch: EncoderScratch,
): Uint8Array {
  palette.sort((a, b) => (a[0] * 2 + a[1] * 4 + a[2]) - (b[0] * 2 + b[1] * 4 + b[2]))

  const { lut, pR, pG, pB, pL, indexed } = scratch
  const paletteLength = palette.length
  for (let i = 0; i < paletteLength; i++) {
    const color = palette[i]!
    const r = color[0]
    const g = color[1]
    const b = color[2]
    pR[i] = r
    pG[i] = g
    pB[i] = b
    pL[i] = (r << 1) + (g << 2) + b
  }

  lut.fill(-1)
  const pixelCount = indexed.length
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r = rgba[p]!
    const g = rgba[p + 1]!
    const b = rgba[p + 2]!
    const key = ((r & 0xF8) << 7) | ((g & 0xF8) << 2) | (b >> 3)
    let index = lut[key]!
    if (index < 0) {
      const rCenter = (r & 0xF8) | 4
      const gCenter = (g & 0xF8) | 4
      const bCenter = (b & 0xF8) | 4
      const queryLuma = (rCenter << 1) + (gCenter << 2) + bCenter

      let lo = 0
      let hi = paletteLength - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (pL[mid]! < queryLuma)
          lo = mid + 1
        else
          hi = mid
      }

      let best = lo
      let dr = rCenter - pR[lo]!
      let dg = gCenter - pG[lo]!
      let db = bCenter - pB[lo]!
      let bestDist = dr * dr + dg * dg + db * db
      let bestBound = bestDist * CAUCHY_SCHWARZ_LUMA_NORM_SQ

      for (let j = lo - 1; j >= 0; j--) {
        const dL = queryLuma - pL[j]!
        if (dL * dL >= bestBound)
          break
        dr = rCenter - pR[j]!
        dg = gCenter - pG[j]!
        db = bCenter - pB[j]!
        const dist = dr * dr + dg * dg + db * db
        if (dist < bestDist) {
          bestDist = dist
          bestBound = dist * CAUCHY_SCHWARZ_LUMA_NORM_SQ
          best = j
        }
      }

      for (let j = lo + 1; j < paletteLength; j++) {
        const dL = pL[j]! - queryLuma
        if (dL * dL >= bestBound)
          break
        dr = rCenter - pR[j]!
        dg = gCenter - pG[j]!
        db = bCenter - pB[j]!
        const dist = dr * dr + dg * dg + db * db
        if (dist < bestDist) {
          bestDist = dist
          bestBound = dist * CAUCHY_SCHWARZ_LUMA_NORM_SQ
          best = j
        }
      }

      index = best
      lut[key] = index
    }
    indexed[i] = index
  }

  return indexed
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

  const effectiveMaxColors = Math.max(2, Math.min(256, Math.floor(maxColors)))
  const pixelCount = width * height
  const expectedBytes = pixelCount * 4
  const scratch = createEncoderScratch(pixelCount)
  const encoder = GIFEncoder()
  let lastProgress = -1

  for (let index = 0; index < frames.length; index++) {
    if (isCancelled?.())
      throw new DOMException('GIF 编码已取消', 'AbortError')

    const frame = frames[index]!
    if (frame.rgba.byteLength !== expectedBytes)
      throw new RangeError(`第 ${index + 1} 帧像素字节数不匹配`)

    const palette = quantizeFrameRgb555(frame.rgba, width, height, effectiveMaxColors, scratch)
    const indexed = mapFrameToPalette(frame.rgba, palette, scratch)
    const delay = Math.max(20, Math.round(frame.delayMs))

    encoder.writeFrame(indexed, width, height, {
      palette: palette as GifPalette,
      delay,
      repeat: index === 0 ? 0 : undefined,
    })

    const progress = Math.min(100, Math.round(((index + 1) / frames.length) * 100))
    if (progress !== lastProgress) {
      lastProgress = progress
      onProgress?.(progress)
    }
  }

  encoder.finish()
  return encoder.bytes()
}
