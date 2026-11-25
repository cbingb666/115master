import { time as timeUtils } from '@115master/utils'

export interface PresentationTimeline {
  readonly time: number
  readonly originTimestamp: number
}

const TIMESTAMP_PERIOD = timeUtils.secondsToMicroseconds(2 ** 33 / 90_000, 'none')

export function unwrapTimestamp(timestamp: number, reference: number): number {
  return timeUtils.roundTimestamp(timestamp + Math.round((reference - timestamp) / TIMESTAMP_PERIOD) * TIMESTAMP_PERIOD)
}
