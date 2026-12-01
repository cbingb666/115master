import type { AACFrameVector } from './adts.js'
import type { FrameNalu } from './avc-nalu.js'
import type { TransportStream } from './transport.js'

export enum StreamTypes {
  H264 = 27,
  HEVC = 36,
  ADTS = 15,
  METADATA = 21,
}

interface GroupMetadata {
  trackId?: number
  duration?: number
  byteLength?: number
  naluCount?: number
}

export type AVCFrame = FrameNalu[] & {
  keyframe?: boolean
  duration?: number
  dts?: number
  pts?: number
  byteLength?: number
  naluCount?: number
}
export type GOP = AVCFrame[] & GroupMetadata
export type GOPVector = GOP[] & GroupMetadata & {
  type?: string
  frameLength?: number
  firstDTS?: number
  firstPTS?: number
}

export interface Track {
  id: number
  stream_type: StreamTypes
  type: 'video' | 'audio' | 'caption'
  duration: number
  sps: Uint8Array[]
  pps: Uint8Array[]
  vps: Uint8Array[]
  pixelRatio?: [number, number]
  timescale: number
  width?: number
  height?: number
  firstPTS: number
  firstDTS: number
  gops: GOPVector
  frames: AACFrameVector
  codec: string
  realCodec?: string
  profileIdc?: number
  profileCompatibility?: number
  levelIdc?: number
  inputTimeScale?: number
  isAAC?: boolean
  sampleRate?: number
  channelCount?: number

  config?: any
}

type TrackFields = Pick<Track, 'id' | 'stream_type' | 'duration' | 'sps' | 'pps' | 'timescale'> & Partial<Track>

export const packetBytes = Symbol('packetBytes')

export class TSPacket {
  sync_byte: number
  payload_unit_start_indicator: number
  PID: number
  afc: number
  has_payload: number
  has_adaptation: number
  payload: Uint8Array
  readonly [packetBytes]?: Uint8Array

  constructor(bytes: Uint8Array, offset: number) {
    this.sync_byte = bytes[offset]
    this.payload_unit_start_indicator = (bytes[offset + 1] >> 6) & 1
    this.PID = ((bytes[offset + 1] & 31) << 8) | bytes[offset + 2]
    this.afc = (bytes[offset + 3] >> 4) & 3
    this.has_payload = this.afc & 1
    this.has_adaptation = this.afc & 2
    const start = offset + (this.has_adaptation ? 5 + bytes[offset + 4] : 4)
    const raw = bytes.slice(offset, offset + 188)
    this[packetBytes] = raw
    this.payload = raw.subarray(start - offset)
  }

  valid() {
    return this.sync_byte === 0x47 && this.has_payload === 1
  }
}

export class ProgramTracks {
  readonly tracks: TrackFields[] = []

  constructor(private readonly transport: TransportStream) {}

  get currentProgramPID() {
    return this.transport.currentProgramPID
  }

  findTrack(id: number): Track {
    // The legacy declaration is non-nullable and omits the intermediate PSI track shape.
    return this.lookup(id) as Track
  }

  lookup(id: number) {
    return this.tracks.find(track => track.id === id) ?? null
  }

  parse(packet: TSPacket) {
    this.transport.pushPsiPayload(packet.PID, packet.payload, packet.payload_unit_start_indicator === 1)
  }

  reset() {
    this.transport.reset()
  }

  add(id: number, streamType: number) {
    this.tracks.push({
      id,
      stream_type: streamType,
      duration: 0,
      sps: [],
      pps: [],
      pixelRatio: [1, 1],
      timescale: 90000,
      width: 0,
      height: 0,
    })
  }

  remove(id: number) {
    const index = this.tracks.findIndex(track => track.id === id)
    if (index !== -1)
      this.tracks.splice(index, 1)
  }
}
