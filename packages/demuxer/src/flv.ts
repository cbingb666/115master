import type { NALU } from './avc-nalu.js'
import type { DemuxOptions, PushOptions } from './events.js'
import { sampleRates } from './adts.js'
import { parseNalu } from './avc-nalu.js'
import { DemuxEvents, Events } from './events.js'
import { readScriptTag } from './flv-amf.js'

const HEADER_SIZE = 9
const TAG_HEADER_SIZE = 11
const PREVIOUS_TAG_SIZE = 4
const EMPTY = new Uint8Array(0)

enum Stage {
  Header = 0,
  Body = 1,
}

enum TagType {
  Audio = 8,
  Video = 9,
  Script = 18,
}

enum FlvError {
  InvalidTag = 2,
  InvalidSignature = 3,
  NonAdjacentData = 4,
}

function uint24(data: Uint8Array, offset: number) {
  return (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2]
}

function join(a: Uint8Array, b: Uint8Array) {
  const data = new Uint8Array(a.length + b.length)
  data.set(a)
  data.set(b, a.length)
  return data
}

class TagBuffer {
  private bytes = EMPTY
  private start = 0
  private end = 0

  get length() {
    return this.end - this.start
  }

  get dataLength() {
    return uint24(this.bytes, this.start + 1)
  }

  append(data: Uint8Array) {
    if (this.end + data.length > this.bytes.length) {
      if (this.start >= this.bytes.length / 2 && this.length + data.length <= this.bytes.length) {
        this.bytes.copyWithin(0, this.start, this.end)
      }
      else {
        const storage = new Uint8Array(Math.max(this.length + data.length, 128, this.bytes.length * 2))
        storage.set(this.bytes.subarray(this.start, this.end))
        this.bytes = storage
      }
      this.end = this.length
      this.start = 0
    }
    this.bytes.set(data, this.end)
    this.end += data.length
  }

  take(size: number) {
    const bytes = this.bytes.slice(this.start, this.start + size)
    this.skip(size)
    return bytes
  }

  skip(size: number) {
    this.start += size
    if (this.start === this.end)
      this.start = this.end = 0
  }

  clear() {
    this.bytes = EMPTY
    this.start = this.end = 0
  }
}

function readAACConfig(data: Uint8Array) {
  const samplingFrequencyIndex = ((data[0] & 7) << 1) | (data[1] >>> 7)
  return {
    audioObjectType: data[0] >>> 3,
    samplingFrequencyIndex,
    channelConfiguration: (data[1] >>> 3) & 15,
    sampleCount: 1024,
    sampleRate: sampleRates[samplingFrequencyIndex],
  }
}

function readAVCConfig(data: Uint8Array) {
  let offset = 6
  function parameterSets(count: number) {
    const sets: Uint8Array[] = []
    for (let index = 0; index < count; index++) {
      const size = (data[offset] << 8) | data[offset + 1]
      offset += 2
      sets.push(data.subarray(offset, offset + size))
      offset += size
    }
    return sets
  }

  return {
    version: data[0],
    profile: data[1],
    profileCompatibility: data[2],
    level: data[3],
    naluSizeLength: (data[4] & 3) + 1,
    spsNalus: parameterSets(data[5] & 31),
    ppsNalus: parameterSets(data[offset++]),
  }
}

function aacPacket(data: Uint8Array, timestamp: number) {
  const aacPacketType = data[1]
  const payload = data.subarray(2)
  return {
    dts: timestamp,
    pts: timestamp,
    aacPacketType,
    payload,
    audioSpecificConfig: aacPacketType === 0 ? readAACConfig(payload) : undefined,
  }
}

function opusPacket(data: Uint8Array, timestamp: number) {
  return { dts: timestamp, pts: timestamp, packetType: data[1], payload: data.subarray(2) }
}

function avccNalus(data: Uint8Array, lengthSize: number, pts: number, dts: number) {
  const nalus: NALU[] = []
  let offset = 0
  while (offset + lengthSize <= data.length) {
    let size = 0
    for (let index = 0; index < lengthSize; index++)
      size = size * 256 + (data[offset + index] ?? 0)
    offset += lengthSize
    const end = offset + size
    if (!size || end > data.length)
      break
    nalus.push(parseNalu(data.subarray(offset, end), pts, dts))
    offset = end
  }
  return nalus
}

class AnnexBPackets {
  private lastNalu: NALU | undefined
  private lastZeros = 0

