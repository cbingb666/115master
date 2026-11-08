export interface Mp4PlaybackDetails {
  media: {
    videoCodec?: string
    audioCodec?: string
    width?: number
    height?: number
    duration?: number
    sampleRate?: number
    channels?: number
    averageFramerate?: number
    videoBitrate?: number
    audioBitrate?: number
    keyframeInterval?: number
  }
  streams: { id: number, mediaType: 'Video' | 'Audio', codec?: string, language?: string, channels?: number, sampleRate?: number }[]
  playback: {
    currentTime?: number
    bufferedSeconds?: number
    bufferedRanges?: [number, number][]
    totalFrames?: number
    droppedFrames?: number
    estimatedFramerate?: number
  }
  network: { bytes?: number, durationMs?: number, bytesPerSecond?: number }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}
function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}
function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}
function language(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z]{3}$/.test(value) && value !== 'und' ? value : undefined
}
function tracks(meta: unknown): unknown[] {
  const value = record(record(meta).moov).trak
  return Array.isArray(value) ? value : []
}
function handler(track: unknown): unknown {
  return record(record(record(track).mdia).hdlr).handlerType
}
function table(track: unknown): Record<string, unknown> {
  return record(record(record(record(track).mdia).minf).stbl)
}
function entry(track: unknown): Record<string, unknown> {
  const entries = record(table(track).stsd).entries
  return record(Array.isArray(entries) ? entries[0] : undefined)
}
function codec(track: unknown): string | undefined {
  const item = entry(track)
  return text(record(item.avcC ?? item.hvcC ?? item.av1C ?? item.vvcC ?? item.esds).codec)
}

export function readMp4Metadata(meta: unknown): Pick<Mp4PlaybackDetails, 'media' | 'streams'> {
  const source = record(meta)
  const media: Mp4PlaybackDetails['media'] = {
    videoCodec: text(source.videoCodec),
    audioCodec: text(source.audioCodec),
    width: positive(source.width),
    height: positive(source.height),
    duration: positive(source.duration),
    channels: positive(source.audioChannelCount),
    sampleRate: positive(source.audioSampleRate),
  }
  const streams: Mp4PlaybackDetails['streams'] = []
  let videoFound = false
  let audioFound = false
  for (const track of tracks(meta)) {
    const type = handler(track)
    if ((type !== 'vide' && type !== 'soun') || (type === 'vide' ? videoFound : audioFound))
      continue
    const video = type === 'vide'
    if (video)
      videoFound = true
    else audioFound = true
    const item = entry(track)
    const trackCodec = codec(track)
    if (video) {
      media.videoCodec ??= trackCodec
      media.width ??= positive(item.width)
      media.height ??= positive(item.height)
    }
    else {
      media.audioCodec ??= trackCodec
      media.channels ??= positive(item.channelCount)
      media.sampleRate ??= positive(record(item.esds).sampleRate) ?? positive(item.sampleRate)
    }
    const id = record(record(track).tkhd).trackId
    if (!integer(id) || id === 0)
      continue
    streams.push({
      id,
      mediaType: video ? 'Video' : 'Audio',
      codec: trackCodec ?? (video ? media.videoCodec : media.audioCodec),
      language: language(record(record(record(track).mdia).mdhd).language),
      channels: video ? undefined : media.channels,
      sampleRate: video ? undefined : media.sampleRate,
    })
  }
  return { media, streams }
}

/** Walk compressed tables without expanding samples; every validation step can be scheduled. */
function* trackAverages(track: unknown): Generator<void, { framerate?: number, bitrate?: number, keyframeInterval?: number }> {
  const stbl = table(track)
  const stts = record(stbl.stts)
  const stsz = record(stbl.stsz)
  const timescale = positive(record(record(record(track).mdia).mdhd).timescale)
  const entries = stts.entries
  if (!integer(timescale) || timescale === 0 || !Array.isArray(entries) || !integer(stts.entryCount) || entries.length !== stts.entryCount || !entries.length)
    return {}
  let count = 0
  let ticks = 0
  for (const value of entries) {
    yield
    const run = record(value)
    if (!integer(run.count) || run.count === 0 || !integer(run.delta) || run.delta === 0)
      return {}
    count += run.count
    ticks += run.count * run.delta
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(ticks))
      return {}
  }
  if (!integer(stsz.sampleCount) || stsz.sampleCount !== count || !integer(stsz.sampleSize))
    return {}
  let bytes = 0
  if (stsz.sampleSize > 0) {
    bytes = count * stsz.sampleSize
  }
  else {
    if (!Array.isArray(stsz.entrySizes) || stsz.entrySizes.length !== count)
      return {}
    for (const size of stsz.entrySizes) {
      yield
      if (!integer(size))
        return {}
      bytes += size
      if (!Number.isSafeInteger(bytes))
        return {}
    }
  }
  if (!Number.isSafeInteger(bytes))
    return {}
  const framerate = count / ticks * timescale
  const bitrate = bytes / ticks * timescale * 8
  const result = {
    framerate: Number.isFinite(framerate) ? framerate : undefined,
    bitrate: Number.isFinite(bitrate) ? bitrate : undefined,
    keyframeInterval: undefined as number | undefined,
  }
  let first = 1
  let last = count
  let syncCount = count
  if (stbl.stss !== undefined) {
    const stss = record(stbl.stss)
    const sync = stss.entries
    if (!Array.isArray(sync) || !integer(stss.entryCount) || sync.length !== stss.entryCount)
      return result
    let previous = 0
    for (const sample of sync) {
      yield
      if (!integer(sample) || sample <= previous || sample > count)
        return result
      previous = sample
    }
    syncCount = sync.length
    first = sync[0] as number
    last = sync[sync.length - 1] as number
  }
  if (syncCount < 2)
    return result
  let sampleOffset = 0
  let tickOffset = 0
  let firstTime: number | undefined
  let lastTime: number | undefined
  for (const value of entries) {
    yield
    const run = record(value)
    /** Validated above; do not allocate one timestamp per sample. */
    const runCount = run.count as number
    const delta = run.delta as number
    if (first > sampleOffset && first <= sampleOffset + runCount)
      firstTime = tickOffset + (first - sampleOffset - 1) * delta
    if (last > sampleOffset && last <= sampleOffset + runCount)
      lastTime = tickOffset + (last - sampleOffset - 1) * delta
    sampleOffset += runCount
    tickOffset += runCount * delta
  }
  if (firstTime !== undefined && lastTime !== undefined)
    result.keyframeInterval = (lastTime - firstTime) / timescale / (syncCount - 1)
  return result
}

