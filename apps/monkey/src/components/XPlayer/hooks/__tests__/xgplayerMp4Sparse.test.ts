// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import MP4Plugin from 'xgplayer-mp4'

import { MP4Parser } from 'xgplayer-transmuxer'

type ByteRange = [number, number | string]
interface Segment {
  index: number
  startTime: number
  endTime: number
  range: ByteRange
  frames: { index: number }[]
}
interface Response {
  data: Uint8Array
  options: { range: ByteRange }
  state: boolean
  audioData?: Uint8Array
  audioDataStart?: number
}
interface LoaderBoundary {
  videoSegments: Segment[]
  audioSegments: Segment[]
  meta: { isFragmentMP4?: boolean }
  _currentSegmentIndex: number
  _loader: { load: (url: string, options: { range: ByteRange }) => Promise<Response | undefined> }
  cache: { get: (key: string) => Uint8Array | undefined | Promise<Uint8Array | undefined> }
  loadData: (range: ByteRange) => Promise<Response | undefined>
  loadNextSegment: () => Promise<Response | undefined>
  loadCacheMeta: (meta: { moov: object }, segmentIndex: number) => void
  cancel: () => Promise<void>
}

const instances: InstanceType<typeof MP4Plugin.MP4>[] = []
afterEach(async () => {
  for (const instance of instances.splice(0)) await instance.destroy()
  vi.restoreAllMocks()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function segment(range: ByteRange): Segment {
  return { index: 0, startTime: 0, endTime: 5, range, frames: [{ index: 0 }] }
}

function response(range: ByteRange, value = 1): Response {
  return { data: Uint8Array.of(value), options: { range }, state: true }
}

it.each(['ipcm', 'fpcm', 'lpcm', 'sowt', 'twos', 'raw ', 'in24', 'in32', 'fl32', 'fl64'])('rejects %s audio before expanding its per-sample index', (type) => {
  const { loader } = setup()
  const expand = vi.fn(() => {
    throw new Error('PCM sample expansion started')
  })
  const stbl = {
    stsd: { entries: [{ type }] },
    // A synthetic multi-hour PCM track must never allocate one object per sample.
    stsz: { sampleSize: 4, sampleCount: 400_000_000, entrySizes: [] },
    stts: { get entries() { return expand() } },
    stsc: { entries: [{ firstChunk: 1, samplesPerChunk: 400_000_000 }] },
    stco: { entries: [100] },
  }
  expect(() => loader.loadCacheMeta({
    moov: { trak: [{ mdia: { hdlr: { handlerType: 'soun' }, mdhd: { timescale: 48000 }, minf: { stbl } } }] },
  }, 0)).toThrow(expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }))
  expect(expand).not.toHaveBeenCalled()
})

it('rejects a partially recognized audio description table', () => {
  const { loader } = setup()
  expect(() => loader.loadCacheMeta({ moov: { trak: [{ mdia: {
    hdlr: { handlerType: 'soun' },
    minf: { stbl: { stsd: { entryCount: 2, entries: [{ type: 'mp4a' }] } } },
  } }] } }, 0)).toThrow(expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }))
})

