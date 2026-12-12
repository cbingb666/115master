import { FLVDemux as LegacyFLV } from '@cbingbing/demuxer'
import { describe, expect, it } from 'vitest'

import { Events } from '../src/events'
import { FLVDemux } from '../src/flv'

function bytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) {
    data.set(part, offset)
    offset += part.length
  }
  return data
}

function ascii(value: string) {
  return Uint8Array.from(value, char => char.charCodeAt(0))
}

function word(value: number) {
  const data = new Uint8Array(4)
  new DataView(data.buffer).setUint32(0, value)
  return data
}

function tag(type: number, payload: Uint8Array, timestamp = 0) {
  const data = new Uint8Array(15 + payload.length)
  data.set(word(payload.length), 0)
  data[0] = type
  data.set(word(timestamp).subarray(1), 4)
  data[7] = timestamp >>> 24
  data.set(payload, 11)
  data.set(word(11 + payload.length), 11 + payload.length)
  return data
}

function amfKey(name: string) {
  return bytes(Uint8Array.of(name.length >>> 8, name.length), ascii(name))
}

function amfString(value: string) {
  return bytes(Uint8Array.of(2), amfKey(value))
}

function amfNumber(value: number) {
  const data = new Uint8Array(9)
  new DataView(data.buffer).setFloat64(1, value)
  return data
}

const endObject = Uint8Array.of(0, 0, 9)
const header = Uint8Array.of(0x46, 0x4C, 0x56, 1, 5, 0, 0, 0, 9)
function amfProperty(name: string, value: Uint8Array) {
  return bytes(amfKey(name), value)
}

const metadata = tag(18, bytes(
  amfString('onMetaData'),
  bytes(Uint8Array.of(8), word(8)),
  amfProperty('duration', amfNumber(1.25)),
  amfProperty('canSeekToEnd', Uint8Array.of(1, 1)),
  amfProperty('missing', Uint8Array.of(5)),
  amfProperty('undefinedValue', Uint8Array.of(6)),
  amfProperty('ref', Uint8Array.of(7, 0, 12)),
  amfProperty('creator', bytes(Uint8Array.of(12), word(4), ascii('test'))),
  amfProperty('date', bytes(Uint8Array.of(11), amfNumber(1.25).subarray(1), Uint8Array.of(0, 0))),
  amfProperty('keyframes', bytes(
    Uint8Array.of(3),
    amfProperty('times', bytes(Uint8Array.of(10), word(2), amfNumber(0), amfNumber(1.25))),
    amfProperty('filepositions', bytes(Uint8Array.of(10), word(2), amfNumber(300), amfNumber(600))),
    endObject,
  )),
  endObject,
))

const config = Uint8Array.of(1, 100, 0, 30, 0xFD, 0xE1, 0, 3, 0x67, 100, 0, 1, 0, 2, 0x68, 0)
const aacHeader = tag(8, Uint8Array.of(0xAF, 0, 0x12, 0x10), 0x12345678)
const aacPacket = tag(8, Uint8Array.of(0xAF, 1, 1, 2), 1234)
const avcHeader = tag(9, bytes(Uint8Array.of(0x17, 0, 0, 0, 0), config))
const avcPacket = tag(9, Uint8Array.of(0x27, 1, 0xFF, 0xFF, 0xFD, 0, 2, 0x65, 0x80, 0, 2, 0x09, 0xF0), 1400)
const avcEnd = tag(9, Uint8Array.of(0x27, 2, 0, 0, 0), 1410)
const opusHeader = tag(8, Uint8Array.of(0xDF, 0, 0x12), 1450)
const opusPacket = tag(8, Uint8Array.of(0xDF, 1, 0x34, 0x56), 1500)
const g711 = tag(8, Uint8Array.of(0x72, 0xA5), 100)
const otherAudio = tag(8, Uint8Array.of(0x22, 0xA5), 120)
const otherVideo = tag(9, Uint8Array.of(0x44, 0xA5), 130)

function collect(demux: FLVDemux | LegacyFLV) {
  const events: unknown[] = []
  for (const name of [Events.DEMUX_DATA, Events.ERROR, Events.DONE, 'data', 'done', 'reset'])
    demux.on(name, (...args: unknown[]) => events.push([name, ...args.map(arg => arg === demux ? 'flush source' : arg)]))
  for (const name of ['data', 'done', 'reset'])
    demux.endStream.on(name, (...args: unknown[]) => events.push([`end:${name}`, ...args]))
  return events
}

