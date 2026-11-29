import type { ThumbnailPreview } from '@115master/player-features'

type Observation = Extract<ThumbnailPreview, { kind: 'observe' }>

export interface PredictionRegion {
  center: number
  first: number
  last: number
}

const PREDICTION_LOOKAHEAD_MS = 200
const MAX_OBSERVATION_GAP_MS = 1000

export function getPredictionRegion({ count, center }: { count: number, center: number }): PredictionRegion | undefined {
  if (!count)
    return
  const radius = Math.ceil(count / 5)
  const clamped = Math.max(0, Math.min(count - 1, center))
  return { center: clamped, first: Math.max(0, clamped - radius), last: Math.min(count - 1, clamped + radius) }
}

export function predictPreviewTime({ observation, previous, samplingInterval, sampleCount, duration }: {
  observation: Observation
  previous: Observation | undefined
  samplingInterval: number
  sampleCount: number
  duration: number
}): number {
  const elapsed = previous ? observation.observedAt - previous.observedAt : 0
  const velocity = previous && elapsed > 0 && elapsed <= MAX_OBSERVATION_GAP_MS
    ? (observation.time - previous.time) / elapsed
    : 0
  const limit = Math.ceil(sampleCount / 5) * samplingInterval
  const offset = Math.max(-limit, Math.min(limit, velocity * PREDICTION_LOOKAHEAD_MS))
  return Math.max(0, Math.min(duration, observation.time + offset))
}

export function nextPredictionIndex({ region, covered, priorities }: {
  region: PredictionRegion
  covered: ReadonlySet<number>
  priorities: readonly number[]
}): number | undefined {
  if (!covered.has(region.center))
    return region.center
  let largest: { first: number, last: number } | undefined
  for (let first = region.first; first <= region.last;) {
    if (covered.has(first)) {
      first++
      continue
    }
    let last = first
    while (last < region.last && !covered.has(last + 1))
      last++
    if (!largest || last - first > largest.last - largest.first
      || (last - first === largest.last - largest.first && priorities[first]! < priorities[largest.first]!)) {
      largest = { first, last }
    }
    first = last + 1
  }
  if (!largest)
    return
  const third = Math.floor((largest.last - largest.first + 1) / 3)
  let candidate = largest.first + third
  for (let index = candidate + 1; index <= largest.last - third; index++) {
    if (priorities[index]! < priorities[candidate]!)
      candidate = index
  }
  return candidate
}