it('rejects an unrecognized PCM entry from binary metadata and preserves the fallback error code', async () => {
  function uint32(...values: number[]) {
    const bytes = new Uint8Array(values.length * 4)
    values.forEach((value, index) => new DataView(bytes.buffer).setUint32(index * 4, value))
    return bytes
  }
  function box(type: string, ...parts: Uint8Array[]) {
    const size = 8 + parts.reduce((sum, part) => sum + part.length, 0)
    const bytes = new Uint8Array(size)
    bytes.set(uint32(size))
    bytes.set(Array.from(type, char => char.charCodeAt(0)), 4)
    let offset = 8
    for (const part of parts) {
      bytes.set(part, offset)
      offset += part.length
    }
    return bytes
  }
  /** Keep the unpatched fixture small enough to fail safely, without exhausting memory. */
  const description = box('stsd', uint32(0, 1), box('ipcm', new Uint8Array(28)))
  const timing = box('stts', uint32(0, 1, 48, 1))
  const chunks = box('stsc', uint32(0, 1, 1, 48, 1))
  const sizes = box('stsz', uint32(0, 4, 48))
  const offsets = box('stco', uint32(0, 1, 1000))
  const samples = box('stbl', description, timing, chunks, sizes, offsets)
  const audioHandler = box('hdlr', uint32(0, 0), new TextEncoder().encode('soun'), new Uint8Array(12))
  const audioHeader = box('mdhd', uint32(0, 0, 0, 48000, 48, 0))
  const audioTrack = box('trak', box('mdia', audioHandler, audioHeader, box('minf', samples)))
  const videoHandler = box('hdlr', uint32(0, 0), new TextEncoder().encode('vide'), new Uint8Array(12))
  const videoTrack = box('trak', box('mdia', videoHandler))
  const moov = box('moov', videoTrack, audioTrack)
  const { mp4, network } = setup()
  network.mockImplementation(async (_url, options) => ({ ...response(options.range), data: moov }))
  const errors = vi.fn()
  mp4.on('error', errors)
  const parse = vi.spyOn(MP4Parser, 'moov')

  await expect(mp4.load('https://example.test/pcm.mp4')).rejects.toMatchObject({
    originError: { code: 'MP4_UNSUPPORTED_AUDIO' },
  })
  expect(errors).toHaveBeenCalledWith(expect.objectContaining({
    originError: expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }),
  }))
  expect(parse).not.toHaveBeenCalled()
})

function setup(video: ByteRange | undefined = [100, 199], audio: ByteRange | undefined = [8_000_000, 8_000_049]) {
  const mp4 = new MP4Plugin.MP4({ media: document.createElement('video'), softDecode: true, enableWorker: false })
  instances.push(mp4)
  const loader = mp4._loader as unknown as LoaderBoundary
  loader.videoSegments = video ? [segment(video)] : []
  loader.audioSegments = audio ? [segment(audio)] : []
  const network = vi.spyOn(loader._loader, 'load').mockImplementation(async (_url, options) => response(options.range))
  return { mp4, loader, network }
}

it('downloads distant audio and video without fetching the gap and preserves both file offsets', async () => {
  const { loader, network } = setup()
  network.mockImplementation(async (_url, options) => response(options.range, options.range[0] === 100 ? 7 : 9))

  const result = await loader.loadNextSegment()

  expect(network.mock.calls.map(([, options]) => options.range)).toEqual([[100, 199], [8_000_000, 8_000_049]])
  expect(result?.data).toEqual(Uint8Array.of(7))
  expect(result?.options.range).toEqual([100, 199])
  expect(result?.audioData).toEqual(Uint8Array.of(9))
  expect(result?.audioDataStart).toBe(8_000_000)
  expect(loader._currentSegmentIndex).toBe(0)
})

it('does not start the audio read or advance the segment after cancellation during the video read', async () => {
  const { loader } = setup()
  const first = deferred<Response | undefined>()
  const read = vi.spyOn(loader, 'loadData').mockReturnValueOnce(first.promise)
  const loading = loader.loadNextSegment()

  await loader.cancel()
  first.resolve(response([100, 199]))

  expect(await loading).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(1)
  expect(loader._currentSegmentIndex).toBe(-1)
})

it('does not start network work when cancellation occurs during an asynchronous cache lookup', async () => {
  const { loader, network } = setup()
  const cached = deferred<Uint8Array | undefined>()
  const lookup = vi.spyOn(loader.cache, 'get').mockReturnValue(cached.promise)
  const loading = loader.loadNextSegment()
  expect(lookup).toHaveBeenCalledOnce()

  await loader.cancel()
  cached.resolve(undefined)

  expect(await loading).toBeUndefined()
  expect(network).not.toHaveBeenCalled()
  expect(loader._currentSegmentIndex).toBe(-1)
})

