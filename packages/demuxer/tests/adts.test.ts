import { expect, it } from 'vitest'
import { AdtsStream } from '../src/adts.js'

it('跨 PES 的 ADTS 帧保留原 PTS，后一帧使用新 PES 的时间戳', () => {
  const first = Uint8Array.of(0xFF, 0xF1, 0x4C, 0x80, 1, 0x20, 0xFC, 0xAB, 0xCD)
  const second = Uint8Array.from(first)
  second[8] = 0xEF
  const adts = new AdtsStream()
  adts.push(first.subarray(0, 3), 90000, 90000)
  adts.push(Uint8Array.of(...first.subarray(3), ...second), 91920, 91920)
  const frames = adts.take(257)
  expect(frames?.map(frame => [frame.pts, frame.sampleRate, [...frame.data]])).toEqual([
    [90000, 48000, [0xAB, 0xCD]],
    [91920, 48000, [0xAB, 0xEF]],
  ])
  expect(adts.take(257)).toBeUndefined()
})

it('跳过非法 ADTS 长度并处理带 CRC 的多 raw block 音频帧', () => {
  const adts = new AdtsStream()
  adts.push(Uint8Array.of(0xFF, 0xF1, 0, 0, 0, 0, 0, 0xFF, 0xF0, 0x4C, 0x80, 1, 0x40, 0xFD, 0, 0, 0xAB), 100, 50)
  const frames = adts.take(257)
  expect(frames?.map(frame => [frame.dts, frame.sampleCount, [...frame.data]])).toEqual([[50, 2048, [0xAB]]])
})

it('44.1 kHz 音频用 PES 起点和帧序号计算时间戳', () => {
  const frame = Uint8Array.of(0xFF, 0xF1, 0x50, 0x80, 1, 0x20, 0xFC, 0xAB, 0xCD)
  const count = 18
  const bytes = new Uint8Array(frame.length * count)
  for (let index = 0; index < count; index++)
    bytes.set(frame, index * frame.length)

  const pts = 90_000
  const dts = 89_000
  const duration = 1024 * 90_000 / 44_100
  const adts = new AdtsStream()
  const split = bytes.length - 3
  adts.push(bytes.subarray(0, split), pts, dts)
  adts.push(bytes.subarray(split), 125_000, 124_000)
  expect(adts.take(257)?.map(frame => [frame.pts, frame.dts])).toEqual(
    Array.from({ length: count }, (_, index) => [pts + index * duration, dts + index * duration]),
  )
})
