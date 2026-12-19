import type { CaptureDecodedFrame } from '@115master/player-features'
import type { ParsedTrackSample, RangeFetcher } from './mp4RangeClipper'
import {
  defaultFetchRange,
  fetchMoovBox,
  mergeByteIntervals,
  parseMoovTracks,
} from './mp4RangeClipper'

const DECODE_QUEUE_HIGH_WATER = 8
const READY_QUEUE_HIGH_WATER = 4
const FRAME_MATCH_TOLERANCE_SEC = 0.004
const END_REORDER_MARGIN_SAMPLES = 16
const VISUAL_SAMPLE_ENTRY_HEADER_BYTES = 78

export class Mp4FrameExtractUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Mp4FrameExtractUnsupportedError'
  }
}

export interface ExtractMp4FramesOptions {
  readonly url: string
  readonly start: number
  readonly end: number
  readonly fps: number
  readonly signal: AbortSignal
  readonly onProgress: (progress: number) => void
  readonly fetchRange?: RangeFetcher
}

interface RawBox {
  readonly type: string
  readonly start: number
  readonly headerSize: number
  readonly size: number
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  )
}

function readBoxes(bytes: Uint8Array, start: number, end: number): RawBox[] {
  const boxes: RawBox[] = []
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = start
  while (offset + 8 <= end) {
    const size32 = view.getUint32(offset, false)
    const type = readFourCC(bytes, offset + 4)
    let headerSize = 8
    let size = size32
    if (size32 === 1) {
      if (offset + 16 > end)
        break
      headerSize = 16
      size = view.getUint32(offset + 8, false) * 0x100000000 + view.getUint32(offset + 12, false)
    }
    else if (size32 === 0) {
      size = end - offset
    }
    if (size < headerSize || offset + size > end)
      break
    boxes.push({ type, start: offset, headerSize, size })
    offset += size
  }
  return boxes
}

function hex2(value: number): string {
  return value.toString(16).padStart(2, '0')
}

function dec2(value: number): string {
  return String(value).padStart(2, '0')
}

function reverseBits32(value: number): number {
  let x = value >>> 0
  let reversed = 0
  for (let i = 0; i < 32; i++) {
    reversed = ((reversed << 1) | (x & 1)) >>> 0
    x >>>= 1
  }
  return reversed
}

/** 校验 `tkhd` 显示矩阵是否为无旋转/无翻转的单位矩阵。 */
export function isIdentityDisplayMatrix(matrix: Uint8Array): boolean {
  if (matrix.byteLength < 20)
    return true
  const view = new DataView(matrix.buffer, matrix.byteOffset, matrix.byteLength)
  const a = view.getInt32(0, false)
  const b = view.getInt32(4, false)
  const c = view.getInt32(12, false)
  const d = view.getInt32(16, false)
  return a === 0x00010000 && b === 0 && c === 0 && d === 0x00010000
}

