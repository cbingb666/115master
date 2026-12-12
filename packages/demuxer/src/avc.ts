import type { PictureParameterSet, SequenceParameterSet, SlicePicture } from './avc-nalu.js'
import { hasStartCode } from './annex-b-scanner.js'
import { getAVCConfig, NaluTypes, parsePictureParameterSet, parseSequenceParameterSet, parseSlicePicture, rbsp } from './avc-nalu.js'

export type { NALU, PPSProps, SeiMessage, SEIProps, SPSProps } from './avc-nalu.js'
export { getAVCConfig, NaluTypes, parseNalu } from './avc-nalu.js'

export interface AvcConfig {
  codec: string
  width: number
  height: number
}

/** Timestamps and duration are in seconds. */
export interface AvcFrame {
  pts: number
  dts: number
  duration: number
  keyframe: boolean
  rawData: Uint8Array
}

interface AvcStreamOptions {
  onFrame: (frame: AvcFrame) => void
  onConfig: (config: AvcConfig) => void
}

type NaluBytes = Uint8Array | Uint8Array[]

const TIMESTAMP_SCALE = 90_000
const SLICE_HEADER_LIMIT = 64
const PARAMETER_CACHE_BYTES = 128
const MAX_ACCESS_UNIT_BYTES = 32 * 1024 * 1024
const MAX_ACCESS_UNIT_PARTS = 65_536

class RecentParameterSet<Parsed> {
  private entry?: { bytes: Uint8Array, parsed: Parsed }

  constructor(private readonly parse: (bytes: Uint8Array) => Parsed | undefined) {}

  read(bytes: Uint8Array): Parsed | undefined {
    if (bytes.length > PARAMETER_CACHE_BYTES)
      return this.parse(rbsp(bytes.subarray(1)))

    const entry = this.entry
    if (entry && entry.bytes.length === bytes.length) {
      let index = 0
      while (index < bytes.length && entry.bytes[index] === bytes[index])
        index++
      if (index === bytes.length)
        return entry.parsed
    }

    /** Keep the cache independent of the transport input buffer. */
    const key = new Uint8Array(bytes)
    const parsed = this.parse(rbsp(key.subarray(1)))
    if (parsed)
      this.entry = { bytes: key, parsed }
    return parsed
  }
}

const recentSequence = new RecentParameterSet(parseSequenceParameterSet)
const recentPicture = new RecentParameterSet(parsePictureParameterSet)

function firstPart(bytes: NaluBytes): Uint8Array {
  return Array.isArray(bytes) ? bytes[0] : bytes
}

function joinNalu(bytes: NaluBytes, byteLength: number): Uint8Array {
  if (!Array.isArray(bytes))
    return bytes
  const joined = new Uint8Array(byteLength)
  let offset = 0
  for (const part of bytes) {
    const count = Math.min(part.length, joined.length - offset)
    joined.set(count === part.length ? part : part.subarray(0, count), offset)
    offset += count
    if (offset === joined.length)
      break
  }
  return joined
}

function sliceHeader(bytes: NaluBytes): Uint8Array {
  const first = firstPart(bytes)
  if (!Array.isArray(bytes) || first.length >= SLICE_HEADER_LIMIT)
    return first.subarray(0, SLICE_HEADER_LIMIT)
  const length = bytes.reduce((total, part) => total + part.length, 0)
  return joinNalu(bytes, Math.min(length, SLICE_HEADER_LIMIT))
}

function isFirstSliceOfPicture(previous: SlicePicture, current: SlicePicture): boolean {
  return previous.frameNum !== current.frameNum
    || previous.ppsId !== current.ppsId
    || previous.field !== current.field
    || previous.reference !== current.reference
    || previous.idrId !== current.idrId
    || previous.orderCount !== current.orderCount
    || previous.deltaOrderCount !== current.deltaOrderCount
}

function startCodeEnd(data: Uint8Array, offset: number): number {
  if (data[offset] !== 0 || data[offset + 1] !== 0)
    return 0
  if (data[offset + 2] === 1)
    return offset + 3
  return data[offset + 2] === 0 && data[offset + 3] === 1 ? offset + 4 : 0
}

export class AvcStream {
  private naluBytes: NaluBytes | undefined
  private pendingAnnexB: Uint8Array | undefined
  private naluLength = 0
  private naluPts: number | undefined
  private naluDts = 0
  private trailingZeros = 0
  private readonly sequences = new Map<number, SequenceParameterSet>()
  private readonly pictures = new Map<number, PictureParameterSet>()

  private readonly frameBytes: NaluBytes[] = []
  private frameLength = 0
  private frameParts = 0
  private frameConfigs: AvcConfig[] | undefined
  private framePts = 0
  private frameDts = 0
  private lastDts = 0
  private lastDuration = 0
  private hasDelimiter = false
  private keyframe = false
  private firstSlice: NaluBytes | undefined
  private slicePicture: SlicePicture | null | undefined

