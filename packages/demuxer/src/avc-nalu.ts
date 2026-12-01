export enum NaluTypes {
  NON_IDR_SLICE = 1,
  DPA_SLICE = 2,
  DPB_SLICE = 3,
  DPC_SLICE = 4,
  IDR_SLICE = 5,
  SEI = 6,
  SPS = 7,
  PPS = 8,
  AUD = 9,
  END_SEQUENCE = 10,
  END_STREAM = 11,
}

export interface SPSProps {
  profile_idc: number
  profile_compatibility: number
  level_idc: number
  sps_id: number
  log2_max_frame_num_minus4: number
  pic_order_cnt_type: number
  log2_max_pic_order_cnt_lsb_minus4: number
  width: number
  height: number
  pixelRatio: [number, number]
  payload: Uint8Array
  video_format: number | undefined
  fps: number
  fixedFPS: boolean
}

export interface PPSProps {
  sliceGroupNum: number
}

export interface SeiMessage {
  type: number
  payload: Uint8Array
}

export interface SEIProps {
  readonly messages: readonly SeiMessage[]
}

type ByteBuffer = ArrayBufferLike | ArrayBufferView

function makeDataView(buffer: ByteBuffer): DataView {
  if (ArrayBuffer.isView(buffer))
    return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  return new DataView(buffer)
}

export class NALU {
  forbidden_zero_bit: number
  ref_idc: number
  unit_type: number
  data: Uint8Array
  rawData: Uint8Array
  sps: SPSProps | undefined
  pps: PPSProps | undefined
  sei: SEIProps | undefined
  primary_pic_type: number | undefined
  pts: number | undefined
  dts: number | undefined

  constructor(rawData: Uint8Array, pts?: number, dts?: number, sps?: SPSProps, pps?: PPSProps) {
    this.forbidden_zero_bit = rawData[0] >>> 7
    this.ref_idc = (rawData[0] >>> 5) & 3
    this.unit_type = rawData[0] & 0x1F
    this.data = rbsp(rawData.subarray(1))
    this.rawData = rawData
    this.sps = this.unit_type === NaluTypes.SPS ? sps ?? parseSequenceParameterSet(this.data)?.info : undefined
    this.pps = this.unit_type === NaluTypes.PPS ? pps ?? parsePictureParameterSet(this.data)?.info : undefined
    this.sei = this.unit_type === NaluTypes.SEI ? parseSei(this.data) : undefined
    this.primary_pic_type = this.unit_type === NaluTypes.AUD ? this.data[0] >>> 5 : undefined
    this.pts = pts
    this.dts = dts
  }

  readUint8(buffer: ByteBuffer, offset: number): number {
    return makeDataView(buffer).getUint8(offset)
  }

  readUint16(buffer: ByteBuffer, offset: number, littleEndian = false): number {
    return makeDataView(buffer).getUint16(offset, littleEndian)
  }

  readUint32(buffer: ByteBuffer, offset: number, littleEndian = false): number {
    return makeDataView(buffer).getUint32(offset, littleEndian)
  }
}

type OtherUnitType = Exclude<NaluTypes, NaluTypes.SPS | NaluTypes.PPS | NaluTypes.SEI | NaluTypes.AUD>
  | 0 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31

export type FrameNalu = NALU & (
  | { unit_type: NaluTypes.SPS, sps: SPSProps }
  | { unit_type: NaluTypes.PPS, pps: PPSProps }
  | { unit_type: NaluTypes.SEI, sei: SEIProps }
  | { unit_type: NaluTypes.AUD, primary_pic_type: number }
  | { unit_type: OtherUnitType }
)

export function hasFrameMetadata(nalu: NALU): nalu is FrameNalu {
  switch (nalu.unit_type) {
    case NaluTypes.SPS: return nalu.sps !== undefined
    case NaluTypes.PPS: return nalu.pps !== undefined
    case NaluTypes.SEI: return nalu.sei !== undefined
    case NaluTypes.AUD: return nalu.primary_pic_type !== undefined
    default: return nalu.unit_type >= 0 && nalu.unit_type <= 31
  }
}

