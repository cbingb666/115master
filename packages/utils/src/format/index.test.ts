import dayjs from 'dayjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { date, dateTime, duration, durationFromSeconds, fileSize, recentDateTime } from './index.ts'

afterEach(() => {
  vi.useRealTimers()
})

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

describe('recentDateTime', () => {
  it('formats same-day, yesterday, same-year, and older timestamps with a frozen clock', () => {
    vi.useFakeTimers()
    vi.setSystemTime(dayjs('2026-06-15 12:00').toDate())

    expect(recentDateTime(dayjs('2026-06-15 08:30').valueOf())).toBe('08:30')
    expect(recentDateTime(dayjs('2026-06-14 21:15').valueOf())).toBe('昨天 21:15')
    expect(recentDateTime(dayjs('2026-06-08 12:00').valueOf())).toBe('06-08 12:00')
    expect(recentDateTime(dayjs('2026-05-01 09:45').valueOf())).toBe('05-01 09:45')
    expect(recentDateTime(dayjs('2023-01-01 12:00').valueOf())).toBe('2023-01-01 12:00')
    expect(recentDateTime('')).toBe('')
  })

  it('includes the year for timestamps within 7 days that cross into the previous year', () => {
    vi.useFakeTimers()
    vi.setSystemTime(dayjs('2027-01-03 12:00').toDate())

    expect(recentDateTime(dayjs('2027-01-03 09:15').valueOf())).toBe('09:15')
    expect(recentDateTime(dayjs('2027-01-02 18:00').valueOf())).toBe('昨天 18:00')
    expect(recentDateTime(dayjs('2027-01-01 09:00').valueOf())).toBe('01-01 09:00')
    expect(recentDateTime(dayjs('2026-12-27 12:00').valueOf())).toBe('2026-12-27 12:00')
    expect(recentDateTime(dayjs('2026-12-20 12:00').valueOf())).toBe('2026-12-20 12:00')

    vi.setSystemTime(dayjs('2027-01-01 12:00').toDate())
    expect(recentDateTime(dayjs('2026-12-31 23:30').valueOf())).toBe('昨天 23:30')
    expect(recentDateTime(dayjs('2026-12-30 12:00').valueOf())).toBe('2026-12-30 12:00')
  })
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