  constructor(private readonly options: AvcStreamOptions) {}

  push(data: Uint8Array, pts: number, dts: number): void {
    if (!data.length)
      return
    let end = data.length
    while (end > 0 && data[end - 1] === 0)
      end--
    if (end === 0) {
      this.ensureCapacity(this.trailingZeros + data.length)
      this.trailingZeros += data.length
      return
    }

    const aud = startCodeEnd(data, 0)
    let start = aud && data[aud] === NaluTypes.AUD && (data[aud + 1] & 0x1F) === 0x10
      ? startCodeEnd(data, aud + 2)
      : 0
    if (start) {
      if (!this.pendingAnnexB)
        this.finishNalu()
      this.openAccessUnit(pts, dts)
      this.naluPts = pts
      this.naluDts = dts
    }
    else if (this.pendingAnnexB) {
      this.addPart(this.pendingAnnexB.subarray(4))
      this.pendingAnnexB = undefined
    }
    if (start >= 4 && data[start - 4] === 0 && !this.frameBytes.length && !this.naluBytes) {
      const type = data[start] & 0x1F
      if ((type === NaluTypes.NON_IDR_SLICE || type === NaluTypes.IDR_SLICE) && !hasStartCode(data, start)) {
        this.pendingAnnexB = data.subarray(start - 4, end)
        this.trailingZeros = data.length - end
        return
      }
    }
    let leadingZeros = start ? 0 : this.trailingZeros
    for (let marker = data.indexOf(1, start); marker !== -1; marker = data.indexOf(1, marker + 1)) {
      const startsNalu = marker >= 2
        ? data[marker - 2] === 0 && data[marker - 1] === 0
        : marker === 1
          ? leadingZeros >= 1 && data[0] === 0
          : leadingZeros >= 2
      if (!startsNalu)
        continue
      let boundary = marker
      while (boundary > start && data[boundary - 1] === 0)
        boundary--

      if (boundary > start)
        this.keepZeros(leadingZeros)
      this.finishNalu(data, start, boundary)
      this.naluPts = pts
      this.naluDts = dts
      leadingZeros = 0
      start = marker + 1
    }

    this.keepZeros(leadingZeros)
    if (this.naluPts !== undefined && start < end) {
      const unitType = data[start] & 0x1F
      if (this.hasDelimiter && !this.frameBytes.length && !this.naluBytes
        && start >= 4 && data[start - 4] === 0 && (unitType === NaluTypes.NON_IDR_SLICE || unitType === NaluTypes.IDR_SLICE)) {
        this.pendingAnnexB = data.subarray(start - 4, end)
      }
      else {
        this.addPart(data.subarray(start, end))
      }
    }
    this.trailingZeros = data.length - end
  }

  flush(): void {
    if (this.pendingAnnexB) {
      this.finishFrame(this.naluDts, true)
    }
    else {
      this.finishNalu()
      this.finishFrame(this.lastDts, true)
    }
    this.naluPts = undefined
    this.trailingZeros = 0
  }

  reset(): void {
    this.naluBytes = undefined
    this.pendingAnnexB = undefined
    this.naluLength = 0
    this.naluPts = undefined
    this.trailingZeros = 0
    this.lastDuration = 0
    this.sequences.clear()
    this.pictures.clear()
    this.clearFrame()
  }

  private ensureCapacity(additional: number) {
    if (this.frameLength + this.naluLength + additional > MAX_ACCESS_UNIT_BYTES || this.frameParts >= MAX_ACCESS_UNIT_PARTS) {
      this.reset()
      throw new RangeError('Oversized AVC access unit')
    }
  }

  private keepZeros(count: number): void {
    if (count > 0 && this.naluPts !== undefined) {
      this.ensureCapacity(count)
      this.addPart(new Uint8Array(count))
    }
  }

  private addPart(bytes: Uint8Array): void {
    this.ensureCapacity(bytes.length)
    this.frameParts++
    if (!this.naluBytes)
      this.naluBytes = bytes
    else if (Array.isArray(this.naluBytes))
      this.naluBytes.push(bytes)
    else
      this.naluBytes = [this.naluBytes, bytes]
    this.naluLength += bytes.length
  }

  private finishNalu(data?: Uint8Array, start = 0, end = 0): void {
    if (this.naluPts === undefined)
      return
    const additional = start < end ? data?.subarray(start, end) : undefined
    if (!this.naluBytes) {
      if (additional)
        this.acceptNalu(additional, additional.length)
      return
    }
    if (additional)
      this.addPart(additional)
    const bytes = this.naluBytes
    const byteLength = this.naluLength
    this.naluBytes = undefined
    this.naluLength = 0
    this.acceptNalu(bytes, byteLength)
  }