describe('flv demuxer', () => {
  it.each([false, true])('matches legacy metadata and codec tags with decodeCodec=%s', (decodeCodec) => {
    const data = bytes(header, word(0), metadata, aacHeader, aacPacket, avcHeader, avcPacket, opusHeader, opusPacket, g711, otherAudio, otherVideo)
    const fast = new FLVDemux({ decodeCodec })
    const legacy = new LegacyFLV({ decodeCodec })
    const actual = collect(fast)
    const expected = collect(legacy)
    const boundaries = [5, 22, data.length]
    let start = 0
    for (const end of boundaries) {
      const chunk = data.slice(start, end)
      fast.push(chunk.buffer)
      legacy.push(chunk.buffer)
      start = end
    }
    fast.flush(fast)
    legacy.flush(legacy)
    fast.reset()
    legacy.reset()

    expect(actual).toEqual(expected)
    expect(fast.endStream.pos).toBe(legacy.endStream.pos)
    expect(fast.endStream.stage).toBe(legacy.endStream.stage)
    expect(fast.endStream.audioSpecificConfig).toEqual(legacy.endStream.audioSpecificConfig)
    expect(fast.endStream.decoderConfigurationRecord).toEqual(legacy.endStream.decoderConfigurationRecord)
  })

  it('matches legacy Annex B decoding before a video configuration tag', () => {
    const accessUnit = bytes(
      Uint8Array.of(0x17, 1, 0, 0, 2),
      Uint8Array.of(0, 0, 0, 1, 0x65, 0x88),
      Uint8Array.of(0, 0, 1, 0x09, 0xF0),
    )
    const data = bytes(header, word(0), tag(9, accessUnit, 500))
    const fast = new FLVDemux({ decodeCodec: true })
    const legacy = new LegacyFLV({ decodeCodec: true })
    const actual = collect(fast)
    const expected = collect(legacy)
    fast.push(data)
    legacy.push(data)
    expect(actual).toEqual(expected)
  })

  it('matches legacy errors for invalid signatures, tags and non-adjacent data', () => {
    const data = bytes(header, word(0), tag(7, Uint8Array.of(0)))
    const invalidHeader = data.slice()
    invalidHeader[0] = 0
    for (const input of [invalidHeader, data]) {
      const fast = new FLVDemux()
      const legacy = new LegacyFLV()
      const actual = collect(fast)
      const expected = collect(legacy)
      fast.push(input)
      legacy.push(input)
      expect(actual).toEqual(expected)
    }

    const fast = new FLVDemux()
    const legacy = new LegacyFLV()
    const actual = collect(fast)
    const expected = collect(legacy)
    fast.push(header, { offsetPos: 0 })
    legacy.push(header, { offsetPos: 0 })
    fast.push(aacPacket, { offsetPos: 100 })
    legacy.push(aacPacket, { offsetPos: 100 })
    expect(actual).toEqual(expected)
    expect(actual).toContainEqual([Events.ERROR, 4])
  })

  it('reassembles single-byte chunks and checks offsets against bytes received', () => {
    const data = bytes(header, word(0), metadata, aacHeader, aacPacket)
    const fast = new FLVDemux()
    const legacy = new LegacyFLV()
    const actual: unknown[] = []
    const expected: unknown[] = []
    fast.on(Events.DEMUX_DATA, value => actual.push(value))
    fast.on(Events.ERROR, value => actual.push(value))
    legacy.on(Events.DEMUX_DATA, (value: unknown) => expected.push(value))

    legacy.push(data)
    for (let offset = 0; offset < data.length; offset++)
      fast.push(data.subarray(offset, offset + 1), { offsetPos: offset })

    expect(actual).toEqual(expected)
    expect(fast.endStream.pos).toBe(legacy.endStream.pos)
  })

  it('honors the header data offset and parses mixed AMF arrays', () => {
    const paddedHeader = header.slice()
    paddedHeader[8] = 12
    const script = tag(18, bytes(amfString('values'), Uint8Array.of(10), word(3), amfString('text'), Uint8Array.of(1, 1), amfNumber(0.125)))
    const data = bytes(paddedHeader, Uint8Array.of(0xFF, 0xFF, 0xFF), word(0), script)
    const demux = new FLVDemux()
    const events: unknown[] = []
    demux.on(Events.DEMUX_DATA, value => events.push(value))
    for (let start = 0; start < data.length; start += 5)
      demux.push(data.subarray(start, start + 5), { offsetPos: start })

    expect(events).toEqual([
      { type: 'head', signature: 'FLV', version: 1, hasAudio: true, hasVideo: true, offset: 12 },
      { type: 'tag', tagType: 18, values: ['text', true, 0.125] },
    ])
  })
})

it('reports malformed metadata and does not invent empty NAL units', () => {
  const demux = new FLVDemux({ decodeCodec: true })
  const errors: unknown[] = []
  const outputs: unknown[] = []
  demux.on(Events.ERROR, error => errors.push(error))
  demux.on(Events.DEMUX_DATA, value => outputs.push(value))
  let nested = Uint8Array.of(5)
  for (let depth = 0; depth < 40; depth++)
    nested = bytes(Uint8Array.of(10), word(1), nested)
  const script = tag(18, bytes(amfString('onMetaData'), nested))
  const empty = tag(9, Uint8Array.of(0x17, 1, 0, 0, 0))
  demux.push(bytes(header, word(0), script, tag(18, new Uint8Array()), avcHeader, empty, avcEnd))
  expect(errors).toEqual([2, 2])
  expect(outputs.slice(-2)).toMatchObject([
    { videoData: { avcPacketType: 1, naluList: [] } },
    { videoData: { avcPacketType: 2, naluList: [] } },
  ])
})
