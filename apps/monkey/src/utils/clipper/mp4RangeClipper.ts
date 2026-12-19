import type { Mp4MuxSample, Mp4RawStsdTrackConfig } from './mp4Muxer'
import { muxMp4 } from './mp4Muxer'

const INITIAL_PROBE_BYTES = 65_536
const MAX_RANGE_MERGE_GAP = 65_536
const MAX_TOP_LEVEL_STEPS = 64

export interface RangeFetchResult {
  readonly data: Uint8Array
  readonly totalSize?: number
}

export type RangeFetcher = (
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal,
) => Promise<RangeFetchResult>

export interface ExportMp4RangeOptions {
  readonly url: string
  readonly start: number
  readonly end: number
  readonly signal?: AbortSignal
  readonly onProgress?: (info: { stage: 'downloading' | 'muxing', progress: number }) => void
  readonly fetchRange?: RangeFetcher
}

export interface ExportMp4RangeResult {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly blob: Blob
  readonly actualStart: number
  readonly actualEnd: number
}

interface RawBoxSlice {
  readonly type: string
  readonly start: number
  readonly headerSize: number
  readonly size: number
}

export interface ParsedTrackSample {
  readonly offset: number
  readonly size: number
  readonly dts: number
  readonly pts: number
  readonly duration: number
  readonly keyframe: boolean
}

export interface ParsedMp4Track {
  readonly mediaType: 'video' | 'audio'
  readonly timescale: number
  readonly width: number
  readonly height: number
  readonly volume: number
  readonly matrix: Uint8Array
  readonly rawStsd: Uint8Array
  readonly mediaTimeOffset: number
  readonly samples: readonly ParsedTrackSample[]
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  )
}

function readUint64(view: DataView, offset: number): number {
  return view.getUint32(offset, false) * 0x100000000 + view.getUint32(offset + 4, false)
}

