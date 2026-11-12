// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { FMP4Remuxer, MP4Demuxer, MP4Parser } from 'xgplayer-transmuxer'

function uint32(...values: number[]) {
  const bytes = new Uint8Array(values.length * 4)
  values.forEach((value, index) => new DataView(bytes.buffer).setUint32(index * 4, value))
  return bytes
}

function box(type: string, ...parts: Uint8Array[]) {
  const bytes = new Uint8Array(8 + parts.reduce((sum, part) => sum + part.length, 0))
  bytes.set(uint32(bytes.length))
  bytes.set(Array.from(type, char => char.charCodeAt(0)), 4)
  let offset = 8
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

function metadata(chunkFrames = [4097, 17], bits = 16, littleEndian = true, delay = 0, mediaTime = 0, timescale = 48000) {
  const count = chunkFrames.reduce((sum, value) => sum + value, 0)
  const sampleEntry = new Uint8Array(28)
  const view = new DataView(sampleEntry.buffer)
  view.setUint16(6, 1)
  view.setUint16(16, 2)
  view.setUint16(18, bits)
  view.setUint32(24, 48000 * 65536)
  const description = box('stsd', uint32(0, 1), box('ipcm', sampleEntry, box('pcmC', uint32(0), Uint8Array.of(Number(littleEndian), bits))))
  const offsets = chunkFrames.map((_, i) => 1000 + chunkFrames.slice(0, i).reduce((sum, n) => sum + n * bits / 4 + 100, 0))
  const stbl = box('stbl', description, box('stts', uint32(0, 1, count, timescale / 48000)), box('stsc', uint32(0, chunkFrames.length, ...chunkFrames.flatMap((n, i) => [i + 1, n, 1]))), box('stsz', uint32(0, bits / 4, count)), box('stco', uint32(0, offsets.length, ...offsets)))
  const handler = box('hdlr', uint32(0, 0), new TextEncoder().encode('soun'), new Uint8Array(12))
  const mdhd = box('mdhd', uint32(0, 0, 0, timescale, count * timescale / 48000, 0))
  const tkhd = box('tkhd', uint32(0, 0, 0, 2, 0, count), new Uint8Array(60))
  return box('moov', box('mvhd', uint32(0, 0, 0, 48000, count), new Uint8Array(80)), box('trak', tkhd, ...(delay || mediaTime ? [box('edts', box('elst', uint32(0, 2, delay, 0xFFFFFFFF, 65536, count, mediaTime, 65536)))] : []), box('mdia', mdhd, handler, box('minf', stbl))))
}

function parse(bytes: Uint8Array) {
  return MP4Parser.moov(MP4Parser.findBox(bytes, ['moov'])[0]) as unknown as {
    trak: { mdia: { minf: { stbl: {
      stsd: { entries: { type: string, pcm?: object }[] }
      stsz: { sampleCount: number, entrySizes: number[] }
      stts: { entries: { count: number, delta: number }[] }
    } } } }[]
  }
}

function readAudio(bytes = metadata()) {
  const moov = parse(bytes)
  return { moov, stbl: moov.trak[0].mdia.minf.stbl }
}

describe('integer PCM in the xgplayer MP4 kernel', () => {
  it('groups PCM without crossing chunks or changing bytes and timestamps', () => {
    const { moov, stbl } = readAudio()
    expect(stbl.stsd.entries[0]).toMatchObject({ type: 'ipcm', pcm: { bitsPerSample: 16, littleEndian: true } })
    expect(stbl.stsz.entrySizes).toEqual([4081 * 4, 16 * 4, 17 * 4])
    expect(MP4Parser.moovToSamples(moov)?.audioSamples).toMatchObject([
      { offset: 1000, size: 4081 * 4, dts: 0, duration: 4081 },
      { offset: 1000 + 4081 * 4, size: 16 * 4, dts: 4081, duration: 16 },
      { offset: 1000 + 4097 * 4 + 100, size: 17 * 4, dts: 4097, duration: 17 },
    ])
  })

  it('keeps a multi-hour fixed-size index proportional to packets, not PCM frames', () => {
    // Fail safely on an unpatched parser before presenting a huge sample count.
    expect(readAudio().stbl.stsd.entries[0]?.pcm).toBeDefined()
    const { stbl } = readAudio(metadata([400_000_000]))
    expect(stbl.stsz.sampleCount).toBe(Math.ceil(400_000_000 / 4096))
    expect(stbl.stsz.entrySizes.reduce((sum: number, n: number) => sum + n, 0)).toBe(1_600_000_000)
    expect(stbl.stts.entries).toEqual([{ count: 97656, delta: 4096 }, { count: 1, delta: 1024 }])
  })

  it.each([16, 24, 32])('remuxes %i-bit PCM as FLAC and keeps seek timestamps', (bits) => {
    const { moov } = readAudio(metadata([4097, 17], bits))
    expect(moov.trak[0].mdia.minf.stbl.stsd.entries[0]?.pcm).toBeDefined()
    const frames = MP4Parser.moovToSamples(moov)!.audioSamples!
    const demuxer = new MP4Demuxer([], [{ frames }], undefined, undefined)
    const sample = frames[2]
    const pcm = Uint8Array.from({ length: sample.size }, (_, i) => i % 256)
    const { audioTrack, videoTrack } = demuxer.demux(pcm, sample.offset, undefined, [2, 2], moov)
    expect(audioTrack.codec).toBe('flac')
    expect(audioTrack.samples[0].data.slice(0, 2)).toEqual(Uint8Array.of(255, 249))
    expect(audioTrack.baseMediaDecodeTime).toBe(4097)
    expect(audioTrack.samples[0].duration).toBe(17)
    const result = new FMP4Remuxer(videoTrack, audioTrack, undefined).remux(true)
    const description = MP4Parser.findBox(result.audioInitSegment!, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd'])[0]
    expect(String.fromCharCode(...description.data.slice(20, 24))).toBe('fLaC')
    expect(result.audioSegment?.length).toBeGreaterThan(pcm.length)
  })

  it('preserves a short final packet but rejects a short intermediate chunk', () => {
    expect(readAudio(metadata([4097])).stbl.stsz.entrySizes).toEqual([16384, 4])
    expect(() => parse(metadata([1, 4096]))).toThrow(expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }))
  })

  it('preserves an initial empty edit without changing FLAC sample numbering', () => {
    const { moov } = readAudio(metadata([4097, 17], 16, true, 192))
    const frames = MP4Parser.moovToSamples(moov)!.audioSamples!
    expect(frames[0].dts).toBe(192)
    const demuxer = new MP4Demuxer([], [{ frames }], undefined, undefined)
    const { audioTrack } = demuxer.demux(new Uint8Array(frames[0].size), frames[0].offset, undefined, [0, 0], moov)
    expect(audioTrack.baseMediaDecodeTime).toBe(192)
    expect(audioTrack.samples[0].data[4]).toBe(0)
  })

  it('rejects unsupported trimmed edits and keeps non-sample-rate timescales', () => {
    expect(() => parse(metadata([4097], 16, true, 0, 100))).toThrow(expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }))
    const { moov } = readAudio(metadata([4097], 16, true, 0, 0, 96000))
    expect(MP4Parser.moovToSamples(moov)!.audioSamples).toMatchObject([
      { dts: 0, duration: 8192 },
      { dts: 8192, duration: 2 },
    ])
  })

  it('rejects inconsistent PCM timing before creating packet indexes', () => {
    const bytes = metadata()
    const timing = MP4Parser.findBox(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stts'])[0]
    new DataView(bytes.buffer).setUint32(timing.start + 20, 2)
    expect(() => parse(bytes)).toThrow(expect.objectContaining({ code: 'MP4_UNSUPPORTED_AUDIO' }))
  })
})