export function* calculateMp4Averages(meta: unknown): Generator<void, Partial<Mp4PlaybackDetails['media']>> {
  const source = record(meta)
  if (source.isFragmentMP4 || record(source.moov).mvex)
    return {}
  const result: Partial<Mp4PlaybackDetails['media']> = {}
  let videoFound = false
  let audioFound = false
  for (const track of tracks(meta)) {
    yield
    const type = handler(track)
    if (type === 'vide' && !videoFound) {
      videoFound = true
      const value = yield* trackAverages(track)
      result.averageFramerate = value.framerate
      result.videoBitrate = value.bitrate
      result.keyframeInterval = value.keyframeInterval
    }
    else if (type === 'soun' && !audioFound) {
      audioFound = true
      result.audioBitrate = (yield* trackAverages(track)).bitrate
    }
    if (videoFound && audioFound)
      break
  }
  return result
}

export function readMp4Network(downloadInfo: unknown): Mp4PlaybackDetails['network'] {
  if (!Array.isArray(downloadInfo) || !downloadInfo.length)
    return {}
  const last = record(downloadInfo[downloadInfo.length - 1])
  const result: Mp4PlaybackDetails['network'] = {}
  if (integer(last.size))
    result.bytes = last.size
  if (typeof last.startTime !== 'number' || !Number.isFinite(last.startTime) || typeof last.endTime !== 'number' || !Number.isFinite(last.endTime))
    return result
  const durationMs = last.endTime - last.startTime
  if (!Number.isFinite(durationMs) || durationMs <= 0)
    return result
  result.durationMs = durationMs
  if (result.bytes !== undefined) {
    const bytesPerSecond = result.bytes / durationMs * 1000
    if (Number.isFinite(bytesPerSecond))
      result.bytesPerSecond = bytesPerSecond
  }
  return result
}

interface NetworkLoader {
  downloadInfo?: unknown
  vid?: unknown
  on?: (event: string, callback: (data: unknown) => void) => unknown
  off?: (event: string, callback: (data: unknown) => void) => unknown
}

function requestRange(value: unknown): [number, number | ''] | undefined {
  if (!Array.isArray(value) || value.length !== 2 || !integer(value[0]) || (value[1] !== '' && !integer(value[1])))
    return undefined
  return [value[0], value[1]]
}

/** Observe completed transport measurements without retaining responses or changing requests. */
export function observeMp4Network(loader: NetworkLoader): {
  read: () => Mp4PlaybackDetails['network']
  reset: () => void
  dispose: () => void
} {
  let disposed = false
  let sample: { size: number, time: number, range?: [number, number | ''] } | undefined
  const onSpeed = (data: unknown) => {
    if (disposed)
      return
    const value = record(data)
    if (loader.vid !== undefined && value.vid !== loader.vid)
      return
    sample = integer(value.len) && positive(value.time) !== undefined
      ? { size: value.len, time: value.time as number, range: requestRange(value.range) }
      : undefined
  }
  if (loader.on && loader.off)
    loader.on('real_time_speed', onSpeed)
  return {
    read() {
      const result = readMp4Network(loader.downloadInfo)
      if (disposed || result.durationMs !== undefined || !sample || !Array.isArray(loader.downloadInfo))
        return result
      const last = record(loader.downloadInfo[loader.downloadInfo.length - 1])
      const range = requestRange(last.range)
      if (last.size !== sample.size || !range || !sample.range || range[0] !== sample.range[0] || range[1] !== sample.range[1])
        return result
      const bytesPerSecond = sample.size / sample.time * 1000
      return { ...result, durationMs: sample.time, bytesPerSecond: Number.isFinite(bytesPerSecond) ? bytesPerSecond : undefined }
    },
    reset() {
      sample = undefined
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      sample = undefined
      if (loader.on && loader.off)
        loader.off('real_time_speed', onSpeed)
    },
  }
}