export interface SequenceParameterSet {
  info: SPSProps
  separateColourPlane: boolean
  frameMbsOnly: boolean
  deltaPicOrderAlwaysZero: boolean
}

export interface PictureParameterSet {
  id: number
  spsId: number
  bottomFieldPicOrderPresent: boolean
  info: PPSProps
}

export function getAVCConfig(sps: Pick<SPSProps, 'profile_idc' | 'profile_compatibility' | 'level_idc'>): { codec: string } {
  const hexByte = (value: number) => value.toString(16).padStart(2, '0')
  return { codec: `avc1.${hexByte(sps.profile_idc)}${hexByte(sps.profile_compatibility)}${hexByte(sps.level_idc)}` }
}

/** Remove emulation-prevention bytes after the NAL header. */
export function rbsp(data: Uint8Array): Uint8Array {
  let offsets: number[] | undefined
  for (let offset = data.indexOf(3, 2); offset !== -1; offset = data.indexOf(3, offset + 1)) {
    if (data[offset - 1] === 0 && data[offset - 2] === 0) {
      offsets ??= []
      offsets.push(offset)
    }
  }
  if (!offsets)
    return data

  const output = new Uint8Array(data.length - offsets.length)
  let start = 0
  let target = 0
  for (const offset of offsets) {
    output.set(data.subarray(start, offset), target)
    target += offset - start
    start = offset + 1
  }
  output.set(data.subarray(start), target)
  return output
}

class BitReader {
  private offset = 0

  constructor(private readonly bytes: Uint8Array) {}

  read(length = 1): number {
    if (length > 32 || this.offset + length > this.bytes.length * 8)
      throw new RangeError('Truncated AVC bit sequence')

    let value = 0
    while (length > 0) {
      const offsetInByte = this.offset & 7
      const count = Math.min(length, 8 - offsetInByte)
      const byte = this.bytes[this.offset >>> 3]
      const bits = (byte >>> (8 - offsetInByte - count)) & ((1 << count) - 1)
      value = (value << count) | bits
      this.offset += count
      length -= count
    }
    return value >>> 0
  }

  unsignedGolomb(): number {
    let zeros = 0
    while (this.read() === 0 && ++zeros <= 31) {
      // The first set bit ends the unary prefix.
    }
    if (zeros > 31)
      throw new RangeError('Invalid AVC Exp-Golomb value')
    return 2 ** zeros - 1 + this.read(zeros)
  }

  signedGolomb(): number {
    const value = this.unsignedGolomb()
    return value & 1 ? (value + 1) / 2 : -(value / 2)
  }
}

const chromaProfiles = new Set([44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 144, 244])
const sampleAspectRatios: Array<[number, number]> = [
  [1, 1],
  [1, 1],
  [12, 11],
  [10, 11],
  [16, 11],
  [40, 33],
  [24, 11],
  [20, 11],
  [32, 11],
  [80, 33],
  [18, 11],
  [15, 11],
  [64, 33],
  [160, 99],
  [4, 3],
  [3, 2],
  [2, 1],
]

function readVui(bits: BitReader) {
  let pixelRatio: [number, number] = [1, 1]
  let videoFormat: number | undefined
  let fps = 0
  let fixedFPS = true
  if (bits.read()) {
    const ratio = bits.read(8)
    if (ratio === 255) {
      const width = bits.read(16)
      const height = bits.read(16)
      if (width > 0 && height > 0)
        pixelRatio = [width, height]
    }
    else if (sampleAspectRatios[ratio]) {
      pixelRatio = [...sampleAspectRatios[ratio]]
    }
  }
  if (bits.read())
    bits.read()
  if (bits.read()) {
    videoFormat = bits.read(3)
    bits.read()
    if (bits.read())
      bits.read(24)
  }
  if (bits.read()) {
    bits.unsignedGolomb()
    bits.unsignedGolomb()
  }
  if (bits.read()) {
    const clockTick = bits.read(32)
    const timeScale = bits.read(32)
    fixedFPS = !!bits.read()
    fps = clockTick > 0 ? timeScale / (2 * clockTick) : 0
  }
  return { pixelRatio, videoFormat, fps, fixedFPS }
}

