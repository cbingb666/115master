export interface Point {
  x: number
  y: number
}

type MotionSample = Point & { time: number }

export type PointerMotion = [MotionSample, ...MotionSample[]]

const motionWindowMs = 100
const maxMotionSamples = 24
const releasePauseMs = 80
const releaseGraceMs = 24
const recoilLimitPx = 6
const minVelocityDistance = 8
const minVelocitySpanMs = 16

function dragThresholds(pointerType: string) {
  return pointerType === 'touch'
    ? {
        slop: 8,
        navigateRatio: 0.14,
        navigateMin: 44,
        navigateMax: 80,
        flickDistance: 28,
        flickSpeed: 520,
        dismissDistance: 50,
        dismissFlickDistance: 24,
        dismissFlickSpeed: 380,
      }
    : {
        slop: 5,
        navigateRatio: 0.1,
        navigateMin: 108,
        navigateMax: 140,
        flickDistance: 18,
        flickSpeed: 320,
        dismissDistance: 48,
        dismissFlickDistance: 18,
        dismissFlickSpeed: 240,
      }
}

export function dragIntent(offset: Point, pointerType: string) {
  const x = Math.abs(offset.x)
  const y = Math.abs(offset.y)
  const { slop } = dragThresholds(pointerType)
  if (pointerType === 'mouse') {
    if (Math.max(x, y) <= slop)
      return 'tap'
    return x >= y ? 'navigate' : 'dismiss'
  }
  if (Math.max(x, y) < slop)
    return 'tap'
  if (x >= y * 1.2)
    return 'navigate'
  if (y >= x * 1.3)
    return 'dismiss'
  return 'undecided'
}

export function recordPointerMotion(motion: PointerMotion, point: Point, time: number): PointerMotion {
  const [latest] = motion
  if (time < latest.time)
    return motion
  if (time === latest.time) {
    if (point.x === latest.x && point.y === latest.y)
      return motion
    return [{ ...point, time }, ...motion.slice(1)]
  }
  if (point.x === latest.x && point.y === latest.y)
    return motion
  const recent = motion.slice(1, maxMotionSamples).filter(sample => time - sample.time <= motionWindowMs)
  return [{ ...point, time }, latest, ...recent]
}

function monotonicRun(motion: PointerMotion, startIndex: number, axis: keyof Point) {
  let oldestIndex = startIndex
  let plateauIndex = startIndex
  let direction = 0
  let current = motion[startIndex]
  for (let index = startIndex + 1; index < motion.length; index++) {
    const sample = motion[index]
    if (!current || !sample)
      break
    const step = Math.sign(current[axis] - sample[axis])
    if (step && direction && step !== direction)
      break
    if (step) {
      direction ||= step
      oldestIndex = index
    }
    plateauIndex = index
    current = sample
  }
  return { oldestIndex, plateauIndex, direction }
}

function axisVelocity(motion: PointerMotion, axis: keyof Point, releasedAt: number) {
  let headIndex = 0
  while (headIndex + 1 < motion.length && motion[headIndex]?.[axis] === motion[headIndex + 1]?.[axis])
    headIndex += 1

  let run = monotonicRun(motion, headIndex, axis)
  if (!run.direction)
    return 0

  if (run.plateauIndex + 1 < motion.length) {
    const headSample = motion[headIndex]
    const peakSample = motion[run.plateauIndex]
    if (headSample && peakSample) {
      const tailDisplacement = headSample[axis] - peakSample[axis]
      if (Math.abs(tailDisplacement) <= recoilLimitPx) {
        const prior = monotonicRun(motion, run.plateauIndex, axis)
        const priorOldest = motion[prior.oldestIndex]
        if (prior.direction && priorOldest && Math.abs(peakSample[axis] - priorOldest[axis]) >= Math.max(2, Math.abs(tailDisplacement) * 4)) {
          headIndex = run.plateauIndex
          run = prior
        }
      }
    }
  }

  const head = motion[headIndex]
  const oldest = motion[run.oldestIndex]
  if (!head || !oldest || releasedAt - head.time >= releasePauseMs)
    return 0
  const displacement = head[axis] - oldest[axis]
  if (Math.abs(displacement) < minVelocityDistance)
    return 0
  const movementTime = head.time - oldest.time
  if (movementTime <= 0)
    return 0
  const pause = Math.max(0, releasedAt - head.time - releaseGraceMs)
  return displacement * 1000 / (Math.max(minVelocitySpanMs, movementTime) + pause)
}

export function releaseVelocity(motion: PointerMotion, releasedAt: number): Point {
  const [latest, previous] = motion
  if (!previous || releasedAt < latest.time || releasedAt - latest.time >= releasePauseMs)
    return { x: 0, y: 0 }

  return { x: axisVelocity(motion, 'x', releasedAt), y: axisVelocity(motion, 'y', releasedAt) }
}

export function releaseNavigateDrag({ offset, velocity, startOffset, pageDistance, pointerType }: {
  offset: Point
  velocity: Point
  startOffset: number
  pageDistance: number
  pointerType: string
}): { direction: -1 | 1 | undefined, velocity: number } {
  const { navigateRatio, navigateMin, navigateMax, flickDistance, flickSpeed } = dragThresholds(pointerType)
  const threshold = Math.min(pageDistance / 2, Math.min(navigateMax, Math.max(navigateMin, pageDistance * navigateRatio)))
  const axisMatch = pointerType === 'mouse'
    ? Math.abs(offset.x) >= Math.abs(offset.y) * 0.6
    : Math.abs(velocity.x) >= Math.abs(velocity.y)
  const flick = axisMatch
    && Math.abs(offset.x) >= flickDistance
    && velocity.x * Math.sign(offset.x) >= flickSpeed
  if (flick)
    return { direction: offset.x < 0 ? 1 : -1, velocity: velocity.x }

  const totalOffset = startOffset + Math.max(-pageDistance, Math.min(pageDistance, offset.x))
  if (Math.abs(totalOffset) >= pageDistance / 2 || (Math.abs(totalOffset) >= threshold && Math.abs(offset.x) >= threshold && Math.sign(offset.x) === Math.sign(totalOffset)))
    return { direction: totalOffset < 0 ? 1 : -1, velocity: velocity.x }
  return { direction: undefined, velocity: 0 }
}

export function shouldDismiss(offset: Point, velocity: Point, pointerType: string) {
  const { dismissDistance, dismissFlickDistance, dismissFlickSpeed } = dragThresholds(pointerType)
  const absY = Math.abs(offset.y)
  const absX = Math.abs(offset.x)
  if (absY >= dismissDistance * 2)
    return true
  const axisRatio = pointerType === 'touch' ? 1 : 0.6
  if (absY >= dismissDistance && absY >= absX * axisRatio)
    return true
  const flickAxisMatch = pointerType === 'mouse'
    ? absY >= absX * axisRatio
    : Math.abs(velocity.y) >= Math.abs(velocity.x)
  return absY >= dismissFlickDistance
    && flickAxisMatch
    && velocity.y * Math.sign(offset.y) >= dismissFlickSpeed
}
