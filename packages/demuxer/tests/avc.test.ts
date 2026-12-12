import type { AvcConfig, AvcFrame } from '../src/avc.js'
import { describe, expect, it } from 'vitest'
import { AvcStream, getAVCConfig, NaluTypes, parseNalu } from '../src/avc.js'

const startCode = [0, 0, 0, 1]
const shortCode = [0, 0, 1]
const sps = [0x67, 0x64, 0, 0x0A, 0xAC, 0xD9, 0x42, 0x8D, 0xF9, 0x30, 0x16, 0xA0, 0x40, 0x40, 0x28, 0, 0, 3, 0, 8, 0, 0, 3, 0, 0xA0, 0x78, 0x91, 0x2C, 0xB0]
const pps = [0x68, 0xEB, 0xE3, 0xCB, 0x22, 0xC0]

function parameterAccessUnit(sequence: number[], picture = pps): Uint8Array {
  return Uint8Array.of(...startCode, ...sequence, ...startCode, ...picture, ...startCode, 0x65, 0x80)
}

function decodeParameterAccessUnit(input: Uint8Array) {
  const configs: AvcConfig[] = []
  const frames: AvcFrame[] = []
  const video = new AvcStream({
    onFrame: frame => frames.push(frame),
    onConfig: config => configs.push(config),
  })
  video.push(input, 90_000, 90_000)
  video.flush()
  return { configs, frames }
}

describe('avcStream', () => {
  it('joins NAL bytes and start codes split across PES packets, then flushes the last access unit once', () => {
    const frames: AvcFrame[] = []
    const video = new AvcStream({
      onFrame: frame => frames.push(frame),
      onConfig: () => {},
    })

    video.push(Uint8Array.of(0, 0), 0, 0)
    video.push(Uint8Array.of(1, 9, 0xF0, ...startCode, 0x65, 0x80, 0, 0), 180_000, 90_000)
    video.push(Uint8Array.of(3, 1, 0x33, 0, 0), 0, 0)
    video.push(Uint8Array.of(0, 1, 9, 0xF0, ...shortCode, 0x41, 0x80), 360_000, 270_000)

    expect(frames).toHaveLength(1)
    video.flush()
    video.flush()

    expect(frames).toEqual([
      {
        pts: 2,
        dts: 1,
        duration: 2,
        keyframe: true,
        rawData: Uint8Array.of(...startCode, 0x65, 0x80, 0, 0, 3, 1, 0x33),
      },
      {
        pts: 4,
        dts: 3,
        duration: 2,
        keyframe: false,
        rawData: Uint8Array.of(...startCode, 0x41, 0x80),
      },
    ])
  })

  it('groups slices using the picture header when an access unit has no delimiter', () => {
    const firstSlice = [0x41, 0xE0, 0x04]
    const nextPicture = [0x41, 0x58, 0x85]
    const frames: AvcFrame[] = []
    const trace: (string | number)[] = []
    const video = new AvcStream({
      onFrame(frame) {
        frames.push(frame)
        trace.push(frame.pts)
      },
      onConfig: config => trace.push(config.codec, config.width, config.height),
    })
    video.push(Uint8Array.of(...startCode, ...sps, ...shortCode, ...pps, ...shortCode, ...firstSlice, ...shortCode, ...firstSlice), 90_000, 90_000)
    video.push(Uint8Array.of(...startCode, ...nextPicture), 180_000, 180_000)
    video.flush()

    expect(trace).toEqual(['avc1.64000a', 160, 90, 1, 2])
    expect(frames.map(frame => frame.rawData)).toEqual([
      Uint8Array.of(...startCode, ...sps, ...startCode, ...pps, ...startCode, ...firstSlice, ...startCode, ...firstSlice),
      Uint8Array.of(...startCode, ...nextPicture),
    ])
  })

  it('preserves the PES continuation of a single slice after an AUD', () => {
    const frames: AvcFrame[] = []
    const video = new AvcStream({ onFrame: frame => frames.push(frame), onConfig: () => {} })
    video.push(Uint8Array.of(...startCode, 9, 0xF0, ...startCode, 0x65, 0x80, 0, 0), 90_000, 90_000)
    video.push(Uint8Array.of(3, 2, 0x33), 0, 0)
    video.push(Uint8Array.of(...startCode, 9, 0xF0, ...startCode, 0x41, 0x80), 180_000, 180_000)
    video.flush()

    expect(frames.map(frame => [frame.pts, frame.keyframe, frame.rawData])).toEqual([
      [1, true, Uint8Array.of(...startCode, 0x65, 0x80, 0, 0, 3, 2, 0x33)],
      [2, false, Uint8Array.of(...startCode, 0x41, 0x80)],
    ])
  })

  it('drops unfinished access units on reset', () => {
    const frames: AvcFrame[] = []
    const video = new AvcStream({ onFrame: frame => frames.push(frame), onConfig: () => {} })
    video.push(Uint8Array.of(...startCode, 9, 0xF0, ...startCode, 0x65, 0x80), 90_000, 90_000)
    video.reset()
    video.push(Uint8Array.of(...startCode, 0x41, 0x80), 180_000, 180_000)
    video.flush()
    expect(frames.map(frame => frame.pts)).toEqual([2])
  })

  it('clears the delimiter after flushing consecutive single-slice access units', () => {
    const frames: AvcFrame[] = []
    const video = new AvcStream({ onFrame: frame => frames.push(frame), onConfig: () => {} })
    video.push(Uint8Array.of(...startCode, 9, 0xF0, ...startCode, 0x65, 0x80), 90_000, 90_000)
    video.push(Uint8Array.of(...startCode, 9, 0xF0, ...startCode, 0x41, 0x80), 180_000, 180_000)
    video.flush()
    video.push(Uint8Array.of(...startCode, 0x41, 0x90), 270_000, 270_000)
    video.flush()

    expect(frames.map(frame => [frame.pts, frame.keyframe])).toEqual([[1, true], [2, false], [3, false]])
  })

  it('updates cached parameter sets when a later stream changes the same input bytes', () => {
    const input = parameterAccessUnit(sps)
    expect(decodeParameterAccessUnit(input).configs).toEqual([{ codec: 'avc1.64000a', width: 160, height: 90 }])

    input[startCode.length + 3] = 0x0B
    expect(decodeParameterAccessUnit(input).configs).toEqual([{ codec: 'avc1.64000b', width: 160, height: 90 }])
    expect(decodeParameterAccessUnit(parameterAccessUnit(sps)).configs).toEqual([{ codec: 'avc1.64000a', width: 160, height: 90 }])
  })

  it('keeps parameter sets independent from the configuration delivered to a caller', () => {
    const input = parameterAccessUnit(sps)
    const { configs } = decodeParameterAccessUnit(input)
    Object.assign(configs[0], { codec: 'changed', width: 1 })

    expect(decodeParameterAccessUnit(input).configs).toEqual([{ codec: 'avc1.64000a', width: 160, height: 90 }])
  })

  it('parses and preserves parameter sets larger than the cache limit', () => {
    const largeSequence = [...sps, ...Array.from({ length: 128 }, () => 0x55)]
    const largePicture = [...pps, ...Array.from({ length: 128 }, () => 0x55)]
    const input = parameterAccessUnit(largeSequence, largePicture)
    const { configs, frames } = decodeParameterAccessUnit(input)

    expect(configs).toEqual([{ codec: 'avc1.64000a', width: 160, height: 90 }])
    expect(frames.map(frame => frame.rawData)).toEqual([input])
  })
})

