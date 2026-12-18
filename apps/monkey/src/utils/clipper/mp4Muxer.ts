export interface Mp4MuxSample {
  readonly data: Uint8Array
  /** Decode timestamp in track timescale units (rebased near 0). */
  readonly dts: number
  /** Presentation timestamp in track timescale units (rebased near 0). */
  readonly pts: number
  /** Duration in track timescale units (must be >= 1). */
  readonly duration: number
  readonly keyframe?: boolean
}

export interface Mp4AvcTrackConfig {
  readonly kind: 'avc'
  readonly width: number
  readonly height: number
  readonly timescale: number
  readonly sps: readonly Uint8Array[]
  readonly pps: readonly Uint8Array[]
  readonly samples: readonly Mp4MuxSample[]
  /** Presentation media offset in track timescale units, written to elst when non-zero. */
  readonly mediaOffset?: number
  /** Empty lead-in duration in movie timescale (1000 Hz) before media starts. */
  readonly emptyOffsetMs?: number
}

export interface Mp4AacTrackConfig {
  readonly kind: 'aac'
  readonly sampleRate: number
  readonly channelCount: number
  readonly audioObjectType: number
  readonly samplingFrequencyIndex: number
  readonly timescale: number
  readonly samples: readonly Mp4MuxSample[]
  readonly mediaOffset?: number
  readonly emptyOffsetMs?: number
}

export interface Mp4RawStsdTrackConfig {
  readonly kind: 'raw'
  readonly mediaType: 'video' | 'audio'
  readonly width: number
  readonly height: number
  readonly volume: number
  readonly matrix?: Uint8Array
  readonly timescale: number
  readonly rawStsd: Uint8Array
  readonly samples: readonly Mp4MuxSample[]
  readonly mediaOffset?: number
  readonly emptyOffsetMs?: number
}

export type Mp4MuxTrack = Mp4AvcTrackConfig | Mp4AacTrackConfig | Mp4RawStsdTrackConfig

const MOVIE_TIMESCALE = 1000

function createUnityMatrix(): Uint8Array {
  const matrix = new Uint8Array(36)
  matrix[1] = 0x01
  matrix[17] = 0x01
  matrix[32] = 0x40
  return matrix
}

const UNITY_MATRIX = createUnityMatrix()

function ascii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++)
    bytes[i] = text.charCodeAt(i) & 0xFF
  return bytes
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0
  for (const part of parts)
    total += part.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value & 0xFFFF, false)
}

function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value >>> 0, false)
}

function writeInt32(view: DataView, offset: number, value: number) {
  view.setInt32(offset, value | 0, false)
}

function writeUint64(view: DataView, offset: number, value: number) {
  const high = Math.floor(value / 0x100000000)
  const low = value >>> 0
  view.setUint32(offset, high >>> 0, false)
  view.setUint32(offset + 4, low, false)
}

function makeBox(type: string, ...payloads: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let size = 8
  for (const part of payloads)
    size += part.byteLength
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  writeUint32(view, 0, size)
  out.set(ascii(type), 4)
  let offset = 8
  for (const part of payloads) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function makeFullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(4)
  header[0] = version & 0xFF
  header[1] = (flags >> 16) & 0xFF
  header[2] = (flags >> 8) & 0xFF
  header[3] = flags & 0xFF
  return makeBox(type, header, ...payloads)
}

function buildFtyp(hasAvc: boolean): Uint8Array<ArrayBuffer> {
  const brands = hasAvc
    ? ['isom', 'iso2', 'avc1', 'mp41']
    : ['isom', 'iso2', 'mp41']
  const minorVersion = new Uint8Array(4)
  writeUint32(new DataView(minorVersion.buffer), 0, 512)
  return makeBox('ftyp', ascii('isom'), minorVersion, ...brands.map(ascii))
}

function buildMvhd(durationMs: number, nextTrackId: number): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(96)
  const view = new DataView(body.buffer)
  // creation_time (0..4), modification_time (4..8) = 0
  writeUint32(view, 8, MOVIE_TIMESCALE)
  writeUint32(view, 12, Math.max(0, Math.round(durationMs)))
  writeUint32(view, 16, 0x00010000) // rate = 1.0
  writeUint16(view, 20, 0x0100) // volume = 1.0
  body.set(UNITY_MATRIX, 32)
  writeUint32(view, 92, nextTrackId)
  return makeFullBox('mvhd', 0, 0, body)
}