function readChildBoxes(bytes: Uint8Array, start = 0, end = bytes.byteLength): RawBoxSlice[] {
  const boxes: RawBoxSlice[] = []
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
      size = readUint64(view, offset + 8)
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

function findChildBox(bytes: Uint8Array, parent: RawBoxSlice, type: string): RawBoxSlice | undefined {
  return readChildBoxes(bytes, parent.start + parent.headerSize, parent.start + parent.size)
    .find(box => box.type === type)
}

function parseSampleSizes(view: DataView, stsz: RawBoxSlice): Uint32Array | undefined {
  const body = stsz.start + stsz.headerSize
  const defaultSize = view.getUint32(body + 4, false)
  const count = view.getUint32(body + 8, false)
  if (!count)
    return undefined

  const sizes = new Uint32Array(count)
  if (defaultSize > 0) {
    sizes.fill(defaultSize)
  }
  else {
    for (let i = 0; i < count; i++)
      sizes[i] = view.getUint32(body + 12 + i * 4, false)
  }
  return sizes
}

function parseChunkOffsets(view: DataView, stco?: RawBoxSlice, co64?: RawBoxSlice): number[] {
  const offsets: number[] = []
  if (stco) {
    const body = stco.start + stco.headerSize
    const count = view.getUint32(body + 4, false)
    for (let i = 0; i < count; i++)
      offsets.push(view.getUint32(body + 8 + i * 4, false))
    return offsets
  }
  if (co64) {
    const body = co64.start + co64.headerSize
    const count = view.getUint32(body + 4, false)
    for (let i = 0; i < count; i++)
      offsets.push(readUint64(view, body + 8 + i * 8))
  }
  return offsets
}

function expandSampleOffsets(
  view: DataView,
  stsc: RawBoxSlice,
  chunkOffsets: readonly number[],
  sizes: Uint32Array,
): Float64Array {
  const body = stsc.start + stsc.headerSize
  const entryCount = view.getUint32(body + 4, false)
  const entries: Array<{ firstChunk: number, samplesPerChunk: number }> = []
  for (let i = 0; i < entryCount; i++) {
    entries.push({
      firstChunk: view.getUint32(body + 8 + i * 12, false),
      samplesPerChunk: view.getUint32(body + 12 + i * 12, false),
    })
  }

  const sampleCount = sizes.length
  const offsets = new Float64Array(sampleCount)
  let sampleIdx = 0
  for (let entryIdx = 0; entryIdx < entries.length && sampleIdx < sampleCount; entryIdx++) {
    const entry = entries[entryIdx]!
    const nextFirstChunk = entries[entryIdx + 1]?.firstChunk ?? (chunkOffsets.length + 1)
    for (let chunk = entry.firstChunk; chunk < nextFirstChunk && sampleIdx < sampleCount; chunk++) {
      let chunkPos = chunkOffsets[chunk - 1]
      if (chunkPos === undefined)
        break
      for (let s = 0; s < entry.samplesPerChunk && sampleIdx < sampleCount; s++) {
        offsets[sampleIdx] = chunkPos
        chunkPos += sizes[sampleIdx]!
        sampleIdx++
      }
    }
  }
  return offsets
}

function parseSampleTiming(
  view: DataView,
  stts: RawBoxSlice,
  sampleCount: number,
): { dtsArray: Float64Array, durations: Uint32Array } {
  const body = stts.start + stts.headerSize
  const entryCount = view.getUint32(body + 4, false)
  const durations = new Uint32Array(sampleCount)
  const dtsArray = new Float64Array(sampleCount)
  let dtsCursor = 0
  let tIdx = 0
  for (let i = 0; i < entryCount && tIdx < sampleCount; i++) {
    const count = view.getUint32(body + 8 + i * 8, false)
    const delta = Math.max(1, view.getUint32(body + 12 + i * 8, false))
    for (let c = 0; c < count && tIdx < sampleCount; c++) {
      dtsArray[tIdx] = dtsCursor
      durations[tIdx] = delta
      dtsCursor += delta
      tIdx++
    }
  }
  return { dtsArray, durations }
}

function parseCompositionOffsets(
  bytes: Uint8Array,
  view: DataView,
  ctts: RawBoxSlice | undefined,
  sampleCount: number,
): Int32Array {
  const ctsArray = new Int32Array(sampleCount)
  if (!ctts)
    return ctsArray

  const body = ctts.start + ctts.headerSize
  const version = bytes[body]!
  const entryCount = view.getUint32(body + 4, false)
  let cIdx = 0
  for (let i = 0; i < entryCount && cIdx < sampleCount; i++) {
    const count = view.getUint32(body + 8 + i * 8, false)
    const offset = version === 1
      ? view.getInt32(body + 12 + i * 8, false)
      : view.getUint32(body + 12 + i * 8, false)
    for (let c = 0; c < count && cIdx < sampleCount; c++) {
      ctsArray[cIdx] = offset
      cIdx++
    }
  }
  return ctsArray
}

function parseSyncSampleSet(view: DataView, stss: RawBoxSlice | undefined): Set<number> | undefined {
  if (!stss)
    return undefined
  const syncSet = new Set<number>()
  const body = stss.start + stss.headerSize
  const count = view.getUint32(body + 4, false)
  for (let i = 0; i < count; i++)
    syncSet.add(view.getUint32(body + 8 + i * 4, false) - 1)
  return syncSet
}

function parseEditListMediaTimeOffset(bytes: Uint8Array, view: DataView, trak: RawBoxSlice): number {
  const edts = findChildBox(bytes, trak, 'edts')
  if (!edts)
    return 0
  const elst = findChildBox(bytes, edts, 'elst')
  if (!elst)
    return 0
  const body = elst.start + elst.headerSize
  if (body + 8 > elst.start + elst.size)
    return 0
  const version = bytes[body]!
  const entryCount = view.getUint32(body + 4, false)
  if (entryCount < 1)
    return 0
  const entrySize = version === 1 ? 20 : 12
  if (body + 8 + entrySize > elst.start + elst.size)
    return 0
  const mediaTime = version === 1
    ? view.getInt32(body + 8 + 8, false) * 0x100000000 + view.getUint32(body + 8 + 12, false)
    : view.getInt32(body + 8 + 4, false)
  return mediaTime > 0 ? mediaTime : 0
}

function parseTrackFromMoov(bytes: Uint8Array, trak: RawBoxSlice): ParsedMp4Track | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tkhd = findChildBox(bytes, trak, 'tkhd')
  const mdia = findChildBox(bytes, trak, 'mdia')
  if (!tkhd || !mdia)
    return undefined

  const hdlr = findChildBox(bytes, mdia, 'hdlr')
  const mdhd = findChildBox(bytes, mdia, 'mdhd')
  const minf = findChildBox(bytes, mdia, 'minf')
  if (!hdlr || !mdhd || !minf)
    return undefined

  const handlerType = readFourCC(bytes, hdlr.start + hdlr.headerSize + 8)
  if (handlerType !== 'vide' && handlerType !== 'soun')
    return undefined
  const mediaType = handlerType === 'vide' ? 'video' : 'audio'

  const stbl = findChildBox(bytes, minf, 'stbl')
  if (!stbl)
    return undefined

  const stsd = findChildBox(bytes, stbl, 'stsd')
  const stts = findChildBox(bytes, stbl, 'stts')
  const stsc = findChildBox(bytes, stbl, 'stsc')
  const stsz = findChildBox(bytes, stbl, 'stsz')
  const stco = findChildBox(bytes, stbl, 'stco')
  const co64 = findChildBox(bytes, stbl, 'co64')
  if (!stsd || !stts || !stsc || !stsz || (!stco && !co64))
    return undefined

  const mdhdBody = mdhd.start + mdhd.headerSize
  const timescale = view.getUint32(mdhdBody + (bytes[mdhdBody]! === 1 ? 20 : 12), false)
  if (!timescale)
    return undefined

  const sizes = parseSampleSizes(view, stsz)
  if (!sizes)
    return undefined

  const tkhdBody = tkhd.start + tkhd.headerSize
  const tkhdBase = tkhdBody + (bytes[tkhdBody]! === 1 ? 32 : 20)
  const volume = view.getUint16(tkhdBase + 16, false)
  const matrix = bytes.slice(tkhdBase + 20, tkhdBase + 56)
  const width = Math.round(view.getUint32(tkhdBase + 56, false) / 65536)
  const height = Math.round(view.getUint32(tkhdBase + 60, false) / 65536)

  const chunkOffsets = parseChunkOffsets(view, stco, co64)
  const offsets = expandSampleOffsets(view, stsc, chunkOffsets, sizes)
  const { dtsArray, durations } = parseSampleTiming(view, stts, sizes.length)
  const ctsArray = parseCompositionOffsets(bytes, view, findChildBox(bytes, stbl, 'ctts'), sizes.length)
  const syncSet = parseSyncSampleSet(view, findChildBox(bytes, stbl, 'stss'))

  const samples: ParsedTrackSample[] = Array.from({ length: sizes.length }, (_, i) => {
    const dts = dtsArray[i]!
    return {
      offset: offsets[i]!,
      size: sizes[i]!,
      dts,
      pts: dts + ctsArray[i]!,
      duration: durations[i] || 1,
      keyframe: syncSet ? syncSet.has(i) : true,
    }
  })

  const mediaTimeOffset = parseEditListMediaTimeOffset(bytes, view, trak)

  return {
    mediaType,
    timescale,
    width,
    height,
    volume,
    matrix,
    rawStsd: bytes.slice(stsd.start, stsd.start + stsd.size),
    mediaTimeOffset,
    samples,
  }
}