it('a late cancelled read cannot clear a newer request for the same segment', async () => {
  const { mp4, loader } = setup()
  const previous = deferred<Response | undefined>()
  const current = deferred<Response | undefined>()
  vi.spyOn(loader, 'loadData')
    .mockReturnValueOnce(previous.promise)
    .mockReturnValueOnce(current.promise)
    .mockResolvedValueOnce(response([8_000_000, 8_000_049]))
  const oldLoad = loader.loadNextSegment()
  await loader.cancel()
  const newLoad = loader.loadNextSegment()
  previous.resolve(response([100, 199]))
  expect(await oldLoad).toBeUndefined()
  expect(mp4._loader.isSegmentLoading(0)).toBe(true)
  current.resolve(response([100, 199]))
  expect(await newLoad).toBeDefined()
  expect(mp4._loader.isSegmentLoading(0)).toBe(false)
})

it.each(['reset', 'destroy'] as const)('%s prevents a pending cache lookup from starting a stale request', async (method) => {
  const { mp4, loader, network } = setup()
  const cached = deferred<Uint8Array | undefined>()
  vi.spyOn(loader.cache, 'get').mockReturnValueOnce(cached.promise)
  const loading = loader.loadNextSegment()
  await mp4._loader[method]()
  cached.resolve(undefined)
  expect(await loading).toBeUndefined()
  expect(network).not.toHaveBeenCalled()
})

it('propagates an audio read failure without marking a partial segment as loaded', async () => {
  const { loader, network } = setup()
  const error = new Error('audio request failed')
  network.mockResolvedValueOnce(response([100, 199])).mockRejectedValueOnce(error)

  await expect(loader.loadNextSegment()).rejects.toThrow('audio request failed')

  expect(network).toHaveBeenCalledTimes(2)
  expect(loader._currentSegmentIndex).toBe(-1)
  network.mockImplementation(async (_url, options) => response(options.range))
  expect(await loader.loadNextSegment()).toBeDefined()
  expect(loader._currentSegmentIndex).toBe(0)
})

it.each([
  { name: 'overlapping tracks', video: [100, 299], audio: [200, 399], expected: [100, 399] },
  { name: 'open track range', video: [100, Number.POSITIVE_INFINITY], audio: [8_000_000, 8_000_049], expected: [100, Number.POSITIVE_INFINITY] },
  { name: 'small gap', video: [100, 199], audio: [300, 399], expected: [100, 399] },
  { name: 'gap smaller than track data', video: [100, 2_000_099], audio: [3_200_100, 5_200_099], expected: [100, 5_200_099] },
  { name: 'video only', video: [100, 199], audio: undefined, expected: [100, 199] },
  { name: 'audio only', video: undefined, audio: [300, 399], expected: [300, 399] },
])('keeps a single request for $name', async ({ video, audio, expected }) => {
  const { loader, network } = setup(video as ByteRange | undefined, audio as ByteRange | undefined)
  // Explicitly remove an absent track: setup defaults are for the sparse fixture.
  if (!video)
    loader.videoSegments = []
  if (!audio)
    loader.audioSegments = []

  const result = await loader.loadNextSegment()

  expect(network.mock.calls.map(([, options]) => options.range)).toEqual([expected])
  expect(result?.audioData).toBeUndefined()
})

it('keeps fragmented MP4 in one contiguous request', async () => {
  const { loader, network } = setup()
  loader.meta.isFragmentMP4 = true

  const result = await loader.loadNextSegment()

  expect(network.mock.calls.map(([, options]) => options.range)).toEqual([[100, 8_000_049]])
  expect(result?.audioData).toBeUndefined()
})

it('does not re-download a restored segment for a sub-frame audio/video end difference', async () => {
  const { mp4 } = setup([100, 199], [150, 249])
  Object.defineProperty(mp4.media, 'buffered', { value: { length: 1, start: () => 0, end: () => 4.98 } })
  mp4.media.currentTime = 4
  const cancel = vi.spyOn(mp4._loader, 'cancel')
  mp4.media.dispatchEvent(new Event('seeking'))
  await Promise.resolve()
  expect(cancel).not.toHaveBeenCalled()
})

