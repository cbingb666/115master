import dayjs from 'dayjs'
import { expect, it } from 'vitest'
import { date, dateTime, duration, durationFromSeconds, fileSize, recentDateTime } from './index.ts'

it('dateTime', () => {
  const ms = dayjs('2024-01-15 09:30').valueOf()
  expect(dateTime(ms)).toBe('2024-01-15 09:30')
  expect(dateTime(Math.floor(ms / 1000))).toBe('2024-01-15 09:30')
  expect(dateTime('2024-01-15 09:30')).toBe('2024-01-15 09:30')
  expect(dateTime('')).toBe('')
  expect(dateTime('not-a-date')).toBe('')
})

it('date', () => {
  const ms = dayjs('2024-06-01').valueOf()
  expect(date(ms)).toBe('2024-06-01')
  expect(date(undefined)).toBe('')
})

it('recentDateTime', () => {
  const now = dayjs()
  expect(recentDateTime(now.valueOf())).toBe(now.format('HH:mm'))
  expect(recentDateTime(now.subtract(1, 'day').valueOf())).toBe(`昨天 ${now.subtract(1, 'day').format('HH:mm')}`)
  expect(recentDateTime(now.subtract(7, 'day').valueOf())).toBe(now.subtract(7, 'day').format('MM-DD HH:mm'))
  expect(recentDateTime(dayjs('2023-01-01 12:00').valueOf())).toBe('2023-01-01 12:00')
  expect(recentDateTime('')).toBe('')
})

it('duration', () => {
  expect(duration(150)).toBe('2小时 30分钟')
  expect(duration(45)).toBe('45分钟')
  expect(duration(0)).toBe('')
})

it.each([
  { seconds: undefined, expected: '--:--' },
  { seconds: Number.NaN, expected: '--:--' },
  { seconds: 0, expected: '00:00' },
  { seconds: 62.5, expected: '01:02' },
  { seconds: 3599.9996, expected: '59:59' },
  { seconds: 3600, expected: '01:00:00' },
  { seconds: 3723.9, expected: '01:02:03' },
])('durationFromSeconds displays $seconds as $expected', ({ seconds, expected }) => {
  expect(durationFromSeconds(seconds)).toBe(expected)
})

it('fileSize', () => {
  expect(fileSize(0)).toBe('未知')
  expect(fileSize(1024)).toBe('1 KB')
  expect(fileSize(1024 ** 2)).toBe('1 MB')
})

it('fileSize adapts decimal precision to the size and removes trailing zeros', () => {
  expect(fileSize(1014.44 * 1024 ** 2)).toBe('1014 MB')
  expect(fileSize(125.68 * 1024 ** 2)).toBe('126 MB')
  expect(fileSize(12.34 * 1024 ** 2)).toBe('12.3 MB')
  expect(fileSize(1.25 * 1024 ** 3)).toBe('1.25 GB')
  expect(fileSize(1.2 * 1024 ** 3)).toBe('1.2 GB')
  expect(fileSize(1 * 1024 ** 3)).toBe('1 GB')
  expect(fileSize(10 * 1024 ** 2)).toBe('10 MB')
  expect(fileSize(100 * 1024 ** 2)).toBe('100 MB')
  expect(fileSize(512)).toBe('0.5 KB')
  expect(fileSize(100)).toBe('0.1 KB')
  expect(fileSize(1023)).toBe('1 KB')
  expect(fileSize(16)).toBe('0.02 KB')
  expect(fileSize(10)).toBe('0.01 KB')
  expect(fileSize(5)).toBe('0.01 KB')
  expect(fileSize(1)).toBe('0.01 KB')
})
