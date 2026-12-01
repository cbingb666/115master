import type { AACFrameVector } from './adts.js'
import type { NALU } from './avc.js'
import type { AVCFrame, GOP, GOPVector, ProgramTracks, TSPacket } from './tracks.js'
import type { TransportStream } from './transport.js'
import { AdtsStream, audioConfig } from './adts.js'
import { hasFrameMetadata } from './avc-nalu.js'
import { getAVCConfig, NaluTypes, parseNalu } from './avc.js'
import { DemuxEvents } from './events.js'
import { packetBytes, StreamTypes } from './tracks.js'

export interface PESStreamEmitData {
  pid: number
  stream_type: StreamTypes
  pes: {
    PTS: number
    DTS: number
    data_byte: Uint8Array
  }
}

export class PesStage extends DemuxEvents {
  constructor(
    private readonly transport: TransportStream,
    private readonly ignoredPackets: WeakSet<TSPacket>,
  ) {
    super()
  }

  push(packet: TSPacket) {
    if (packet.has_payload && !this.ignoredPackets.has(packet))
      this.transport.pushPesPayload(packet.PID, packet.payload_unit_start_indicator === 1, packet.payload, packet[packetBytes])
  }

  flush() {
    this.transport.flushPes()
    this.emit('done')
  }

  reset() {
    this.transport.resetPes()
    super.reset()
  }
}

interface CodecData {
  pts: number
  dts: number
  payload: Uint8Array
  naluSizeLength?: number
}

class AvcCodec extends DemuxEvents {
  private previousNalu?: NALU
  private previousZeros = 0

  push({ pts, dts, payload, naluSizeLength }: CodecData) {
    if (naluSizeLength && Number.isInteger(naluSizeLength) && naluSizeLength >= 1 && naluSizeLength <= 4) {
      for (let offset = 0; offset + naluSizeLength <= payload.length;) {
        let size = 0
        for (let i = 0; i < naluSizeLength; i++)
          size = size * 256 + payload[offset + i]
        offset += naluSizeLength
        const end = Math.min(offset + size, payload.length)
        this.readNalu(payload.subarray(offset, end), pts, dts)
        offset = end
      }
    }
    else {
      this.readAnnexB(payload, pts, dts)
    }
    this.emit('done')
  }

  reset() {
    this.previousNalu = undefined
    this.previousZeros = 0
  }

  private readAnnexB(payload: Uint8Array, pts: number, dts: number) {
    let start = -1
    let trailing = payload.length
    while (trailing > 0 && payload[trailing - 1] === 0)
      trailing--
    const zeros = payload.length - trailing
    const end = zeros >= 3 ? trailing : payload.length

    for (let marker = payload.indexOf(1); marker !== -1; marker = payload.indexOf(1, marker + 1)) {
      let prefix = marker
      const previous = Math.max(start, marker - 3, 0)
      while (prefix > previous && payload[prefix - 1] === 0)
        prefix--
      const prefixZeros = marker - prefix
      const split = prefix === 0 && prefixZeros + this.previousZeros >= 2
      if (prefixZeros < 2 && !split)
        continue
      if (start >= 0)
        this.readNalu(payload.subarray(start, prefix), pts, dts)
      else
        this.appendPrevious(payload.subarray(0, prefix), split)
      start = marker + 1
    }

    if (start >= 0)
      this.readNalu(payload.subarray(start, end), pts, dts)
    else
      this.appendPrevious(payload.subarray(0, end), false)
    this.previousZeros = zeros
  }

  private appendPrevious(bytes: Uint8Array, split: boolean) {
    const nalu = this.previousNalu
    if (!nalu)
      return
    const previous = split && this.previousZeros < 3
      ? nalu.rawData.subarray(0, nalu.rawData.length - this.previousZeros)
      : nalu.rawData
    if (!bytes.length) {
      nalu.rawData = previous
      return
    }
    const data = new Uint8Array(previous.length + bytes.length)
    data.set(previous)
    data.set(bytes, previous.length)
    nalu.rawData = data
  }