function buildTkhd(params: {
  trackId: number
  durationMs: number
  width: number
  height: number
  volume: number
  matrix?: Uint8Array
}): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(80)
  const view = new DataView(body.buffer)
  writeUint32(view, 8, params.trackId)
  writeUint32(view, 16, Math.max(0, Math.round(params.durationMs)))
  writeUint16(view, 32, params.volume)
  body.set(params.matrix && params.matrix.byteLength === 36 ? params.matrix : UNITY_MATRIX, 36)
  writeUint32(view, 72, Math.round(params.width * 65536))
  writeUint32(view, 76, Math.round(params.height * 65536))
  return makeFullBox('tkhd', 0, 0x000003, body)
}

function buildEdts(durationMs: number, mediaOffset: number, emptyOffsetMs: number): Uint8Array<ArrayBuffer> | undefined {
  const hasEmpty = emptyOffsetMs > 0
  const hasMediaOffset = mediaOffset !== 0
  if (!hasEmpty && !hasMediaOffset)
    return undefined

  const entries: Array<{ segmentDuration: number, mediaTime: number }> = []
  if (hasEmpty)
    entries.push({ segmentDuration: Math.round(emptyOffsetMs), mediaTime: -1 })
  entries.push({
    segmentDuration: Math.max(1, Math.round(durationMs)),
    mediaTime: Math.max(0, Math.round(mediaOffset)),
  })

  const body = new Uint8Array(4 + entries.length * 12)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, entries.length)
  entries.forEach((entry, index) => {
    const base = 4 + index * 12
    writeUint32(view, base, entry.segmentDuration)
    writeInt32(view, base + 4, entry.mediaTime)
    writeUint16(view, base + 8, 1) // media_rate_integer = 1
    writeUint16(view, base + 10, 0) // media_rate_fraction = 0
  })
  return makeBox('edts', makeFullBox('elst', 0, 0, body))
}

function buildMdhd(timescale: number, duration: number): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(20)
  const view = new DataView(body.buffer)
  writeUint32(view, 8, timescale)
  writeUint32(view, 12, Math.max(0, Math.round(duration)))
  writeUint16(view, 16, 0x55C4) // 'und'
  return makeFullBox('mdhd', 0, 0, body)
}

function buildHdlr(mediaType: 'video' | 'audio'): Uint8Array<ArrayBuffer> {
  const handler = mediaType === 'video' ? 'vide' : 'soun'
  const name = mediaType === 'video' ? 'VideoHandler\0' : 'SoundHandler\0'
  const pre = new Uint8Array(20)
  pre.set(ascii(handler), 4)
  return makeFullBox('hdlr', 0, 0, pre, ascii(name))
}

function buildDinf(): Uint8Array<ArrayBuffer> {
  const urlBox = makeFullBox('url ', 0, 1)
  const count = new Uint8Array(4)
  writeUint32(new DataView(count.buffer), 0, 1)
  return makeBox('dinf', makeFullBox('dref', 0, 0, count, urlBox))
}

function buildAvcStsd(config: Mp4AvcTrackConfig): Uint8Array<ArrayBuffer> {
  const spsList = config.sps.filter(item => item.byteLength >= 4)
  const ppsList = config.pps.filter(item => item.byteLength >= 1)
  if (!spsList.length || !ppsList.length)
    throw new Error('H.264 视频轨缺少 SPS 或 PPS 参数集')

  const firstSps = spsList[0]!
  const avcCParts: Uint8Array[] = [
    Uint8Array.of(
      1, // configurationVersion
      firstSps[1]!, // AVCProfileIndication
      firstSps[2]!, // profile_compatibility
      firstSps[3]!, // AVCLevelIndication
      0xFF, // 4-byte NALU length prefix
      0xE0 | (spsList.length & 0x1F),
    ),
  ]
  for (const sps of spsList) {
    const len = new Uint8Array(2)
    writeUint16(new DataView(len.buffer), 0, sps.byteLength)
    avcCParts.push(len, sps)
  }
  avcCParts.push(Uint8Array.of(ppsList.length & 0xFF))
  for (const pps of ppsList) {
    const len = new Uint8Array(2)
    writeUint16(new DataView(len.buffer), 0, pps.byteLength)
    avcCParts.push(len, pps)
  }
  const avcC = makeBox('avcC', ...avcCParts)

  const entry = new Uint8Array(78)
  const view = new DataView(entry.buffer)
  writeUint16(view, 6, 1) // data_reference_index
  writeUint16(view, 24, config.width)
  writeUint16(view, 26, config.height)
  writeUint32(view, 28, 0x00480000) // horizresolution 72 dpi
  writeUint32(view, 32, 0x00480000) // vertresolution 72 dpi
  writeUint16(view, 40, 1) // frame_count
  writeUint16(view, 74, 0x0018) // depth
  writeUint16(view, 76, 0xFFFF) // pre_defined = -1

  const avc1 = makeBox('avc1', entry, avcC)
  const count = new Uint8Array(4)
  writeUint32(new DataView(count.buffer), 0, 1)
  return makeFullBox('stsd', 0, 0, count, avc1)
}

