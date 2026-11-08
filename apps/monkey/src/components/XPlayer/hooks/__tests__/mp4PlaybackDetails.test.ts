import { describe, expect, it } from 'vitest'
import { calculateMp4Averages, observeMp4Network, readMp4Metadata, readMp4Network } from '../playerCore/mp4PlaybackDetails'

function track(type = 'vide', id = 1) {
  return {
    tkhd: { trackId: id },
    mdia: {
      hdlr: { handlerType: type },
      mdhd: { timescale: 1000, language: 'eng' },
      minf: {
        stbl: {
          stsd: { entries: [{ width: 1920, height: 1080, avcC: { codec: 'avc1.640028' } }] },
          stts: { entryCount: 2, entries: [{ count: 2, delta: 40 }, { count: 2, delta: 80 }] },
          stsz: { sampleCount: 4, sampleSize: 0, entrySizes: [10, 20, 30, 40] },
          stss: { entryCount: 2, entries: [1, 4] },
        },
      },
    },
  }
}
function averages(meta: unknown) {
  const iterator = calculateMp4Averages(meta)
  let result = iterator.next()
  let yields = 0
  while (!result.done) {
    yields++
    result = iterator.next()
  }
  return { value: result.value, yields }
}

describe('mp4 playback metadata', () => {
  it('keeps missing and invalid data unavailable', () => {
    expect(readMp4Metadata(null).streams).toEqual([])
    expect(readMp4Metadata({ width: Infinity, duration: -1 }).media.width).toBeUndefined()
    expect(averages(undefined).value).toEqual({})
  })

  it('uses the first active tracks and reliable stream ids', () => {
    const first = track()
    const alternate = track('vide', 2)
    alternate.mdia.minf.stbl.stsd.entries[0].width = 3840
    const result = readMp4Metadata({ moov: { trak: [first, alternate, track('soun', 0)] } })
    expect(result.media.width).toBe(1920)
    expect(result.streams).toEqual([expect.objectContaining({ id: 1, mediaType: 'Video', language: 'eng', codec: 'avc1.640028' })])
  })

  it('computes full table averages and timestamp-based sync intervals incrementally', () => {
    const result = averages({ moov: { trak: [track()] } })
    expect(result.value.averageFramerate).toBeCloseTo(4 / 0.24)
    expect(result.value.videoBitrate).toBeCloseTo(800 / 0.24)
    expect(result.value.keyframeInterval).toBeCloseTo(0.16)
    expect(result.yields).toBeGreaterThanOrEqual(11)
  })

  it('treats absent stss as all-sync and preserves a real zero bitrate', () => {
    const video = track()
    Reflect.deleteProperty(video.mdia.minf.stbl, 'stss')
    video.mdia.minf.stbl.stsz.entrySizes = [0, 0, 0, 0]
    const result = averages({ moov: { trak: [video] } }).value
    expect(result.videoBitrate).toBe(0)
    expect(result.keyframeInterval).toBeCloseTo(0.16 / 3)
  })

  it('does not publish incomplete or malformed table averages', () => {
    const video = track()
    video.mdia.minf.stbl.stsz.entrySizes.pop()
    expect(averages({ moov: { trak: [video] } }).value.averageFramerate).toBeUndefined()
    const malformed = track()
    malformed.mdia.minf.stbl.stts.entries[0].delta = 0
    expect(averages({ moov: { trak: [malformed] } }).value.videoBitrate).toBeUndefined()
    const sync = track()
    sync.mdia.minf.stbl.stss.entries = [4, 1]
    expect(averages({ moov: { trak: [sync] } }).value.keyframeInterval).toBeUndefined()
  })

  it('does not infer full-file averages for fragmented MP4', () => {
    expect(averages({ isFragmentMP4: true, moov: { trak: [track()] } }).value).toEqual({})
    expect(averages({ moov: { mvex: {}, trak: [track()] } }).value).toEqual({})
  })

  it('hides unspecified languages and invalid timescales', () => {
    for (const value of ['@@@', 'und', 'ENG', 'en', '']) {
      const video = track()
      video.mdia.mdhd.language = value
      expect(readMp4Metadata({ moov: { trak: [video] } }).streams[0].language).toBeUndefined()
    }
    for (const value of [Infinity, 1.5, Number.MAX_VALUE, 0]) {
      const video = track()
      video.mdia.mdhd.timescale = value
      expect(averages({ moov: { trak: [video] } }).value.averageFramerate).toBeUndefined()
    }
  })

  it('supports constant sample sizes without reading a sample-size array', () => {
    const video = track()
    video.mdia.minf.stbl.stsz.sampleSize = 25
    Reflect.deleteProperty(video.mdia.minf.stbl.stsz, 'entrySizes')
    expect(averages({ moov: { trak: [video] } }).value.videoBitrate).toBeCloseTo(800 / 0.24)
  })
})

