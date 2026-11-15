import { microsecondsToSeconds, secondsToMicroseconds } from '@/utils/timebase'

const SEEK_GUARD_MICROSECONDS = 2

/** 帧时间两次微秒舍入误差小于 1µs，浏览器再截断不足 1µs；保留 2µs 避免退回前一帧。 */
export function toNativeSeekTime(time: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY
  if (time <= 0 || time >= end)
    return Math.min(time, end)
  return Math.min(microsecondsToSeconds(secondsToMicroseconds(time) + SEEK_GUARD_MICROSECONDS), end)
}