export function parseMoovTracks(moovBytes: Uint8Array): ParsedMp4Track[] {
  const root = readChildBoxes(moovBytes, 0, moovBytes.byteLength).find(box => box.type === 'moov')
  if (!root)
    throw new Error('MP4 缺少有效的 moov 元数据')

  const traks = readChildBoxes(moovBytes, root.start + root.headerSize, root.start + root.size)
    .filter(box => box.type === 'trak')

  const tracks: ParsedMp4Track[] = []
  for (const trak of traks) {
    const parsed = parseTrackFromMoov(moovBytes, trak)
    if (parsed)
      tracks.push(parsed)
  }
  return tracks
}

function parseContentRangeTotal(header: string | null): number | undefined {
  if (!header)
    return undefined
  const match = /\/(\d+)$/.exec(header.trim())
  return match ? Number(match[1]) : undefined
}

let gmRangeClient: { request: (url: string, options: Record<string, unknown>) => Promise<Response> } | undefined

async function getGmRangeClient() {
  if (!gmRangeClient) {
    const { GMRequest } = await import('@/utils/request/gmRequest')
    gmRangeClient = new GMRequest({ timeout: 30_000 })
  }
  return gmRangeClient
}

export async function defaultFetchRange(
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<RangeFetchResult> {
  const rangeHeader = `bytes=${start}-${end}`
  try {
    const response = await fetch(url, {
      signal,
      credentials: 'include',
      headers: { Range: rangeHeader },
    })
    if (response.ok || response.status === 206) {
      const data = new Uint8Array(await response.arrayBuffer())
      const totalSize = parseContentRangeTotal(response.headers.get('content-range'))
        ?? (response.status === 200 ? data.byteLength : undefined)
      /** 服务器忽略 Range 返回全量数据时截出请求范围。 */
      const sliced = response.status === 200 && start > 0
        ? data.subarray(start, Math.min(data.byteLength, end + 1))
        : response.status === 200 && data.byteLength > end - start + 1
          ? data.subarray(0, end - start + 1)
          : data
      return { data: sliced, totalSize }
    }
  }
  catch (error) {
    if (signal?.aborted)
      throw error
  }

  /** 跨域 CDN 无 CORS 头时回退油猴 GM_xmlhttpRequest 读取 Range。 */
  const client = await getGmRangeClient()
  const response = await client.request(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Range: rangeHeader },
    responseType: 'arraybuffer',
    signal,
  })
  if (!response.ok && response.status !== 206)
    throw new Error(`读取 MP4 区间失败（HTTP ${response.status}）`)
  const data = new Uint8Array(await response.arrayBuffer())
  const totalSize = parseContentRangeTotal(response.headers.get('content-range'))
    ?? (response.status === 200 ? data.byteLength : undefined)
  return { data, totalSize }
}

