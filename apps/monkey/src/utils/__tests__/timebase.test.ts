import { expect, it } from 'vitest'
import { microsecondsToSeconds, millisecondsToSeconds, roundTimestamp, secondsToMicroseconds, secondsToMilliseconds, secTimebase, timebaseConvert } from '../timebase'

it.each([
  { seconds: 0, microseconds: 0 },
  { seconds: 2.033333, microseconds: 2_033_333 },
  { seconds: 3600.125, microseconds: 3_600_125_000 },
  { seconds: -0.001, microseconds: -1000 },
])('秒与微秒转换保留 $seconds 秒的整数微秒边界', ({ seconds, microseconds }) => {
  expect(secondsToMicroseconds(seconds)).toBe(microseconds)
  expect(microsecondsToSeconds(microseconds)).toBe(seconds)
})

it('毫秒取整策略区分字幕比较与 AV 跳转，反向转换不丢精度', () => {
  expect(secondsToMilliseconds(1.2349)).toBe(1235)
  expect(secondsToMilliseconds(1.2349, 'floor')).toBe(1234)
  expect(secondsToMilliseconds(1.2349, 'none')).toBeCloseTo(1234.9, 10)
  expect(millisecondsToSeconds(1234.9)).toBe(1.2349)
})

it('分片时长余量与 PTS 回绕周期允许显式保留亚微秒精度', () => {
  expect(secondsToMicroseconds(1001 / 30000, 'none')).toBeCloseTo(33_366.6666666667, 8)
  expect(secondsToMicroseconds(2 ** 33 / 90_000, 'none')).toBeCloseTo(95_443_717_688.88889, 4)
})

it.each([
  { value: 1.75, nearest: 2, floor: 1 },
  { value: -1.75, nearest: -2, floor: -2 },
  { value: -1.25, nearest: -1, floor: -2 },
])('统一取整策略正确处理 $value', ({ value, nearest, floor }) => {
  expect(roundTimestamp(value)).toBe(nearest)
  expect(roundTimestamp(value, 'floor')).toBe(floor)
  expect(roundTimestamp(value, 'none')).toBe(value)
})

it('通用时间基转换保留 90kHz PTS，并支持明确选择目标取整', () => {
  expect(timebaseConvert(90_090, { num: 1, den: 90_000 }, secTimebase)).toBe(1.001)
  expect(timebaseConvert(1.2349, secTimebase, { num: 1, den: 1000 }, 'floor')).toBe(1234)
})