  private readNalu(bytes: Uint8Array, pts: number, dts: number) {
    if (!bytes.length)
      return
    this.previousNalu = parseNalu(bytes, pts, dts)
    this.emit('nalu', this.previousNalu)
  }
}

class AvcStage extends DemuxEvents {
  codec = new AvcCodec()
  private trackId?: number
  private current: AVCFrame = []
  private previous?: AVCFrame
  private gop: GOP = []

  constructor(private readonly psi: ProgramTracks, private readonly debug: (message: string) => void) {
    super()
    this.codec.on('nalu', (nalu: NALU) => this.readNalu(nalu))
  }

  push({ pid, stream_type: type, pes }: PESStreamEmitData) {
    if (type === StreamTypes.H264 || type === StreamTypes.HEVC) {
      this.trackId = pid
      this.codec.push({ pts: pes.PTS, dts: pes.DTS, payload: pes.data_byte })
    }
  }

  flush() {
    if (this.current.length) {
      if (this.previous && (!this.current.duration || this.current.duration <= 0))
        this.current.duration = this.previous.duration || 0
      this.gop.push(this.current)
      this.current = []
    }
    if (this.gop.length)
      this.emitGroup()
  }

  reset() {
    this.codec.reset()
    this.current = []
    this.previous = undefined
    this.gop = []
  }

  private readNalu(nalu: NALU) {
    const track = this.trackId === undefined ? null : this.psi.lookup(this.trackId)
    if (track && nalu.sps) {
      const sps = nalu.sps
      Object.assign(track, getAVCConfig(sps), {
        width: sps.width,
        height: sps.height,
        pixelRatio: sps.pixelRatio,
        profileIdc: sps.profile_idc,
        profileCompatibility: sps.profile_compatibility,
        levelIdc: sps.level_idc,
        sps: [nalu.rawData],
      })
    }
    if (track && nalu.unit_type === NaluTypes.PPS)
      track.pps = [nalu.rawData]

    this.emit('nalu', nalu)
    const frame = this.current
    const dts = nalu.dts ?? Number.NaN
    if (nalu.unit_type === NaluTypes.AUD) {
      if (frame.length) {
        frame.duration = dts - (frame.dts ?? Number.NaN)
        if (frame.keyframe && this.gop.length) {
          this.gop.trackId = this.trackId
          this.emitGroup()
        }
        if (frame.keyframe || this.gop.length)
          this.gop.push(frame)
        else
          this.debug('h264 codec drop frame')
      }
      this.emit('frame', frame)
      this.previous = frame
      this.current = Object.assign([], {
        keyframe: false,
        byteLength: 0,
        naluCount: 0,
        pts: (nalu.pts ?? Number.NaN) / 90000,
        dts: dts / 90000,
      })
    }
    else if (hasFrameMetadata(nalu)) {
      if (nalu.unit_type === NaluTypes.IDR_SLICE)
        frame.keyframe = true
      frame.byteLength = (frame.byteLength ?? Number.NaN) + nalu.rawData.length
      frame.naluCount = (frame.naluCount ?? Number.NaN) + 1
      frame.push(nalu)
    }
    this.current.duration = dts - (this.current.dts ?? Number.NaN)
  }

  private emitGroup() {
    const gop = this.gop
    this.gop = []
    let duration = 0
    let byteLength = 0
    let naluCount = 0
    for (const frame of gop) {
      duration += frame.duration ?? Number.NaN
      byteLength += frame.byteLength ?? Number.NaN
      naluCount += frame.naluCount ?? Number.NaN
    }
    Object.assign(gop, { duration, byteLength, naluCount })
    this.emit('data', Object.assign([gop], {
      type: 'video',
      trackId: this.trackId,
      firstPTS: gop[0].pts,
      firstDTS: gop[0].dts,
      frameLength: gop.length,
      duration,
      byteLength,
      naluCount,
    }))
    this.emit('done')
  }
}

class AdtsStage extends DemuxEvents {
  private codec = new AdtsStream()
  private trackId?: number

  constructor(private readonly psi: ProgramTracks) {
    super()
  }

  push({ pid, stream_type: type, pes }: PESStreamEmitData) {
    if (type === StreamTypes.ADTS) {
      this.trackId = pid
      this.codec.push(pes.data_byte, pes.PTS, pes.DTS)
    }
  }