export function parseSequenceParameterSet(data: Uint8Array): SequenceParameterSet | undefined {
  if (data.length < 4)
    return undefined

  const [profileIdc, compatibility, levelIdc] = data
  const payload = data.subarray(3)
  const bits = new BitReader(payload)
  try {
    const id = bits.unsignedGolomb()
    let chromaFormat = 1
    let separateColourPlane = false
    if (chromaProfiles.has(profileIdc)) {
      chromaFormat = bits.unsignedGolomb()
      if (chromaFormat > 3)
        return undefined
      separateColourPlane = chromaFormat === 3 && !!bits.read()
      bits.unsignedGolomb()
      bits.unsignedGolomb()
      bits.read()
      if (bits.read()) {
        for (let list = 0; list < (chromaFormat === 3 ? 12 : 8); list++) {
          if (!bits.read())
            continue
          let lastScale = 8
          let nextScale = 8
          for (let item = 0; item < (list < 6 ? 16 : 64); item++) {
            if (nextScale !== 0)
              nextScale = (lastScale + bits.signedGolomb()) & 255
            lastScale = nextScale || lastScale
          }
        }
      }
    }

    const frameNumberBitsMinus4 = bits.unsignedGolomb()
    const picOrderType = bits.unsignedGolomb()
    if (id > 31 || frameNumberBitsMinus4 > 12 || picOrderType > 2)
      return undefined
    let orderCountBitsMinus4 = 0
    let deltaPicOrderAlwaysZero = false
    if (picOrderType === 0) {
      orderCountBitsMinus4 = bits.unsignedGolomb()
      if (orderCountBitsMinus4 > 12)
        return undefined
    }
    else if (picOrderType === 1) {
      deltaPicOrderAlwaysZero = !!bits.read()
      bits.signedGolomb()
      bits.signedGolomb()
      const cycleLength = bits.unsignedGolomb()
      if (cycleLength > 255)
        return undefined
      for (let i = 0; i < cycleLength; i++)
        bits.signedGolomb()
    }

    bits.unsignedGolomb()
    bits.read()
    const widthInMbs = bits.unsignedGolomb() + 1
    const heightInMapUnits = bits.unsignedGolomb() + 1
    const frameMbsOnly = !!bits.read()
    if (!frameMbsOnly)
      bits.read()
    bits.read()
    let width = widthInMbs * 16
    let height = (frameMbsOnly ? 16 : 32) * heightInMapUnits
    if (bits.read()) {
      const chromaArrayType = separateColourPlane ? 0 : chromaFormat
      const cropUnitX = chromaArrayType === 1 || chromaArrayType === 2 ? 2 : 1
      const cropUnitY = (chromaArrayType === 1 ? 2 : 1) * (frameMbsOnly ? 1 : 2)
      width -= cropUnitX * (bits.unsignedGolomb() + bits.unsignedGolomb())
      height -= cropUnitY * (bits.unsignedGolomb() + bits.unsignedGolomb())
    }
    if (width <= 0 || height <= 0)
      return undefined
    const vui = bits.read() ? readVui(bits) : undefined
    const pixelRatio = vui?.pixelRatio ?? [1, 1]
    return {
      info: {
        profile_idc: profileIdc,
        profile_compatibility: compatibility,
        level_idc: levelIdc,
        sps_id: id,
        log2_max_frame_num_minus4: frameNumberBitsMinus4,
        pic_order_cnt_type: picOrderType,
        log2_max_pic_order_cnt_lsb_minus4: orderCountBitsMinus4,
        width: Math.ceil(width * pixelRatio[0] / pixelRatio[1]),
        height,
        pixelRatio,
        payload,
        video_format: vui?.videoFormat,
        fps: vui?.fps ?? 0,
        fixedFPS: vui?.fixedFPS ?? true,
      },
      separateColourPlane,
      frameMbsOnly,
      deltaPicOrderAlwaysZero,
    }
  }
  catch {
    return undefined
  }
}