  decode(data: Uint8Array, pts: number, dts: number) {
    const nalus: NALU[] = []
    let end = data.length
    while (end > 0 && data[end - 1] === 0)
      end--
    if (data.length - end < 3)
      end = data.length

    let start = -1
    let zeros = 0
    for (let offset = 0; offset < end; offset++) {
      const byte = data[offset]
      if (byte === 0) {
        zeros = Math.min(zeros + 1, 3)
        continue
      }
      if (byte === 1 && zeros >= 2) {
        const prefix = offset - zeros
        if (start >= 0) {
          nalus.push(parseNalu(data.subarray(start, prefix), pts, dts))
        }
        else if (this.lastNalu) {
          if (this.lastZeros && offset < 4 - this.lastZeros)
            this.lastNalu.rawData = this.lastNalu.rawData.subarray(0, -this.lastZeros)
          if (prefix > 0)
            this.lastNalu.rawData = join(this.lastNalu.rawData, data.subarray(0, prefix))
        }
        start = offset + 1
      }
      zeros = 0
    }
    if (start >= 0 && start < end)
      nalus.push(parseNalu(data.subarray(start, end), pts, dts))
    this.lastNalu = nalus[nalus.length - 1] ?? this.lastNalu
    this.lastZeros = zeros
    return nalus
  }

  clear() {
    this.lastNalu = undefined
    this.lastZeros = 0
  }
}

class FlvStream extends DemuxEvents {
  stage = Stage.Header
  pos = 0
  version: number | undefined
  hasAudio: boolean | undefined
  hasVideo: boolean | undefined
  keyframeTimes: number[] | undefined
  keyframeFilePositions: number[] | undefined
  decoderConfigurationRecord: ReturnType<typeof readAVCConfig> | undefined
  audioSpecificConfig: ReturnType<typeof readAACConfig> | undefined
}

export class FLVDemux extends DemuxEvents {
  private readonly stream = new FlvStream()
  private readonly tags = new TagBuffer()
  private readonly annexB = new AnnexBPackets()
  private prefix: Uint8Array = EMPTY
  private dataOffset = HEADER_SIZE
  private skipBytes = 0
  private nextOffset = 0

  constructor(private readonly options: DemuxOptions = {}) {
    super()
    this.on('data', (data) => {
      if (data instanceof Uint8Array)
        this.readBody(data)
    })
    this.stream.on('data', data => this.emit(Events.DEMUX_DATA, data))
    this.stream.on('done', source => this.emit(Events.DONE, source))
  }

  get endStream() {
    return this.stream
  }

  override push(buffer: ArrayBuffer | Uint8Array, conf: PushOptions = {}) {
    const data = ArrayBuffer.isView(buffer) ? buffer : new Uint8Array(buffer)
    this.options.config = conf
    const { offsetPos } = conf
    if (this.options.debug)
      console.debug('FLV data received', { byteLength: data.byteLength, offsetPos: offsetPos ?? this.nextOffset })
    if (typeof offsetPos === 'number' && !Number.isNaN(offsetPos) && offsetPos !== this.nextOffset) {
      this.emit(Events.ERROR, FlvError.NonAdjacentData)
      this.prefix = EMPTY
      this.tags.clear()
      this.annexB.clear()
      this.nextOffset = this.stream.pos = offsetPos
      this.stream.stage = offsetPos < HEADER_SIZE ? Stage.Header : Stage.Body
      this.skipBytes = Math.max(0, this.dataOffset + PREVIOUS_TAG_SIZE - offsetPos)
    }
    this.nextOffset += data.length

    let body = this.prefix.length ? join(this.prefix, data) : data
    this.prefix = EMPTY
    if (this.stream.stage === Stage.Header) {
      if (body.length < HEADER_SIZE) {
        this.prefix = Uint8Array.from(body)
        return
      }

      const valid = this.readHeader(body.subarray(0, HEADER_SIZE))
      body = body.subarray(HEADER_SIZE)
      if (!valid) {
        this.prefix = Uint8Array.from(body)
        return
      }
    }

    if (body.length) {
      this.emit('data', Uint8Array.from(body))
      this.stream.pos += body.length
    }
  }

  override reset() {
    // The FLV facade retains state across calls to reset.
  }

  override destroy() {
    this.prefix = EMPTY
    this.tags.clear()
    this.annexB.clear()
    this.stream.destroy()
    super.destroy()
  }