function buildAudioSpecificConfig(objectType: number, samplingFrequencyIndex: number, channelCount: number): Uint8Array {
  const safeObjectType = Math.max(1, Math.min(31, objectType || 2))
  const safeFreqIdx = Math.max(0, Math.min(15, samplingFrequencyIndex))
  const safeChannels = Math.max(1, Math.min(15, channelCount || 2))
  return Uint8Array.of(
    ((safeObjectType << 3) | (safeFreqIdx >> 1)) & 0xFF,
    (((safeFreqIdx & 1) << 7) | (safeChannels << 3)) & 0xFF,
  )
}

function buildAacStsd(config: Mp4AacTrackConfig): Uint8Array<ArrayBuffer> {
  const asc = buildAudioSpecificConfig(config.audioObjectType, config.samplingFrequencyIndex, config.channelCount)
  const decoderSpecific = Uint8Array.of(0x05, asc.byteLength, ...asc)
  const decoderConfig = new Uint8Array(15 + decoderSpecific.byteLength)
  const decView = new DataView(decoderConfig.buffer)
  decoderConfig[0] = 0x04 // DecoderConfigDescrTag
  decoderConfig[1] = 13 + decoderSpecific.byteLength
  decoderConfig[2] = 0x40 // MPEG-4 Audio
  decoderConfig[3] = 0x15 // AudioStream
  // bufferSizeDB = 0 (3 bytes at 4..6)
  writeUint32(decView, 7, 192_000) // maxBitrate
  writeUint32(decView, 11, 128_000) // avgBitrate
  decoderConfig.set(decoderSpecific, 15)

  const slConfig = Uint8Array.of(0x06, 0x01, 0x02)
  const esDescriptor = new Uint8Array(5 + decoderConfig.byteLength + slConfig.byteLength)
  esDescriptor[0] = 0x03 // ES_DescrTag
  esDescriptor[1] = 3 + decoderConfig.byteLength + slConfig.byteLength
  esDescriptor[2] = 0x00 // ES_ID high
  esDescriptor[3] = 0x01 // ES_ID low
  esDescriptor[4] = 0x00 // flags
  esDescriptor.set(decoderConfig, 5)
  esDescriptor.set(slConfig, 5 + decoderConfig.byteLength)

  const esds = makeFullBox('esds', 0, 0, esDescriptor)

  const entry = new Uint8Array(28)
  const view = new DataView(entry.buffer)
  writeUint16(view, 6, 1) // data_reference_index
  writeUint16(view, 16, config.channelCount || 2)
  writeUint16(view, 18, 16) // sampleSize
  writeUint32(view, 24, (config.sampleRate & 0xFFFF) << 16)

  const mp4a = makeBox('mp4a', entry, esds)
  const count = new Uint8Array(4)
  writeUint32(new DataView(count.buffer), 0, 1)
  return makeFullBox('stsd', 0, 0, count, mp4a)
}

function buildStts(samples: readonly Mp4MuxSample[]): Uint8Array<ArrayBuffer> {
  const runs: Array<{ count: number, delta: number }> = []
  for (const sample of samples) {
    const delta = Math.max(1, Math.round(sample.duration))
    const last = runs[runs.length - 1]
    if (last && last.delta === delta)
      last.count++
    else
      runs.push({ count: 1, delta })
  }

  const body = new Uint8Array(4 + runs.length * 8)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, runs.length)
  runs.forEach((run, index) => {
    writeUint32(view, 4 + index * 8, run.count)
    writeUint32(view, 8 + index * 8, run.delta)
  })
  return makeFullBox('stts', 0, 0, body)
}