export function parsePictureParameterSet(data: Uint8Array): PictureParameterSet | undefined {
  const bits = new BitReader(data)
  try {
    const id = bits.unsignedGolomb()
    const spsId = bits.unsignedGolomb()
    bits.read()
    const bottomFieldPicOrderPresent = !!bits.read()
    const sliceGroupNum = bits.unsignedGolomb() + 1
    if (id > 255 || spsId > 31 || sliceGroupNum > 8)
      return undefined
    return { id, spsId, bottomFieldPicOrderPresent, info: { sliceGroupNum } }
  }
  catch {
    return undefined
  }
}

function parseSei(data: Uint8Array): SEIProps {
  const messages: SeiMessage[] = []
  let offset = 0
  while (offset < data.length && !(offset === data.length - 1 && data[offset] === 0x80)) {
    let type = 0
    let length = 0
    while (data[offset] === 0xFF) {
      type += 255
      offset++
    }
    type += data[offset++]
    while (data[offset] === 0xFF) {
      length += 255
      offset++
    }
    length += data[offset++]
    if (offset > data.length || length > data.length - offset)
      break
    messages.push({ type, payload: data.subarray(offset, offset + length) })
    offset += length
  }
  const sei = { messages }
  return Object.defineProperty(sei, 'messages', { enumerable: false, writable: false })
}

export function parseNalu(
  rawData: Uint8Array,
  pts?: number,
  dts?: number,
  sps?: SPSProps,
  pps?: PPSProps,
): NALU {
  return new NALU(rawData, pts, dts, sps, pps)
}

export interface SlicePicture {
  frameNum: number
  ppsId: number
  field: 'frame' | 'top' | 'bottom'
  reference: boolean
  idrId: number | undefined
  orderCount: number
  deltaOrderCount: number
}

export function parseSlicePicture(
  header: Uint8Array,
  spsById: ReadonlyMap<number, SequenceParameterSet>,
  ppsById: ReadonlyMap<number, PictureParameterSet>,
): SlicePicture | undefined {
  const bits = new BitReader(rbsp(header.subarray(1)))
  try {
    /** first_mb_in_slice and slice_type precede pic_parameter_set_id. */
    bits.unsignedGolomb()
    bits.unsignedGolomb()
    const ppsId = bits.unsignedGolomb()
    const pps = ppsById.get(ppsId)
    const sps = pps && spsById.get(pps.spsId)
    if (!pps || !sps)
      return undefined
    if (sps.separateColourPlane)
      bits.read(2)
    const frameNum = bits.read(sps.info.log2_max_frame_num_minus4 + 4)
    const field = !sps.frameMbsOnly && bits.read() ? bits.read() ? 'bottom' : 'top' : 'frame'
    const idrId = (header[0] & 0x1F) === NaluTypes.IDR_SLICE ? bits.unsignedGolomb() : undefined
    const reference = (header[0] & 0x60) !== 0
    const readBottomDelta = pps.bottomFieldPicOrderPresent && field === 'frame'
    let orderCount = 0
    let deltaOrderCount = 0
    if (sps.info.pic_order_cnt_type === 0) {
      orderCount = bits.read(sps.info.log2_max_pic_order_cnt_lsb_minus4 + 4)
      deltaOrderCount = readBottomDelta ? bits.signedGolomb() : 0
    }
    else if (sps.info.pic_order_cnt_type === 1 && !sps.deltaPicOrderAlwaysZero) {
      orderCount = bits.signedGolomb()
      deltaOrderCount = readBottomDelta ? bits.signedGolomb() : 0
    }
    return { frameNum, ppsId, field, reference, idrId, orderCount, deltaOrderCount }
  }
  catch {
    return undefined
  }
}