/** 从 MP4 `stsd` 原始字节解析 WebCodecs `VideoDecoderConfig`。 */
export function parseVideoDecoderConfigFromStsd(
  rawStsd: Uint8Array,
  width: number,
  height: number,
): VideoDecoderConfig | undefined {
  const [stsd] = readBoxes(rawStsd, 0, rawStsd.byteLength)
  if (!stsd || stsd.type !== 'stsd')
    return undefined

  const entriesStart = stsd.start + stsd.headerSize + 8
  const [entry] = readBoxes(rawStsd, entriesStart, stsd.start + stsd.size)
  if (!entry)
    return undefined

  const childrenStart = entry.start + entry.headerSize + VISUAL_SAMPLE_ENTRY_HEADER_BYTES
  if (childrenStart >= entry.start + entry.size)
    return undefined
  const children = readBoxes(rawStsd, childrenStart, entry.start + entry.size)
  const codedWidth = width > 0 ? width : undefined
  const codedHeight = height > 0 ? height : undefined

  if (entry.type === 'avc1' || entry.type === 'avc3') {
    const avcC = children.find(box => box.type === 'avcC')
    if (!avcC || avcC.size - avcC.headerSize < 4)
      return undefined
    const bodyStart = avcC.start + avcC.headerSize
    const profile = rawStsd[bodyStart + 1]!
    const compat = rawStsd[bodyStart + 2]!
    const level = rawStsd[bodyStart + 3]!
    return {
      codec: `${entry.type}.${hex2(profile)}${hex2(compat)}${hex2(level)}`,
      codedWidth,
      codedHeight,
      description: rawStsd.slice(bodyStart, avcC.start + avcC.size),
      optimizeForLatency: false,
    }
  }

  if (entry.type === 'hvc1' || entry.type === 'hev1') {
    const hvcC = children.find(box => box.type === 'hvcC')
    if (!hvcC || hvcC.size - hvcC.headerSize < 23)
      return undefined
    const bodyStart = hvcC.start + hvcC.headerSize
    const view = new DataView(rawStsd.buffer, rawStsd.byteOffset + bodyStart, hvcC.size - hvcC.headerSize)
    const profileByte = rawStsd[bodyStart + 1]!
    const profileSpaceIdx = (profileByte >> 6) & 3
    const profileSpace = ['', 'A', 'B', 'C'][profileSpaceIdx] ?? ''
    const tierFlag = ((profileByte >> 5) & 1) ? 'H' : 'L'
    const profileIdc = profileByte & 0x1F
    const compatFlags = reverseBits32(view.getUint32(2, false)).toString(16)
    const levelIdc = rawStsd[bodyStart + 12]!
    const constraintBytes = Array.from(rawStsd.subarray(bodyStart + 6, bodyStart + 12))
    while (constraintBytes.length > 1 && constraintBytes[constraintBytes.length - 1] === 0)
      constraintBytes.pop()
    const constraints = constraintBytes.map(byte => byte.toString(16)).join('.')
    return {
      codec: `${entry.type}.${profileSpace}${profileIdc}.${compatFlags}.${tierFlag}${levelIdc}.${constraints}`,
      codedWidth,
      codedHeight,
      description: rawStsd.slice(bodyStart, hvcC.start + hvcC.size),
      optimizeForLatency: false,
    }
  }

  if (entry.type === 'vp09') {
    const vpcC = children.find(box => box.type === 'vpcC')
    if (!vpcC || vpcC.size - vpcC.headerSize < 8)
      return undefined
    const bodyStart = vpcC.start + vpcC.headerSize
    const profile = rawStsd[bodyStart + 4]!
    const level = rawStsd[bodyStart + 5]!
    const bitDepth = (rawStsd[bodyStart + 6]! >> 4) & 0x0F
    return {
      codec: `vp09.${dec2(profile)}.${dec2(level)}.${dec2(bitDepth)}`,
      codedWidth,
      codedHeight,
      optimizeForLatency: false,
    }
  }

  if (entry.type === 'av01') {
    const av1C = children.find(box => box.type === 'av1C')
    if (!av1C || av1C.size - av1C.headerSize < 4)
      return undefined
    const bodyStart = av1C.start + av1C.headerSize
    const seqProfile = (rawStsd[bodyStart + 1]! >> 5) & 0x07
    const seqLevelIdx = rawStsd[bodyStart + 1]! & 0x1F
    const byte2 = rawStsd[bodyStart + 2]!
    const tier = (byte2 >> 7) & 1 ? 'H' : 'M'
    const highBitdepth = (byte2 >> 6) & 1
    const twelveBit = (byte2 >> 5) & 1
    const bitDepth = highBitdepth ? (twelveBit ? 12 : 10) : 8
    return {
      codec: `av01.${seqProfile}.${dec2(seqLevelIdx)}${tier}.${dec2(bitDepth)}`,
      codedWidth,
      codedHeight,
      description: rawStsd.slice(bodyStart, av1C.start + av1C.size),
      optimizeForLatency: false,
    }
  }

  return undefined
}

function selectDecodeSamples(
  samples: readonly ParsedTrackSample[],
  timescale: number,
  mediaTimeOffset: number,
  start: number,
  end: number,
): readonly ParsedTrackSample[] {
  const sampleTime = (sample: ParsedTrackSample) => (sample.pts - mediaTimeOffset) / timescale

  let startIdx = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!
    if (sample.keyframe && sampleTime(sample) <= start + 0.001)
      startIdx = i
  }
  if (!samples[startIdx]!.keyframe) {
    const firstKey = samples.findIndex(sample => sample.keyframe)
    if (firstKey >= 0)
      startIdx = firstKey
  }

  let endIdx = startIdx
  let trailingAboveEnd = 0
  for (let i = startIdx; i < samples.length; i++) {
    const sample = samples[i]!
    const time = sampleTime(sample)
    endIdx = i
    if (time > end + 0.05) {
      trailingAboveEnd++
      if (sample.keyframe || trailingAboveEnd >= END_REORDER_MARGIN_SAMPLES)
        break
    }
    else {
      trailingAboveEnd = 0
    }
  }

  return samples.slice(startIdx, endIdx + 1)
}

