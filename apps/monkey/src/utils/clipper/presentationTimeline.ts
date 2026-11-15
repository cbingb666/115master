import { roundTimestamp, secondsToMicroseconds } from '@/utils/timebase'

export interface PresentationTimeline {
  readonly time: number
  readonly originTimestamp: number
}

const TIMESTAMP_PERIOD = secondsToMicroseconds(2 ** 33 / 90_000, 'none')

export function unwrapTimestamp(timestamp: number, reference: number): number {
  return roundTimestamp(timestamp + Math.round((reference - timestamp) / TIMESTAMP_PERIOD) * TIMESTAMP_PERIOD)
}