export async function fetchMoovBox(url: string, fetchRange: RangeFetcher, signal?: AbortSignal): Promise<Uint8Array> {
  const probe = await fetchRange(url, 0, INITIAL_PROBE_BYTES - 1, signal)
  let offset = 0
  let cacheStart = 0
  let cache = probe.data
  let totalSize = probe.totalSize

  for (let step = 0; step < MAX_TOP_LEVEL_STEPS; step++) {
    signal?.throwIfAborted()
    if (totalSize !== undefined && offset >= totalSize)
      break

    if (offset < cacheStart || offset + 16 > cacheStart + cache.byteLength) {
      const nextEnd = totalSize !== undefined ? Math.min(totalSize - 1, offset + INITIAL_PROBE_BYTES - 1) : offset + INITIAL_PROBE_BYTES - 1
      const fetched = await fetchRange(url, offset, nextEnd, signal)
      cacheStart = offset
      cache = fetched.data
      totalSize ??= fetched.totalSize
    }

    const rel = offset - cacheStart
    if (rel + 8 > cache.byteLength)
      break

    const view = new DataView(cache.buffer, cache.byteOffset + rel, cache.byteLength - rel)
    const size32 = view.getUint32(0, false)
    const type = readFourCC(cache, rel + 4)
    let boxSize = size32
    if (size32 === 1) {
      if (rel + 16 > cache.byteLength)
        break
      boxSize = readUint64(view, 8)
    }
    else if (size32 === 0 && totalSize !== undefined) {
      boxSize = totalSize - offset
    }
    if (boxSize < 8)
      break

    if (type === 'moov') {
      if (rel + boxSize <= cache.byteLength)
        return cache.slice(rel, rel + boxSize)
      const full = await fetchRange(url, offset, offset + boxSize - 1, signal)
      return full.data.slice(0, boxSize)
    }

    offset += boxSize
  }

  throw new Error('未在 MP4 文件中找到 moov 索引，暂不支持直切')
}

export function mergeByteIntervals(intervals: Array<{ start: number, end: number }>): Array<{ start: number, end: number }> {
  if (!intervals.length)
    return []
  intervals.sort((a, b) => a.start - b.start)
  const merged: Array<{ start: number, end: number }> = [intervals[0]!]
  for (let i = 1; i < intervals.length; i++) {
    const next = intervals[i]!
    const prev = merged[merged.length - 1]!
    if (next.start <= prev.end + MAX_RANGE_MERGE_GAP)
      prev.end = Math.max(prev.end, next.end)
    else
      merged.push({ ...next })
  }
  return merged
}