function buildCtts(samples: readonly Mp4MuxSample[]): Uint8Array<ArrayBuffer> | undefined {
  let hasNonZero = false
  let hasNegative = false
  const runs: Array<{ count: number, offset: number }> = []

  for (const sample of samples) {
    const offset = Math.round(sample.pts - sample.dts)
    if (offset !== 0)
      hasNonZero = true
    if (offset < 0)
      hasNegative = true
    const last = runs[runs.length - 1]
    if (last && last.offset === offset)
      last.count++
    else
      runs.push({ count: 1, offset })
  }

  if (!hasNonZero)
    return undefined

  const body = new Uint8Array(4 + runs.length * 8)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, runs.length)
  runs.forEach((run, index) => {
    writeUint32(view, 4 + index * 8, run.count)
    if (hasNegative)
      writeInt32(view, 8 + index * 8, run.offset)
    else
      writeUint32(view, 8 + index * 8, run.offset)
  })
  return makeFullBox('ctts', hasNegative ? 1 : 0, 0, body)
}

function buildStss(samples: readonly Mp4MuxSample[]): Uint8Array<ArrayBuffer> | undefined {
  const syncIndices: number[] = []
  let allSync = true
  samples.forEach((sample, index) => {
    if (sample.keyframe)
      syncIndices.push(index + 1)
    else
      allSync = false
  })
  if (allSync || !syncIndices.length)
    return undefined

  const body = new Uint8Array(4 + syncIndices.length * 4)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, syncIndices.length)
  syncIndices.forEach((sampleIndex, i) => writeUint32(view, 4 + i * 4, sampleIndex))
  return makeFullBox('stss', 0, 0, body)
}

function buildStsc(sampleCount: number): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(16)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, 1) // entry_count
  writeUint32(view, 4, 1) // first_chunk
  writeUint32(view, 8, sampleCount) // samples_per_chunk
  writeUint32(view, 12, 1) // sample_description_index
  return makeFullBox('stsc', 0, 0, body)
}

function buildStsz(samples: readonly Mp4MuxSample[]): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(8 + samples.length * 4)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, 0) // variable sample_size
  writeUint32(view, 4, samples.length)
  samples.forEach((sample, index) => writeUint32(view, 8 + index * 4, sample.data.byteLength))
  return makeFullBox('stsz', 0, 0, body)
}

function buildChunkOffsetBox(offset: number, use64Bit: boolean): Uint8Array<ArrayBuffer> {
  if (use64Bit) {
    const body = new Uint8Array(12)
    const view = new DataView(body.buffer)
    writeUint32(view, 0, 1)
    writeUint64(view, 4, offset)
    return makeFullBox('co64', 0, 0, body)
  }
  const body = new Uint8Array(8)
  const view = new DataView(body.buffer)
  writeUint32(view, 0, 1)
  writeUint32(view, 4, offset)
  return makeFullBox('stco', 0, 0, body)
}

function buildTrackBox(
  track: Mp4MuxTrack,
  trackId: number,
  chunkOffset: number,
  use64BitOffset: boolean,
): { box: Uint8Array<ArrayBuffer>, presentationDurationMs: number } {
  const mediaType = track.kind === 'avc'
    ? 'video'
    : track.kind === 'aac'
      ? 'audio'
      : track.mediaType

  const totalMediaDuration = track.samples.reduce((sum, sample) => sum + Math.max(1, Math.round(sample.duration)), 0)
  const mediaOffset = Math.max(0, Math.round(track.mediaOffset ?? 0))
  const emptyOffsetMs = Math.max(0, Math.round(track.emptyOffsetMs ?? 0))
  const activeMediaDuration = Math.max(1, totalMediaDuration - mediaOffset)
  const activeDurationMs = Math.max(1, Math.round((activeMediaDuration / track.timescale) * MOVIE_TIMESCALE))
  const presentationDurationMs = emptyOffsetMs + activeDurationMs

  const width = track.kind === 'avc' ? track.width : track.kind === 'raw' && mediaType === 'video' ? track.width : 0
  const height = track.kind === 'avc' ? track.height : track.kind === 'raw' && mediaType === 'video' ? track.height : 0
  const volume = mediaType === 'audio' ? (track.kind === 'raw' ? track.volume : 0x0100) : 0
  const matrix = track.kind === 'raw' ? track.matrix : undefined

  const stsd = track.kind === 'avc'
    ? buildAvcStsd(track)
    : track.kind === 'aac'
      ? buildAacStsd(track)
      : track.rawStsd

  const stblChildren: Uint8Array[] = [
    stsd,
    buildStts(track.samples),
  ]

  if (mediaType === 'video') {
    const ctts = buildCtts(track.samples)
    if (ctts)
      stblChildren.push(ctts)
    const stss = buildStss(track.samples)
    if (stss)
      stblChildren.push(stss)
  }

  stblChildren.push(
    buildStsc(track.samples.length),
    buildStsz(track.samples),
    buildChunkOffsetBox(chunkOffset, use64BitOffset),
  )

  const mediaHeader = mediaType === 'video'
    ? makeFullBox('vmhd', 0, 1, new Uint8Array(8))
    : makeFullBox('smhd', 0, 0, new Uint8Array(4))

  const minf = makeBox('minf', mediaHeader, buildDinf(), makeBox('stbl', ...stblChildren))
  const mdia = makeBox('mdia', buildMdhd(track.timescale, totalMediaDuration), buildHdlr(mediaType), minf)

  const trakChildren: Uint8Array[] = [
    buildTkhd({
      trackId,
      durationMs: presentationDurationMs,
      width,
      height,
      volume,
      matrix,
    }),
  ]
  const edts = buildEdts(activeDurationMs, mediaOffset, emptyOffsetMs)
  if (edts)
    trakChildren.push(edts)
  trakChildren.push(mdia)

  return {
    box: makeBox('trak', ...trakChildren),
    presentationDurationMs,
  }
}