it('demuxes separate audio bytes while retaining video samples and decode times', async () => {
  const { mp4 } = setup()
  interface Frame {
    index: number
    dts: number
    pts: number
    duration: number
    offset: number
    size: number
    keyframe?: boolean
  }
  interface Track {
    codec: string
    baseMediaDecodeTime: number
    samples: { data?: Uint8Array, units?: Uint8Array[], dts: number }[]
  }
  interface BufferBoundary {
    _demuxer: { videoTrack: Track, audioTrack: Track }
    setSegmentList: (video: { frames: Frame[] }[], audio: { frames: Frame[] }[], fragmented: boolean) => void
    appendBuffer: (data: Uint8Array, start: number, video: Frame[], audio: Frame[], moov: object, audioData: Uint8Array, audioStart: number) => Promise<void>
  }
  const videoFrames = [{ index: 0, dts: 9000, pts: 9000, duration: 3000, offset: 100, size: 5, keyframe: true }]
  const audioFrames = [{ index: 0, dts: 4800, pts: 4800, duration: 1024, offset: 8_000_000, size: 3 }]
  const buffer = mp4._bufferService as unknown as BufferBoundary
  buffer.setSegmentList([{ frames: videoFrames }], [{ frames: audioFrames }], false)
  buffer._demuxer.videoTrack.codec = 'avc1.640028'
  buffer._demuxer.audioTrack.codec = 'mp4a.40.2'
  const append = vi.fn<(video: Track, audio: Track) => void>()
  Object.assign(mp4.media, { appendBuffer: append })
  const audioData = Uint8Array.of(11, 22, 33)

  await buffer.appendBuffer(Uint8Array.of(0, 0, 0, 1, 0x65), 100, videoFrames, audioFrames, {}, audioData, 8_000_000)

  expect(append).toHaveBeenCalledOnce()
  const [videoTrack, audioTrack] = append.mock.calls[0]!
  expect(videoTrack.samples).toHaveLength(1)
  expect(videoTrack.samples[0]?.units).toEqual([Uint8Array.of(0x65)])
  expect(videoTrack.baseMediaDecodeTime).toBe(9000)
  expect(audioTrack.samples).toHaveLength(1)
  expect(audioTrack.samples[0]?.data).toEqual(audioData)
  expect(audioTrack.baseMediaDecodeTime).toBe(4800)
})

it('keeps distant AAC segment boundaries aligned with the matching video segment', () => {
  const { loader } = setup()
  function track(handlerType: string, timescale: number, delta: number, count: number, offset: number) {
    return {
      mdia: {
        hdlr: { handlerType },
        mdhd: { timescale },
        minf: {
          stbl: {
            stts: { entries: [{ count, delta }] },
            stsc: { entries: [{ firstChunk: 1, samplesPerChunk: count }] },
            stco: { entries: [offset] },
            stsz: { sampleSize: 100, entrySizes: [] },
            ...(handlerType === 'vide' ? { stss: { entries: Array.from({ length: count / 30 }, (_, index) => index * 30 + 1) } } : {}),
          },
        },
      },
    }
  }
  loader.loadCacheMeta({
    moov: {
      trak: [track('vide', 30, 1, 9000, 100), track('soun', 44100, 1024, Math.ceil(300 * 44100 / 1024), 8_000_000)],
    },
  }, 0)

  const video = loader.videoSegments[60]!
  const audio = loader.audioSegments[60]!
  expect(video.startTime).toBeGreaterThan(170)
  expect(Math.abs(audio.startTime - video.startTime)).toBeLessThanOrEqual(1024 / 44100)
  expect(Math.abs(audio.endTime - video.endTime)).toBeLessThanOrEqual(1024 / 44100)
})
