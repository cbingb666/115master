export interface Point {
  x: number
  y: number
}

type MotionSample = Point & { time: number }

export type PointerMotion = [MotionSample, ...MotionSample[]]

const mouseDragSlop = 5
const mouseVelocityWindow = 100
const mouseProjectionTime = 30

function dragThresholds(pointerType: string) {
  return pointerType === 'touch'
    ? { slop: 8, distanceRatio: 0.14, maxDistance: 80, flickDistance: 28, flickSpeed: 520 }
    : { slop: mouseDragSlop, distanceRatio: 0.075, maxDistance: 88, flickDistance: 22, flickSpeed: 450 }
}

export function dragIntent(offset: Point, pointerType: string) {
  const x = Math.abs(offset.x)
  const y = Math.abs(offset.y)
  if (Math.max(x, y) < dragThresholds(pointerType).slop)
    return 'tap'
  if (x >= y * 1.2)
    return 'navigate'
  if (y >= x * 1.3)
    return 'dismiss'
  return 'undecided'
}

export function mouseDragIntent(offset: Point) {
  const x = Math.abs(offset.x)
  const y = Math.abs(offset.y)
  if (Math.max(x, y) <= mouseDragSlop)
    return 'tap'
  return x >= y ? 'navigate' : 'dismiss'
}

export function recordPointerMotion(motion: PointerMotion, point: Point, time: number): PointerMotion {
  const [latest] = motion
  if (time <= latest.time || (point.x === latest.x && point.y === latest.y))
    return motion
  const recent = motion.slice(1, 15).filter(sample => time - sample.time <= 64)
  return [{ ...point, time }, latest, ...recent]
}

export function recordMouseMotion(motion: PointerMotion, sample: MotionSample): PointerMotion {
  return [sample, ...motion.filter(previous => sample.time - previous.time < mouseVelocityWindow)]
}

export function releaseMouseDrag({ offset, motion, end, startOffset, pageDistance }: {
  offset: Point
  motion: PointerMotion
  end: MotionSample
  startOffset: number
  pageDistance: number
}): { direction: -1 | 1 | undefined, velocity: number } {
  if (!offset.x && !offset.y)
    return { direction: undefined, velocity: 0 }
  const recent = recordMouseMotion(motion, end)
  const oldest = recent[recent.length - 1] ?? end
  const elapsed = end.time - oldest.time
  const movement = end.x - oldest.x
  const projection = recent.length >= 4 && elapsed > 0 && Math.abs(movement) > 3
    ? movement * mouseProjectionTime / elapsed
    : 0
  const flick = Math.abs(projection) > 10
  const continuesSwipe = flick && projection * startOffset < 0
  const projected = (continuesSwipe ? 0 : startOffset) + Math.max(-pageDistance, Math.min(pageDistance, offset.x)) + projection
  const halfway = pageDistance / 2
  let direction: -1 | 1 | undefined
  if (projected < -halfway)
    direction = 1
  else if (projected >= halfway)
    direction = -1
  else if (flick)
    direction = projection < 0 ? 1 : -1
  return { direction, velocity: projection * 1000 / mouseProjectionTime }
}

function axisVelocity(motion: PointerMotion, axis: keyof Point, releasedAt: number) {
  const [latest, ...earlier] = motion
  let oldest = latest
  let direction = 0
  for (const sample of earlier) {
    const step = Math.sign(oldest[axis] - sample[axis])
    if (step && direction && step !== direction)
      break
    direction ||= step
    oldest = sample
  }
  if (!direction)
    return 0
  return (latest[axis] - oldest[axis]) * 1000 / (releasedAt - oldest.time)
}

export function releaseVelocity(motion: PointerMotion, releasedAt: number): Point {
  const [latest, previous] = motion
  if (!previous || releasedAt < latest.time || releasedAt - latest.time > 60 || latest.time - previous.time > 100)
    return { x: 0, y: 0 }

  return { x: axisVelocity(motion, 'x', releasedAt), y: axisVelocity(motion, 'y', releasedAt) }
}

function isFlick(offset: number, velocity: number, pointerType: string) {
  const { flickDistance, flickSpeed } = dragThresholds(pointerType)
  return Math.abs(offset) >= flickDistance && velocity * Math.sign(offset) >= flickSpeed
}

export function swipeDirection(offset: Point, velocity: Point, width: number, pointerType: string): -1 | 1 | undefined {
  const { distanceRatio, maxDistance } = dragThresholds(pointerType)
  const distance = Math.min(maxDistance, Math.max(44, width * distanceRatio))
  if (Math.abs(offset.x) >= distance || (Math.abs(velocity.x) >= Math.abs(velocity.y) && isFlick(offset.x, velocity.x, pointerType)))
    return offset.x < 0 ? 1 : -1
}

export function shouldDismiss(offset: Point, velocity: Point, pointerType: string) {
  return Math.abs(offset.y) > Math.abs(offset.x)
    && (Math.abs(offset.y) > 50 || (Math.abs(velocity.y) > Math.abs(velocity.x) && isFlick(offset.y, velocity.y, pointerType)))
}
