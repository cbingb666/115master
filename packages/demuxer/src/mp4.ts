import type { DemuxOptions } from './events.js'
import { DemuxEvents, Events } from './events.js'

type BoxFields = Record<string, unknown>
type Mp4Box = BoxFields & { size: number, type: string }
interface ParseBudget {
  samples: number
}
type BoxReader = (data: Uint8Array, view: DataView, budget: ParseBudget, depth: number) => BoxFields

/** A trun may inherit all sample fields, so input byte length alone cannot bound its expansion. */
const MAX_SAMPLES = 262_144
const MAX_DEPTH = 32

const MP4_EPOCH = Date.UTC(1904, 0, 1)
const CONTAINER_TYPES = new Set(['dinf', 'mdia', 'minf', 'moof', 'moov', 'mvex', 'stbl', 'traf', 'trak'])

function checkTable(view: DataView, start: number, count: number, stride: number) {
  if (start + count * stride > view.byteLength)
    throw new RangeError('Truncated MP4 table')
}

function fourCC(data: Uint8Array, offset: number) {
  return String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])
}

function fullBox(data: Uint8Array) {
  return { version: data[0], flags: Uint8Array.from(data.subarray(1, 4)) }
}

function dateFields(view: DataView) {
  const wide = view.getUint8(0) === 1
  // Keep the low 32 bits of the exposed version 1 timestamps.
  return {
    creationTime: new Date(MP4_EPOCH + view.getUint32(wide ? 8 : 4) * 1000),
    modificationTime: new Date(MP4_EPOCH + view.getUint32(wide ? 16 : 8) * 1000),
  }
}

function mediaTiming(view: DataView) {
  const wide = view.getUint8(0) === 1
  return {
    ...dateFields(view),
    timescale: view.getUint32(wide ? 20 : 12),
    duration: view.getUint32(wide ? 28 : 16),
  }
}

function sampleFlags(data: Uint8Array, offset: number) {
  const first = data[offset]
  const second = data[offset + 1]
  return {
    isLeading: (first >>> 2) & 3,
    dependsOn: first & 3,
    isDependedOn: second >>> 6,
    hasRedundancy: (second >>> 4) & 3,
    paddingValue: (second >>> 1) & 7,
    isNonSyncSample: second & 1,
    degradationPriority: (data[offset + 2] << 8) | data[offset + 3],
  }
}

function brandBox(data: Uint8Array, view: DataView) {
  const compatibleBrands: string[] = []
  for (let offset = 8; offset < data.length; offset += 4)
    compatibleBrands.push(fourCC(data, offset))
  return { majorBrand: fourCC(data, 0), minorVersion: view.getUint32(4), compatibleBrands }
}

