import { readFileSync } from 'node:fs'
import { MP4Demux as LegacyMP4 } from '@cbingbing/demuxer'
import { describe, expect, it } from 'vitest'

import { Events } from '../src/events'
import { MP4Demux } from '../src/mp4'

function bytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) {
    data.set(part, offset)
    offset += part.length
  }
  return data
}

function words(...values: number[]) {
  const data = new Uint8Array(values.length * 4)
  const view = new DataView(data.buffer)
  values.forEach((value, index) => view.setUint32(index * 4, value))
  return data
}

function ascii(value: string) {
  return Uint8Array.from(value, char => char.charCodeAt(0))
}

function box(type: string, ...parts: Uint8Array[]) {
  return bytes(words(8 + parts.reduce((size, part) => size + part.length, 0)), ascii(type), ...parts)
}

function compare(data: Uint8Array | ArrayBuffer) {
  const demux = new MP4Demux()
  const legacy = new LegacyMP4()
  const expected: unknown[] = []
  const received: unknown[] = []
  for (const name of [Events.DEMUX_DATA, Events.DONE, 'data', 'done', 'reset']) {
    demux.on(name, (...args: unknown[]) => received.push([name, ...args.map(arg => arg === demux ? 'flush source' : arg)]))
    legacy.on(name, (...args: unknown[]) => expected.push([name, ...args.map(arg => arg === legacy ? 'flush source' : arg)]))
  }

  expect(demux.endStream).toBe(demux)
  demux.push(data)
  legacy.push(data)
  demux.reset()
  legacy.reset()
  demux.flush(demux)
  legacy.flush(legacy)
  expect(received).toEqual(expected)
}

describe('mp4 demuxer', () => {
  it('matches the legacy output for a complete MP4 video', () => {
    const data = readFileSync(new URL('../../../apps/monkey/dev/mock/public/mock-assets/demo.mp4', import.meta.url))
    compare(Uint8Array.from(data).buffer)
  })

  it('matches versioned movie headers and fragment or sample tables', () => {
    const timelineV1 = words(0x01000000, 9, 2082844801, 8, 2082844802, 1000, 7, 3000)
    const timelineV0 = words(0, 2082844801, 2082844802, 1000, 3000)
    const movieTail = words(0x10020, 0x01010000, ...Array.from({ length: 18 }, (_, index) => index + 1))
    const trackTail = words(9, 0, 0, 0x00010002, 0x02010000, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0x02400008, 0x0120000A)
    const boxes = bytes(
      box('ftyp', ascii('isom'), words(512), ascii('isomavc1')),
      box('styp', ascii('msdh'), words(0), ascii('msix')),
      box('pdin', words(0, 0x12345678, 50)),
      box('sidx', words(0, 15, 1000, 100, 1000, 1, 0x80000030, 120, 0xC0000002)),
      box(
        'moov',
        box('mvhd', timelineV0, movieTail),
        box('mvhd', timelineV1, movieTail),
        box(
          'trak',
          box('tkhd', words(0, 2082844801, 2082844802, 1, 0), trackTail),
          box('tkhd', words(0x01000000, 9, 2082844801, 8, 2082844802, 1, 0, 7), trackTail),
          box(
            'mdia',
            box('mdhd', timelineV0, words(0x15C70000)),
            box('mdhd', timelineV1, words(0x15C70000)),
            box('hdlr', words(0, 0), ascii('vide'), words(0, 0, 0), ascii('V%C3%ADdeo\0')),
            box(
              'minf',
              box('vmhd', words(1, 2, 3)),
              box('dinf', box('dref', words(3, 1), box('url ', words(1)))),
              box(
                'stbl',
                box('stco', words(0, 2, 100, 200)),
                box('stsc', words(0, 1, 1, 12, 2)),
                box('stsz', words(0, 0, 2, 100, 200)),
                box('stts', words(0, 2, 10, 900, 2, 1800)),
                box('sdtp', words(0), Uint8Array.of(0x2A, 0x10)),
              ),
            ),
          ),
        ),
        box('mvex', box('trex', words(0, 1, 1, 32, 100, 0x024B4321))),
      ),
      box(
        'moof',
        box('mfhd', words(0, 0x80000003)),
        box(
          'traf',
          box('tfdt', words(0, 0x80000002)),
          box('tfdt', words(0x01000000, 0x80000000, 1234)),
          box('tfhd', words(0x3B, 1, 0xAABB, 0xFFEE, 2, 3, 4, 5)),
          box('trun', words(0x01000F05, 2, 0xFFFFFFF0, 0x638BFFFF, 5, 6, 0xFFFFFFFC, 7, 8, 0x029A1234, 9)),
          box('trun', words(4, 0)),
        ),
      ),
      box('free', Uint8Array.of(1, 2, 3)),
      bytes(words(0), ascii('mdat'), Uint8Array.of(4, 5, 6)),
    )
    const padded = bytes(words(10, 20), boxes, words(30))
    compare(padded.subarray(8, -4))
  })

  it('matches audio and AVC sample entries and their codec data', () => {
    const audioEntry = words(0, 1, 0, 0, 0x00020010, 0, 0xAC440001)
    const videoEntry = new Uint8Array(78)
    videoEntry.set(words(0x07800438, 0x00480008, 0x00480004, 0), 24)
    videoEntry[41] = 1
    videoEntry[75] = 24
    const avcConfig = Uint8Array.of(1, 0x64, 0, 0x20, 0xFF, 0xE1, 0, 3, 0x67, 0x64, 0, 1, 0, 2, 0x68, 0)
    const esDescriptor = Uint8Array.from({ length: 40 }, (_, index) => index * 11)
    compare(box(
      'stsd',
      words(0, 3),
      box('avc1', videoEntry, box('avcC', avcConfig), box('btrt', words(100, 200, 300))),
      box('mp4a', audioEntry, box('esds', esDescriptor)),
      box('mp4a', audioEntry),
    ))
  })
})

it('rejects malformed boxes and oversized sample tables without publishing partial data', () => {
  let nested = box('free')
  for (let depth = 0; depth < 40; depth++)
    nested = box('stsd', words(0, 1), nested)
  for (const data of [
    box('trun', words(0, 300_000)),
    box('trun', words(4, 1)),
    box('mvhd'),
    new Uint8Array(5),
    bytes(words(100), ascii('free')),
    nested,
  ]) {
    const demux = new MP4Demux()
    const errors: unknown[] = []
    const outputs: unknown[] = []
    demux.on(Events.ERROR, error => errors.push(error))
    demux.on(Events.DEMUX_DATA, value => outputs.push(value))
    demux.push(data)
    expect(errors).toEqual([expect.any(RangeError)])
    expect(outputs).toHaveLength(0)
  }
})

it('preserves a literal percent in a UTF-8 handler name', () => {
  const demux = new MP4Demux()
  const outputs: unknown[] = []
  demux.on(Events.DEMUX_DATA, value => outputs.push(value))
  demux.push(box('hdlr', new Uint8Array(24), new TextEncoder().encode('100% 视频\0')))
  expect(outputs).toMatchObject([[{ name: '100% 视频' }]])
})

it('rejects a truncated AVC picture parameter set', () => {
  const demux = new MP4Demux()
  const errors: unknown[] = []
  demux.on(Events.ERROR, error => errors.push(error))
  demux.push(box('avcC', Uint8Array.of(1, 100, 0, 30, 255, 224, 1, 0, 4, 0x68)))
  expect(errors).toHaveLength(1)
})