it('strips emulation prevention bytes and retains the raw NAL and timestamps', () => {
  const rawData = Uint8Array.of(0x65, 0x80, 0, 0, 3, 1, 0x33)
  expect(parseNalu(rawData, 180_000, 90_000)).toMatchObject({
    unit_type: NaluTypes.IDR_SLICE,
    data: Uint8Array.of(0x80, 0, 0, 1, 0x33),
    rawData,
    pts: 180_000,
    dts: 90_000,
  })
})

it('reads codec metadata and exposes the payloads of multiple SEI messages', () => {
  const config = parseNalu(Uint8Array.from(sps)).sps
  expect(config).toMatchObject({ width: 160, height: 90, fps: 10, pixelRatio: [1, 1] })
  expect(config && getAVCConfig(config)).toEqual({ codec: 'avc1.64000a' })
  expect(parseNalu(Uint8Array.from(pps)).pps).toEqual({ sliceGroupNum: 1 })

  const sei = parseNalu(Uint8Array.of(6, 5, 2, 0xAB, 0xCD, 0xFF, 2, 1, 0xEF, 0x80)).sei
  expect(sei).toEqual({})
  expect(sei?.messages).toEqual([
    { type: 5, payload: Uint8Array.of(0xAB, 0xCD) },
    { type: 257, payload: Uint8Array.of(0xEF) },
  ])
  const nalu = parseNalu(Uint8Array.from(sps))
  expect(nalu.readUint16(nalu.data, 0)).toBe(0x6400)
})

it('limits incomplete access units even when many PES payloads contribute tiny fragments', () => {
  const stream = new AvcStream({ onFrame: () => {}, onConfig: () => {} })
  stream.push(Uint8Array.of(...startCode, 0x65, 0x80), 0, 0)
  const fragment = Uint8Array.of(0xFF)
  expect(() => {
    for (let i = 0; i < 65_537; i++)
      stream.push(fragment, 0, 0)
  }).toThrow(/AVC/)
})