const readers: Partial<Record<string, BoxReader>> = {
  'ftyp': brandBox,
  'styp': brandBox,
  avc1(data, view, budget, depth) {
    return {
      dataReferenceIndex: view.getUint16(6),
      width: view.getUint16(24),
      height: view.getUint16(26),
      horizresolution: view.getUint16(28) + view.getUint16(30) / 16,
      vertresolution: view.getUint16(32) + view.getUint16(34) / 16,
      frameCount: view.getUint16(40),
      depth: view.getUint16(74),
      config: parseBoxes(data.subarray(78), budget, depth + 1),
    }
  },
  avcC(data, view) {
    let offset = 6
    function parameterSets(count: number) {
      const sets: Uint8Array[] = []
      for (let index = 0; index < count; index++) {
        const length = view.getUint16(offset)
        offset += 2
        checkTable(view, offset, length, 1)
        sets.push(Uint8Array.from(data.subarray(offset, offset + length)))
        offset += length
      }
      return sets
    }

    return {
      configurationVersion: data[0],
      avcProfileIndication: data[1],
      profileCompatibility: data[2],
      avcLevelIndication: data[3],
      lengthSizeMinusOne: data[4] & 3,
      sps: parameterSets(view.getUint8(5) & 31),
      pps: parameterSets(view.getUint8(offset++)),
    }
  },
  btrt(_data, view) {
    return { bufferSizeDB: view.getUint32(0), maxBitrate: view.getUint32(4), avgBitrate: view.getUint32(8) }
  },
  esds(data) {
    // The public output uses fixed descriptor offsets and signed bitrate fields.
    return {
      ...fullBox(data),
      esId: (data[6] << 8) | data[7],
      streamPriority: data[8] & 31,
      decoderConfig: {
        objectProfileIndication: data[11],
        streamType: (data[12] >>> 2) & 63,
        bufferSize: (data[13] << 16) | (data[14] << 8) | data[15],
        maxBitrate: (data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19],
        avgBitrate: (data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23],
        decoderConfigDescriptor: {
          tag: data[24],
          length: data[25],
          audioObjectType: data[35] >>> 3,
          samplingFrequencyIndex: ((data[35] & 7) << (8 + (data[36] & 0x80))) >> 7,
          channelConfiguration: (data[36] >>> 3) & 15,
        },
      },
    }
  },
  dref(data, _view, budget, depth) {
    return { ...fullBox(data), dataReferences: parseBoxes(data.subarray(8), budget, depth + 1) }
  },
  hdlr(data) {
    const end = data.indexOf(0, 24)
    let name = new TextDecoder().decode(data.subarray(24, end < 0 ? undefined : end))
    // Some encoders percent-escape the UTF-8 name. A literal percent is valid too.
    try {
      name = decodeURIComponent(name)
    }
    catch {
      // Keep the original name.
    }
    return { ...fullBox(data), handlerType: fourCC(data, 8), name }
  },
  mdhd(data, view) {
    const language = view.getUint16(data[0] === 1 ? 32 : 20)
    return {
      ...fullBox(data),
      ...mediaTiming(view),
      language: String.fromCharCode(0x60 + (language >>> 10), 0x60 + ((language & 0x03C0) >>> 5), 0x60 + (language & 31)),
    }
  },
  mfhd(data) {
    return { ...fullBox(data), sequenceNumber: (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7] }
  },
  mp4a(data, view, budget, depth) {
    return {
      dataReferenceIndex: view.getUint16(6),
      channelcount: view.getUint16(16),
      samplesize: view.getUint16(18),
      samplerate: view.getUint32(24) / 65536,
      streamDescriptor: data.length > 28 ? parseBoxes(data.subarray(28), budget, depth + 1)[0] : undefined,
    }
  },
  mvhd(data, view) {
    const fields = data[0] === 1 ? 32 : 20
    return {
      ...fullBox(data),
      ...mediaTiming(view),
      rate: view.getUint16(fields) + view.getUint16(fields + 2) / 16,
      volume: view.getUint8(fields + 4) + view.getUint8(fields + 5) / 8,
      matrix: new Uint32Array(data.subarray(fields + 16, fields + 52)),
      nextTrackId: view.getUint32(fields + 76),
    }
  },
  pdin(data, view) {
    return { ...fullBox(data), rate: view.getUint32(4), initialDelay: view.getUint32(8) }
  },
  sdtp(data) {
    const samples = Array.from(data.subarray(4), value => ({
      dependsOn: (value >>> 4) & 3,
      isDependedOn: (value >>> 2) & 3,
      hasRedundancy: value & 3,
    }))
    return { ...fullBox(data), samples }
  },
  sidx(data, view) {
    const count = view.getUint16(22)
    checkTable(view, 24, count, 12)
    const references = []
    for (let index = 0; index < count; index++) {
      const offset = 24 + 12 * index
      const reference = view.getUint32(offset)
      const sap = view.getUint32(offset + 8)
      references.push({
        referenceType: reference >>> 31,
        referencedSize: reference & 0x7FFFFFFF,
        subsegmentDuration: view.getUint32(offset + 4),
        startsWithSap: (sap >>> 31) === 1,
        sapType: (sap >>> 28) & 7,
        sapDeltaTime: sap & 0x0FFFFFFF,
      })
    }
    return {
      ...fullBox(data),
      references,
      referenceId: view.getUint32(4),
      timescale: view.getUint32(8),
      earliestPresentationTime: view.getUint32(12),
      firstOffset: view.getUint32(16),
    }
  },
  stco(data, view) {
    const entryCount = view.getUint32(4)
    checkTable(view, 8, entryCount, 4)
    const chunkOffsets = []
    for (let index = 0; index < entryCount; index++)
      chunkOffsets.push(view.getUint32(8 + 4 * index))
    return { ...fullBox(data), entryCount, chunkOffsets }
  },
  stsc(data, view) {
    const count = view.getUint32(4)
    checkTable(view, 8, count, 12)
    const sampleToChunks = []
    for (let index = 0; index < count; index++) {
      const offset = 8 + 12 * index
      sampleToChunks.push({
        firstChunk: view.getUint32(offset),
        samplesPerChunk: view.getUint32(offset + 4),
        sampleDescriptionIndex: view.getUint32(offset + 8),
      })
    }
    return { ...fullBox(data), sampleToChunks }
  },
  stsd(data, _view, budget, depth) {
    return { ...fullBox(data), boxes: parseBoxes(data.subarray(8), budget, depth + 1) }
  },
  stsz(data, view) {
    const entries = []
    for (let offset = 12; offset < data.length; offset += 4)
      entries.push(view.getUint32(offset))
    return { ...fullBox(data), sampleSize: view.getUint32(4), entries }
  },
  stts(data, view) {
    const count = view.getUint32(4)
    checkTable(view, 8, count, 8)
    const timeToSamples = []
    for (let index = 0; index < count; index++) {
      const offset = 8 + 8 * index
      timeToSamples.push({ sampleCount: view.getUint32(offset), sampleDelta: view.getUint32(offset + 4) })
    }
    return { ...fullBox(data), timeToSamples }
  },
  tfdt(data) {
    return { ...fullBox(data), baseMediaDecodeTime: (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7] }
  },
  tfhd(data, view) {
    const fields: BoxFields = { ...fullBox(data), trackId: view.getUint32(4) }
    const flags = data[3]
    let offset = 8
    if (flags & 1) {
      fields.baseDataOffset = view.getUint32(offset + 4)
      offset += 8
    }
    const optionalFields = ['sampleDescriptionIndex', null, 'defaultSampleDuration', 'defaultSampleSize', 'defaultSampleFlags']
    for (const [index, name] of optionalFields.entries()) {
      if (name !== null && (flags & (2 << index))) {
        fields[name] = view.getUint32(offset)
        offset += 4
      }
    }
    return fields
  },
  tkhd(data, view) {
    const wide = data[0] === 1
    const fields = wide ? 32 : 20
    return {
      ...fullBox(data),
      ...dateFields(view),
      trackId: view.getUint32(wide ? 20 : 12),
      duration: view.getUint32(fields),
      layer: view.getUint16(fields + 12),
      alternateGroup: view.getUint16(fields + 14),
      volume: view.getUint8(fields + 16) + view.getUint8(fields + 17) / 8,
      width: view.getUint16(fields + 56) + view.getUint16(fields + 58) / 16,
      height: view.getUint16(fields + 60) + view.getUint16(fields + 62) / 16,
      matrix: new Uint32Array(data.subarray(fields + 20, fields + 56)),
    }
  },
  trex(data, view) {
    const flags = sampleFlags(data, 20)
    return {
      ...fullBox(data),
      trackId: view.getUint32(4),
      defaultSampleDescriptionIndex: view.getUint32(8),
      defaultSampleDuration: view.getUint32(12),
      defaultSampleSize: view.getUint32(16),
      sampleDependsOn: flags.dependsOn,
      sampleIsDependedOn: flags.isDependedOn,
      sampleHasRedundancy: flags.hasRedundancy,
      samplePaddingValue: flags.paddingValue,
      sampleIsDifferenceSample: Boolean(flags.isNonSyncSample),
      sampleDegradationPriority: view.getUint16(22),
    }
  },
  trun(data, view, budget) {
    const samples: BoxFields[] = []
    const fields: BoxFields = { ...fullBox(data), samples }
    const count = view.getUint32(4)
    if (count > budget.samples)
      throw new RangeError('Too many MP4 samples')
    budget.samples -= count
    let offset = 8
    function nextWord() {
      const word = view.getUint32(offset)
      offset += 4
      return word
    }
    function nextFlags() {
      if (offset + 4 > data.length)
        throw new RangeError('Truncated sample flags')
      const flags = sampleFlags(data, offset)
      offset += 4
      return flags
    }

    if (data[3] & 1)
      fields.dataOffset = nextWord()
    for (let index = 0; index < count; index++) {
      const sample: BoxFields = {}
      const firstSampleFlags = index === 0 && (data[3] & 4)
      if (firstSampleFlags)
        sample.flags = nextFlags()
      if (data[2] & 1)
        sample.duration = nextWord()
      if (data[2] & 2)
        sample.size = nextWord()
      if (!firstSampleFlags && (data[2] & 4))
        sample.flags = nextFlags()
      if (data[2] & 8)
        sample.compositionTimeOffset = nextWord()
      samples.push(sample)
    }
    return fields
  },
  'url ': fullBox,
  'vmhd': fullBox,
}

