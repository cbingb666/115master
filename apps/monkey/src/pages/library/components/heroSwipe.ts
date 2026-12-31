const AXIS_THRESHOLD = 10
const FLICK_WINDOW_MS = 80

interface Point {
  x: number
  y: number
  time: number
}

export interface HeroPress {
  id: number
  start: Point
  samples: Point[]
  axis: 'pending' | 'horizontal' | 'scroll'
  canSwipe: boolean
  moved: boolean
}

export function trackHeroPress(press: HeroPress, point: Point) {
  const dx = point.x - press.start.x
  const dy = point.y - press.start.y
  if (!press.moved && Math.hypot(dx, dy) >= AXIS_THRESHOLD) {
    press.moved = true
    press.axis = press.canSwipe && Math.abs(dx) > Math.abs(dy) * 1.5 ? 'horizontal' : 'scroll'
  }

  press.samples.push(point)
  press.samples = press.samples.filter(sample => point.time - sample.time <= FLICK_WINDOW_MS)
  return dx
}

export function shouldAdvanceHero(press: HeroPress, dx: number, width: number) {
  if (press.axis !== 'horizontal' || width <= 0)
    return false
  if (Math.abs(dx) >= width * 0.22)
    return true
  if (Math.abs(dx) < 24)
    return false

  const first = press.samples[0]!
  const last = press.samples[press.samples.length - 1]!
  const time = last.time - first.time
  return time > 0 && (last.x - first.x) * Math.sign(dx) / time > 0.5
}