  flush() {
    const id = this.trackId
    if (id === undefined)
      return
    const frames = this.codec.take(id)
    if (!frames)
      return
    const track = this.psi.lookup(id)
    const frame = frames[0]
    if (track) {
      Object.assign(track, audioConfig(frame), {
        sampleRate: frame.sampleRate,
        inputTimeScale: track.inputTimeScale || track.timescale,
        timescale: frame.sampleRate,
        channelCount: frame.channelCount,
        isAAC: true,
      })
    }
    this.emit('data', frames)
    this.emit('done')
  }

  reset() {
    this.trackId = undefined
    this.codec = new AdtsStream()
  }
}

type TrackGroup = GOPVector | AACFrameVector

export class ElementaryStage extends DemuxEvents {
  avcStream: AvcStage
  adtsStream: AdtsStage
  streams: [AdtsStage, AvcStage]
  tracks: TrackGroup[] = []

  constructor(
    psi: ProgramTracks,
    private readonly codecEnabled: boolean,
    private readonly stubTime: () => number | undefined,
    private readonly debug: (message: string) => void,
  ) {
    super()
    this.avcStream = new AvcStage(psi, debug)
    this.adtsStream = new AdtsStage(psi)
    this.streams = [this.adtsStream, this.avcStream]
    if (codecEnabled) {
      this.avcStream.on('data', (group: GOPVector) => {
        if (this.publish(group))
          this.adtsStream.flush()
      })
      this.adtsStream.on('data', (group: AACFrameVector) => this.publish(group))
    }
  }

  push(data: PESStreamEmitData) {
    if (!this.codecEnabled)
      this.emit('data', data)
    else if (data.stream_type === StreamTypes.H264 || data.stream_type === StreamTypes.HEVC)
      this.avcStream.push(data)
    else if (data.stream_type === StreamTypes.ADTS)
      this.adtsStream.push(data)
    else
      this.debug(`ts elementary encounter unknown stream type ${data.stream_type}`)
  }

  flush() {
    const tracksAtFlush = this.tracks
    for (const stream of this.streams)
      stream.flush()
    // The public stream repeats the first group produced while flushing.
    if (tracksAtFlush.length)
      this.emit('data', tracksAtFlush)
    this.emit('done')
    tracksAtFlush.length = 0
  }

  reset() {
    this.tracks = []
    for (const stream of this.streams)
      stream.reset()
    super.reset()
  }

  private publish(group: TrackGroup) {
    const stubTime = this.stubTime()
    const end = ((group.firstPTS ?? Number.NaN) + (group.duration ?? Number.NaN)) / 90000
    if (typeof stubTime === 'number' && end < stubTime) {
      this.debug(`drop ${group.type}, start/end/stubTime(${group.firstPTS}/${end}/${stubTime})`)
      return false
    }
    this.tracks.push(group)
    this.emit('data', this.tracks)
    this.tracks = []
    return true
  }
}

export class ComplexStage extends DemuxEvents {
  constructor(private readonly psi: ProgramTracks) {
    super()
  }

  push(groups: TrackGroup[] | PESStreamEmitData) {
    if (!Array.isArray(groups))
      return
    for (const group of groups) {
      const id = group.trackId
      const track = id === undefined ? null : this.psi.lookup(id)
      if (!track)
        continue
      if (group.type === 'video' && Array.isArray(group[0])) {
        const frame = group[0][0]
        Object.assign(track, {
          type: 'video',
          gops: group,
          firstDTS: frame.dts,
          firstPTS: frame.pts,
          duration: Infinity,
        })
        this.emit('data', { videoTrack: track })
      }
      else if (group.type === 'audio' && group[0] && 'data' in group[0]) {
        Object.assign(track, {
          type: 'audio',
          frames: group,
          firstDTS: group[0].dts,
          firstPTS: group[0].dts,
          duration: Infinity,
        })
        this.emit('data', { audioTrack: track })
      }
    }
  }

  flush() {
    this.emit('done')
  }

  reset() {}
}