describe('mp4 completed network request', () => {
  it('reports only the latest completed loader record including real zero bytes', () => {
    expect(readMp4Network([{ size: 500, startTime: 0, endTime: 10 }, { size: 0, startTime: 10, endTime: 30 }])).toEqual({ bytes: 0, durationMs: 20, bytesPerSecond: 0 })
    expect(readMp4Network([{ size: 100, startTime: 10, endTime: 30 }])).toEqual({ bytes: 100, durationMs: 20, bytesPerSecond: 5000 })
  })
  it('retains independently valid byte and duration measurements', () => {
    expect(readMp4Network([{ size: 1, startTime: 1, endTime: 1 }])).toEqual({ bytes: 1 })
    expect(readMp4Network([{ size: 2, startTime: 0, endTime: Infinity }])).toEqual({ bytes: 2 })
    expect(readMp4Network([{ size: 3 }])).toEqual({ bytes: 3 })
    expect(readMp4Network([{ size: -1, startTime: 0, endTime: 5 }])).toEqual({ durationMs: 5 })
    expect(readMp4Network([{ size: 1, startTime: 0, endTime: Number.MIN_VALUE }])).toEqual({ bytes: 1, durationMs: Number.MIN_VALUE })
    expect(readMp4Network(undefined)).toEqual({})
    expect(readMp4Network([])).toEqual({})
  })
})

describe('passive MP4 transport observation', () => {
  function setup() {
    let handler: ((data: unknown) => void) | undefined
    let removed = 0
    const loader = {
      vid: 'source',
      downloadInfo: [] as unknown[],
      on(_event: string, callback: (data: unknown) => void) { handler = callback },
      off(_event: string, _callback: (data: unknown) => void) { removed++ },
    }
    const observer = observeMp4Network(loader)
    return { loader, observer, emit: (value: unknown) => handler?.(value), removed: () => removed }
  }

  it('waits for matching completed loader record and prefers record timing', () => {
    const { loader, observer, emit } = setup()
    emit({ vid: 'source', len: 100, time: 20, range: [0, 99] })
    expect(observer.read()).toEqual({})
    loader.downloadInfo.push({ size: 100, range: [0, 99] })
    expect(observer.read()).toEqual({ bytes: 100, durationMs: 20, bytesPerSecond: 5000 })
    loader.downloadInfo.push({ size: 100, range: [0, 99], startTime: 0, endTime: 10 })
    expect(observer.read()).toEqual({ bytes: 100, durationMs: 10, bytesPerSecond: 10000 })
  })

  it('rejects mismatching source/range and zero timing', () => {
    const { loader, observer, emit } = setup()
    loader.downloadInfo.push({ size: 100, range: [0, 99] })
    for (const event of [
      { vid: 'other', len: 100, time: 20, range: [0, 99] },
      { vid: 'source', len: 100, time: 20, range: [100, 199] },
      { vid: 'source', len: 100, time: 0, range: [0, 99] },
    ]) {
      emit(event)
      expect(observer.read()).toEqual({ bytes: 100 })
    }
  })

  it('invalidates reset samples and detaches once while ignoring stale handlers', () => {
    const { loader, observer, emit, removed } = setup()
    loader.downloadInfo.push({ size: 100, range: [0, 99] })
    const event = { vid: 'source', len: 100, time: 20, range: [0, 99] }
    emit(event)
    observer.reset()
    expect(observer.read()).toEqual({ bytes: 100 })
    emit(event)
    observer.dispose()
    observer.dispose()
    emit(event)
    expect(observer.read()).toEqual({ bytes: 100 })
    expect(removed()).toBe(1)
  })

  it('supports loader mocks without event methods', () => {
    expect(observeMp4Network({ downloadInfo: [{ size: 100, startTime: 0, endTime: 20 }] }).read())
      .toEqual({ bytes: 100, durationMs: 20, bytesPerSecond: 5000 })
  })
})