function parseBoxes(data: Uint8Array, budget: ParseBudget, depth = 0): Mp4Box[] {
  if (depth > MAX_DEPTH)
    throw new RangeError('Too many nested MP4 boxes')
  const boxes: Mp4Box[] = []
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 0
  while (offset < data.length) {
    if (data.length - offset < 8)
      throw new RangeError('Truncated MP4 header')
    const size = view.getUint32(offset)
    const type = fourCC(data, offset + 4)
    const headerSize = size === 1 ? 16 : 8
    const boxSize = size === 1 ? Number(view.getBigUint64(offset + 8)) : size
    const end = size === 0 ? data.length : offset + boxSize
    if (end > data.length || end < offset + headerSize)
      throw new RangeError('Invalid MP4 box size')
    const contents = data.subarray(offset + headerSize, end)
    const reader = readers[type]
    let fields: BoxFields
    if (CONTAINER_TYPES.has(type))
      fields = { boxes: parseBoxes(contents, budget, depth + 1) }
    else if (reader)
      fields = reader(contents, new DataView(contents.buffer, contents.byteOffset, contents.byteLength), budget, depth)
    else
      fields = { data: contents }
    boxes.push({ ...fields, size, type })
    offset = end
  }
  return boxes
}

export class MP4Demux extends DemuxEvents {
  constructor(private readonly options: DemuxOptions = {}) {
    super()
    this.on('data', data => this.emit(Events.DEMUX_DATA, data))
    this.on('done', source => this.emit(Events.DONE, source))
  }

  get endStream(): this {
    return this
  }

  override push(buffer: ArrayBuffer | Uint8Array) {
    const data = ArrayBuffer.isView(buffer) ? buffer : new Uint8Array(buffer)
    if (this.options.debug)
      console.debug('MP4 data received', { byteLength: data.byteLength })
    let boxes: Mp4Box[]
    try {
      boxes = parseBoxes(data, { samples: MAX_SAMPLES })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      this.emit(Events.ERROR, error)
      return
    }
    this.emit('data', boxes)
  }

  override reset() {
    // MP4 pushes are self-contained.
  }
}