  private acceptNalu(bytes: NaluBytes, byteLength: number): void {
    const pts = this.naluPts ?? 0
    const dts = this.naluDts
    const type = firstPart(bytes)[0] & 0x1F
    const startsSlice = type === NaluTypes.NON_IDR_SLICE || type === NaluTypes.IDR_SLICE || type === NaluTypes.DPA_SLICE
    const sps = type === NaluTypes.SPS ? recentSequence.read(joinNalu(bytes, byteLength)) : undefined
    const pps = type === NaluTypes.PPS ? recentPicture.read(joinNalu(bytes, byteLength)) : undefined
    if (type === NaluTypes.AUD) {
      this.openAccessUnit(pts, dts)
      return
    }
    if (this.firstSlice && (type === NaluTypes.SPS || type === NaluTypes.PPS || type === NaluTypes.SEI
      || (type >= 14 && type <= 18) || (startsSlice && this.isNewPicture(bytes)))) {
      this.finishFrame(dts)
    }
    if (sps) {
      this.sequences.set(sps.info.sps_id, sps)
      this.frameConfigs ??= []
      this.frameConfigs.push({ ...getAVCConfig(sps.info), width: sps.info.width, height: sps.info.height })
    }
    if (pps)
      this.pictures.set(pps.id, pps)
    if (startsSlice && !this.firstSlice) {
      this.firstSlice = bytes
      if (!this.hasDelimiter) {
        this.framePts = pts
        this.frameDts = dts
      }
    }
    if (type === NaluTypes.IDR_SLICE)
      this.keyframe = true
    this.ensureCapacity(byteLength + 4)
    this.frameParts++
    this.frameBytes.push(bytes)
    this.frameLength += byteLength + 4
    this.lastDts = dts
  }

  private openAccessUnit(pts: number, dts: number): void {
    this.finishFrame(dts)
    this.hasDelimiter = true
    this.framePts = pts
    this.frameDts = dts
  }

  private isNewPicture(bytes: NaluBytes): boolean {
    const next = sliceHeader(bytes)
    const firstSlice = this.firstSlice
    if (firstSlice && this.pictures.size > 0) {
      if (this.slicePicture === undefined)
        this.slicePicture = parseSlicePicture(sliceHeader(firstSlice), this.sequences, this.pictures) ?? null
      const picture = this.slicePicture && parseSlicePicture(next, this.sequences, this.pictures)
      if (this.slicePicture && picture)
        return isFirstSliceOfPicture(this.slicePicture, picture)
    }
    return (next[1] & 0x80) !== 0
  }

  private finishFrame(nextDts: number, final = false): void {
    const annexB = this.pendingAnnexB
    if (!this.firstSlice && !annexB) {
      this.clearFrame()
      return
    }
    const dts = this.frameDts / TIMESTAMP_SCALE
    const duration = (nextDts - this.frameDts) / TIMESTAMP_SCALE
    const frame = {
      rawData: annexB ?? this.packFrame(),
      pts: this.framePts / TIMESTAMP_SCALE,
      dts,
      duration: final && duration <= 0 ? this.lastDuration : duration,
      keyframe: annexB ? (annexB[4] & 0x1F) === NaluTypes.IDR_SLICE : this.keyframe,
    }
    const configs = this.frameConfigs
    this.lastDuration = frame.duration
    if (annexB) {
      /** A pending slice leaves the assembled frame empty. */
      this.pendingAnnexB = undefined
      this.hasDelimiter = false
    }
    else {
      this.clearFrame()
    }
    if (configs) {
      for (const config of configs)
        this.options.onConfig(config)
    }
    this.options.onFrame(frame)
  }

  private packFrame(): Uint8Array {
    const first = this.frameBytes[0]
    if (this.frameBytes.length === 1 && first instanceof Uint8Array && first.byteOffset >= 4) {
      const annexB = new Uint8Array(first.buffer, first.byteOffset - 4, first.byteLength + 4)
      if (annexB[0] === 0 && annexB[1] === 0 && annexB[2] === 0 && annexB[3] === 1)
        return annexB
    }

    const rawData = new Uint8Array(this.frameLength)
    let offset = 0
    for (const bytes of this.frameBytes) {
      rawData[offset + 3] = 1
      offset += 4
      if (Array.isArray(bytes)) {
        for (const part of bytes) {
          rawData.set(part, offset)
          offset += part.length
        }
      }
      else {
        rawData.set(bytes, offset)
        offset += bytes.length
      }
    }
    return rawData
  }

  private clearFrame(): void {
    this.frameBytes.length = 0
    this.frameLength = 0
    this.frameParts = 0
    this.frameConfigs = undefined
    this.hasDelimiter = false
    this.keyframe = false
    this.firstSlice = undefined
    this.slicePicture = undefined
  }
}