/**
 * 通过 MP4 Range 读取与 WebCodecs `VideoDecoder` 单次顺序解码提取 `[start, end]` 帧序列，
 * 避免 `<video>` 逐帧随机 seek 造成的重复 GOP 回溯解码。
 */
export function extractMp4ClipFrames(options: ExtractMp4FramesOptions): AsyncIterable<CaptureDecodedFrame> {
  const { url, start, end, fps, signal, onProgress, fetchRange = defaultFetchRange } = options

  return {
    async* [Symbol.asyncIterator]() {
      signal.throwIfAborted()

      if (typeof VideoDecoder !== 'function' || typeof EncodedVideoChunk !== 'function')
        throw new Mp4FrameExtractUnsupportedError('当前浏览器不支持 WebCodecs VideoDecoder')

      let moovBytes: Uint8Array
      try {
        moovBytes = await fetchMoovBox(url, fetchRange, signal)
      }
      catch (error) {
        if (signal.aborted)
          throw error
        throw new Mp4FrameExtractUnsupportedError(error instanceof Error ? error.message : '无法读取 MP4 索引')
      }
      signal.throwIfAborted()

      const tracks = parseMoovTracks(moovBytes)
      const videoTrack = tracks.find(track => track.mediaType === 'video' && track.samples.length > 0)
      if (!videoTrack)
        throw new Mp4FrameExtractUnsupportedError('MP4 缺少有效的视频轨样本索引')

      if (!isIdentityDisplayMatrix(videoTrack.matrix))
        throw new Mp4FrameExtractUnsupportedError('带旋转矩阵的 MP4 回退至浏览器解码')

      const decoderConfig = parseVideoDecoderConfigFromStsd(
        videoTrack.rawStsd,
        videoTrack.width,
        videoTrack.height,
      )
      if (!decoderConfig)
        throw new Mp4FrameExtractUnsupportedError('无法解析 MP4 视频编码配置')

      const support = await VideoDecoder.isConfigSupported(decoderConfig)
      signal.throwIfAborted()
      if (!support.supported)
        throw new Mp4FrameExtractUnsupportedError(`WebCodecs 不支持当前编码：${decoderConfig.codec}`)

      const duration = Math.max(0.1, end - start)
      const totalFrames = Math.max(2, Math.round(duration * fps))
      const step = duration / totalFrames
      const targetTimes = Array.from({ length: totalFrames }, (_, index) => Math.min(end, start + index * step))

      const selectedSamples = selectDecodeSamples(
        videoTrack.samples,
        videoTrack.timescale,
        videoTrack.mediaTimeOffset,
        start,
        end,
      )
      if (!selectedSamples.length)
        throw new Mp4FrameExtractUnsupportedError('区间内未匹配到视频样本')

      const mergedRanges = mergeByteIntervals(
        selectedSamples.map(sample => ({ start: sample.offset, end: sample.offset + sample.size })),
      )
      const totalBytes = mergedRanges.reduce((sum, range) => sum + (range.end - range.start), 0)
      let loadedBytes = 0
      onProgress(5)

      const fetchedBlocks: Array<{ start: number, data: Uint8Array }> = []
      for (const range of mergedRanges) {
        signal.throwIfAborted()
        const response = await fetchRange(url, range.start, range.end - 1, signal)
        fetchedBlocks.push({ start: range.start, data: response.data })
        loadedBytes += range.end - range.start
        const ratio = totalBytes > 0 ? loadedBytes / totalBytes : 1
        onProgress(Math.min(20, 5 + Math.round(ratio * 15)))
      }
      signal.throwIfAborted()

      const readSampleBytes = (offset: number, size: number): Uint8Array => {
        const block = fetchedBlocks.find(item => offset >= item.start && offset + size <= item.start + item.data.byteLength)
        if (!block)
          throw new Error('MP4 样本字节范围缺失')
        const rel = offset - block.start
        return block.data.subarray(rel, rel + size)
      }

      const readyFrames: Array<{ videoFrame: VideoFrame, time: number }> = []
      let lastDecodedFrame: VideoFrame | undefined
      let nextTargetIdx = 0
      let decoderError: unknown
      let finished = false
      let flushing = false
      let sampleCursor = 0
      let wakeResolve: (() => void) | undefined

      const wake = () => {
        const resolve = wakeResolve
        wakeResolve = undefined
        resolve?.()
      }

      const waitForActivity = () => new Promise<void>((resolve) => {
        wakeResolve = resolve
      })

      const onAbort = () => wake()
      signal.addEventListener('abort', onAbort, { once: true })

      const decoder = new VideoDecoder({
        output(frame) {
          if (signal.aborted || nextTargetIdx >= totalFrames) {
            frame.close()
            wake()
            return
          }

          const frameTime = frame.timestamp / 1_000_000
          let matched = 0
          while (nextTargetIdx < totalFrames && frameTime >= targetTimes[nextTargetIdx]! - FRAME_MATCH_TOLERANCE_SEC) {
            readyFrames.push({
              videoFrame: frame.clone(),
              time: frameTime,
            })
            nextTargetIdx++
            matched++
          }

          if (nextTargetIdx < totalFrames) {
            lastDecodedFrame?.close()
            lastDecodedFrame = frame
          }
          else {
            lastDecodedFrame?.close()
            lastDecodedFrame = undefined
            frame.close()
            finished = true
          }

          if (matched > 0 || finished)
            wake()
        },
        error(error) {
          decoderError = error
          finished = true
          wake()
        },
      })
      decoder.ondequeue = () => wake()

      try {
        decoder.configure(decoderConfig)
        let yieldedCount = 0

        while (true) {
          signal.throwIfAborted()

          if (readyFrames.length > 0) {
            const item = readyFrames.shift()!
            yieldedCount++
            onProgress(Math.min(100, 20 + Math.round((yieldedCount / totalFrames) * 80)))
            yield {
              image: item.videoFrame,
              width: item.videoFrame.displayWidth || item.videoFrame.codedWidth,
              height: item.videoFrame.displayHeight || item.videoFrame.codedHeight,
              time: item.time,
              release: () => item.videoFrame.close(),
            }
            continue
          }

          if (decoderError)
            throw decoderError

          if (finished)
            break

          while (
            sampleCursor < selectedSamples.length
            && decoder.decodeQueueSize < DECODE_QUEUE_HIGH_WATER
            && readyFrames.length < READY_QUEUE_HIGH_WATER
          ) {
            if (finished || signal.aborted)
              break
            const sample = selectedSamples[sampleCursor++]!
            const presentationSec = (sample.pts - videoTrack.mediaTimeOffset) / videoTrack.timescale
            const durationUs = Math.max(1, Math.round((sample.duration / videoTrack.timescale) * 1_000_000))
            decoder.decode(new EncodedVideoChunk({
              type: sample.keyframe ? 'key' : 'delta',
              timestamp: Math.round(presentationSec * 1_000_000),
              duration: durationUs,
              data: readSampleBytes(sample.offset, sample.size),
            }))
          }

          if (readyFrames.length > 0)
            continue

          if (sampleCursor >= selectedSamples.length && !flushing && !finished) {
            flushing = true
            void decoder.flush()
              .then(() => {
                if (!signal.aborted && nextTargetIdx < totalFrames && lastDecodedFrame) {
                  const tailTime = lastDecodedFrame.timestamp / 1_000_000
                  while (nextTargetIdx < totalFrames) {
                    readyFrames.push({
                      videoFrame: lastDecodedFrame.clone(),
                      time: tailTime,
                    })
                    nextTargetIdx++
                  }
                }
                finished = true
                wake()
              })
              .catch((error) => {
                if (!signal.aborted && decoder.state !== 'closed')
                  decoderError = error
                finished = true
                wake()
              })
          }

          if (readyFrames.length === 0 && !finished && !decoderError)
            await waitForActivity()
        }
      }
      finally {
        signal.removeEventListener('abort', onAbort)
        lastDecodedFrame?.close()
        lastDecodedFrame = undefined
        for (const item of readyFrames)
          item.videoFrame.close()
        readyFrames.length = 0
        if (decoder.state !== 'closed')
          decoder.close()
      }
    },
  }
}