/** 从原画 MP4/MOV 通过 Range 请求无损快切 `[start, end]` 区间并重建标准 MP4。 */
export async function exportMp4RangeClip(options: ExportMp4RangeOptions): Promise<ExportMp4RangeResult> {
  const { url, start, end, signal, onProgress, fetchRange = defaultFetchRange } = options
  signal?.throwIfAborted()

  onProgress?.({ stage: 'downloading', progress: 5 })
  const moovBytes = await fetchMoovBox(url, fetchRange, signal)
  signal?.throwIfAborted()

  const tracks = parseMoovTracks(moovBytes)
  const videoTrack = tracks.find(track => track.mediaType === 'video')
  if (!videoTrack || !videoTrack.samples.length)
    throw new Error('MP4 缺少有效的视频轨样本索引')

  /** 对齐到不晚于 start 的最近关键帧。 */
  let startIdx = 0
  for (let i = 0; i < videoTrack.samples.length; i++) {
    const sample = videoTrack.samples[i]!
    if (sample.keyframe && sample.pts / videoTrack.timescale <= start + 0.05)
      startIdx = i
  }
  if (!videoTrack.samples[startIdx]!.keyframe) {
    const firstKey = videoTrack.samples.findIndex(sample => sample.keyframe)
    if (firstKey >= 0)
      startIdx = firstKey
  }

  let endIdx = startIdx
  for (let i = startIdx; i < videoTrack.samples.length; i++) {
    const time = videoTrack.samples[i]!.pts / videoTrack.timescale
    if (time <= end + 0.05)
      endIdx = i
  }

  const selectedVideo = videoTrack.samples.slice(startIdx, Math.max(startIdx + 1, endIdx + 1))
  const actualStart = Math.max(0, selectedVideo[0]!.pts / videoTrack.timescale)
  const lastVideo = selectedVideo[selectedVideo.length - 1]!
  const actualEnd = Math.max(actualStart + 0.1, (lastVideo.pts + lastVideo.duration) / videoTrack.timescale)

  const selectedTracks: Array<{ track: ParsedMp4Track, samples: readonly ParsedTrackSample[] }> = [
    { track: videoTrack, samples: selectedVideo },
  ]

  for (const audioTrack of tracks.filter(track => track.mediaType === 'audio')) {
    const audioSamples = audioTrack.samples.filter((sample) => {
      const sampleStart = sample.pts / audioTrack.timescale
      const sampleEnd = (sample.pts + sample.duration) / audioTrack.timescale
      return sampleEnd > actualStart && sampleStart < actualEnd
    })
    if (audioSamples.length)
      selectedTracks.push({ track: audioTrack, samples: audioSamples })
  }

  const rawIntervals: Array<{ start: number, end: number }> = []
  for (const { samples } of selectedTracks) {
    for (const sample of samples)
      rawIntervals.push({ start: sample.offset, end: sample.offset + sample.size })
  }
  const merged = mergeByteIntervals(rawIntervals)
  const totalBytes = merged.reduce((sum, range) => sum + (range.end - range.start), 0)
  let loadedBytes = 0

  const fetchedBlocks: Array<{ start: number, data: Uint8Array }> = []
  for (const range of merged) {
    signal?.throwIfAborted()
    const response = await fetchRange(url, range.start, range.end - 1, signal)
    fetchedBlocks.push({ start: range.start, data: response.data })
    loadedBytes += range.end - range.start
    const ratio = totalBytes > 0 ? loadedBytes / totalBytes : 1
    onProgress?.({ stage: 'downloading', progress: Math.min(85, 10 + Math.round(ratio * 75)) })
  }

  signal?.throwIfAborted()
  onProgress?.({ stage: 'muxing', progress: 90 })

  const readSampleBytes = (offset: number, size: number): Uint8Array => {
    const block = fetchedBlocks.find(item => offset >= item.start && offset + size <= item.start + item.data.byteLength)
    if (!block)
      throw new Error('MP4 样本字节范围缺失')
    const rel = offset - block.start
    return block.data.subarray(rel, rel + size)
  }

  const muxTracks: Mp4RawStsdTrackConfig[] = selectedTracks.map(({ track, samples }) => {
    const baseDts = samples[0]!.dts
    let minCts = 0
    for (const sample of samples)
      minCts = Math.min(minCts, sample.pts - sample.dts)
    const dtsShift = minCts < 0 ? -minCts : 0

    const muxSamples: Mp4MuxSample[] = samples.map(sample => ({
      data: readSampleBytes(sample.offset, sample.size),
      dts: sample.dts - baseDts,
      pts: sample.pts - baseDts + dtsShift,
      duration: sample.duration,
      keyframe: sample.keyframe,
    }))

    const firstPtsSec = samples[0]!.pts / track.timescale
    const deltaFromVideoStartSec = firstPtsSec - actualStart
    const emptyOffsetMs = deltaFromVideoStartSec > 0 ? Math.round(deltaFromVideoStartSec * 1000) : 0
    const mediaOffset = track.mediaType === 'video'
      ? Math.max(0, samples[0]!.pts - baseDts + dtsShift)
      : deltaFromVideoStartSec < 0
        ? Math.round(-deltaFromVideoStartSec * track.timescale)
        : 0

    return {
      kind: 'raw',
      mediaType: track.mediaType,
      width: track.width,
      height: track.height,
      volume: track.volume,
      matrix: track.matrix,
      timescale: track.timescale,
      rawStsd: track.rawStsd,
      samples: muxSamples,
      mediaOffset,
      emptyOffsetMs,
    }
  })

  const bytes = muxMp4(muxTracks)
  onProgress?.({ stage: 'muxing', progress: 100 })
  return {
    bytes,
    blob: new Blob([bytes], { type: 'video/mp4' }),
    actualStart,
    actualEnd,
  }
}