  private readHeader(data: Uint8Array) {
    const signature = String.fromCharCode(data[0], data[1], data[2])
    if (signature !== 'FLV') {
      this.emit(Events.ERROR, FlvError.InvalidSignature)
      return false
    }

    const offset = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(5)
    this.stream.emit('data', {
      type: 'head',
      signature,
      version: data[3],
      hasAudio: (data[4] & 4) !== 0,
      hasVideo: (data[4] & 1) !== 0,
      offset,
    })
    this.dataOffset = Math.max(HEADER_SIZE, offset)
    this.skipBytes = this.dataOffset + PREVIOUS_TAG_SIZE - HEADER_SIZE
    this.stream.stage = Stage.Body
    this.stream.pos = HEADER_SIZE
    return true
  }

  private readBody(bytes: Uint8Array) {
    this.tags.append(bytes)
    if (this.skipBytes) {
      const skipped = Math.min(this.skipBytes, this.tags.length)
      this.tags.skip(skipped)
      this.skipBytes -= skipped
      this.stream.pos += skipped
    }
    while (this.tags.length >= 4) {
      const dataLength = this.tags.dataLength
      const tagLength = TAG_HEADER_SIZE + dataLength
      const totalLength = tagLength + PREVIOUS_TAG_SIZE
      if (this.tags.length < totalLength)
        return

      const tag = this.tags.take(totalLength)
      const kind = tag[0]
      const previousSize = new DataView(tag.buffer, tag.byteOffset, tag.byteLength).getUint32(tagLength)
      if (previousSize !== tagLength || (kind !== TagType.Audio && kind !== TagType.Video && kind !== TagType.Script)) {
        this.tags.clear()
        this.emit(Events.ERROR, FlvError.InvalidTag)
        return
      }

      const timestamp = (tag[7] << 24) | uint24(tag, 4)
      const data = tag.subarray(TAG_HEADER_SIZE, tagLength)
      let fields
      try {
        fields = kind === TagType.Script ? readScriptTag(data) : kind === TagType.Video ? this.readVideo(data, timestamp) : this.readAudio(data, timestamp)
      }
      catch (error) {
        if (!(error instanceof RangeError))
          throw error
        this.emit(Events.ERROR, FlvError.InvalidTag)
        continue
      }
      this.stream.emit('data', { type: 'tag', tagType: kind, ...fields })
      // The legacy position includes received body bytes and completed tag bytes.
      this.stream.pos += totalLength
    }
  }

  private readAudio(data: Uint8Array, timestamp: number) {
    const soundFormat = data[0] >>> 4
    let soundData: ReturnType<typeof aacPacket> | ReturnType<typeof opusPacket> | null | undefined
    switch (soundFormat) {
      case 7:
      case 8:
        soundData = null
        break
      case 10:
        soundData = aacPacket(data, timestamp)
        if (soundData.audioSpecificConfig)
          this.stream.audioSpecificConfig = soundData.audioSpecificConfig
        break
      case 13:
        soundData = opusPacket(data, timestamp)
        break
    }
    return {
      timestamp,
      soundFormat,
      soundRate: (data[0] >>> 2) & 3,
      sampleSize: data[0] & 2 ? 16 : 8,
      soundType: data[0] & 1,
      soundData,
    }
  }

  private readVideo(data: Uint8Array, timestamp: number) {
    const frameType = data[0] >>> 4
    const codecId = data[0] & 15
    return {
      timestamp,
      frameType,
      isKeyframe: frameType === 1,
      codecId,
      videoData: codecId === 7 ? this.readAVCPacket(data, timestamp) : undefined,
    }
  }

  private readAVCPacket(data: Uint8Array, timestamp: number) {
    const avcPacketType = data[1]
    const cts = avcPacketType === 1 ? (uint24(data, 2) << 8) >> 8 : 0
    const pts = timestamp + cts
    const payload = data.subarray(5)
    let decoderConfigurationRecord: ReturnType<typeof readAVCConfig> | undefined
    let naluList: NALU[] | undefined
    if (avcPacketType === 0) {
      decoderConfigurationRecord = readAVCConfig(payload)
      this.stream.decoderConfigurationRecord = decoderConfigurationRecord
    }
    else if (this.options.decodeCodec) {
      const lengthSize = this.stream.decoderConfigurationRecord?.naluSizeLength
      naluList = lengthSize ? avccNalus(payload, lengthSize, pts, timestamp) : this.annexB.decode(payload, pts, timestamp)
    }
    return { avcPacketType, decoderConfigurationRecord, cts, pts, dts: timestamp, payload, naluList, avcCodec: undefined }
  }
}