/** 将音视频样本封装为 fast-start (`ftyp` + `moov` + `mdat`) 标准 MP4。 */
export function muxMp4(tracks: readonly Mp4MuxTrack[]): Uint8Array<ArrayBuffer> {
  const validTracks = tracks.filter(track => track.samples.length > 0)
  if (!validTracks.length)
    throw new Error('MP4 封装至少需要包含 1 条有效轨道')

  const hasAvc = validTracks.some(track => track.kind === 'avc')
  const ftyp = buildFtyp(hasAvc)

  let mdatPayloadSize = 0
  const trackRelativeOffsets: number[] = []
  for (const track of validTracks) {
    trackRelativeOffsets.push(mdatPayloadSize)
    for (const sample of track.samples)
      mdatPayloadSize += sample.data.byteLength
  }

  const buildMoov = (baseDataOffset: number, use64BitOffset: boolean) => {
    const built = validTracks.map((track, index) =>
      buildTrackBox(track, index + 1, baseDataOffset + trackRelativeOffsets[index]!, use64BitOffset),
    )
    const movieDurationMs = Math.max(...built.map(item => item.presentationDurationMs), 1)
    return makeBox('moov', buildMvhd(movieDurationMs, validTracks.length + 1), ...built.map(item => item.box))
  }

  /** 两遍构建确保 `stco`/`co64` 指向精确的 `mdat` 偏移。 */
  let use64Bit = false
  let moov = buildMoov(0, use64Bit)
  const useLargeMdat = mdatPayloadSize + 8 > 0xFFFFFFFF
  const mdatHeaderSize = useLargeMdat ? 16 : 8
  let mdatDataStart = ftyp.byteLength + moov.byteLength + mdatHeaderSize

  if (mdatDataStart + mdatPayloadSize > 0xFFFFFFFF) {
    use64Bit = true
    moov = buildMoov(0, use64Bit)
    mdatDataStart = ftyp.byteLength + moov.byteLength + mdatHeaderSize
  }

  moov = buildMoov(mdatDataStart, use64Bit)
  const finalMdatStart = ftyp.byteLength + moov.byteLength + mdatHeaderSize
  if (finalMdatStart !== mdatDataStart)
    moov = buildMoov(finalMdatStart, use64Bit)

  const mdatHeader = new Uint8Array(mdatHeaderSize)
  const mdatView = new DataView(mdatHeader.buffer)
  if (useLargeMdat) {
    writeUint32(mdatView, 0, 1)
    mdatHeader.set(ascii('mdat'), 4)
    writeUint64(mdatView, 8, mdatPayloadSize + 16)
  }
  else {
    writeUint32(mdatView, 0, mdatPayloadSize + 8)
    mdatHeader.set(ascii('mdat'), 4)
  }

  const parts: Uint8Array[] = [ftyp, moov, mdatHeader]
  for (const track of validTracks) {
    for (const sample of track.samples)
      parts.push(sample.data)
  }
  return concatBytes(parts)
}
