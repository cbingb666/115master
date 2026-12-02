import type { Point, PointerMotion } from '../pointerDrag'
import { describe, expect, it } from 'vitest'
import { dragIntent, recordPointerMotion, releaseNavigateDrag, releaseVelocity, shouldDismiss } from '../pointerDrag'

const still: Point = { x: 0, y: 0 }

type TimedPoint = [time: number, x: number, y?: number]

function recordPath(moves: TimedPoint[], start: Point = still): PointerMotion {
  return moves.reduce<PointerMotion>(
    (motion, [time, x, y = 0]) => recordPointerMotion(motion, { x, y }, time),
    [{ ...start, time: 0 }],
  )
}

function releaseDrag(
  moves: TimedPoint[],
  releasedAt: number,
  { pointerType = 'mouse', pageDistance = 1457, startOffset = 0 }: {
    pointerType?: string
    pageDistance?: number
    startOffset?: number
  } = {},
) {
  const motion = recordPath(moves)
  const [latest] = motion
  const offset = { x: latest.x, y: latest.y }
  const velocity = releaseVelocity(motion, releasedAt)
  return releaseNavigateDrag({ offset, velocity, startOffset, pageDistance, pointerType })
}

describe('lightbox pointer intent', () => {
  it('recognizes mouse dominant axis after movement exceeds 5px', () => {
    expect(dragIntent({ x: -5, y: 0 }, 'mouse')).toBe('tap')
    expect(dragIntent({ x: 0, y: 5 }, 'mouse')).toBe('tap')
    expect(dragIntent({ x: -6, y: -6 }, 'mouse')).toBe('navigate')
    expect(dragIntent({ x: -9, y: -8 }, 'mouse')).toBe('navigate')
    expect(dragIntent({ x: -8, y: -9 }, 'mouse')).toBe('dismiss')
  })

  it('distinguishes touch and pen axes with an undecided diagonal zone', () => {
    expect(dragIntent({ x: 4, y: 5 }, 'touch')).toBe('tap')
    expect(dragIntent({ x: 34, y: 38 }, 'touch')).toBe('undecided')
    expect(dragIntent({ x: 70, y: 19 }, 'touch')).toBe('navigate')
    expect(dragIntent({ x: 30, y: 64 }, 'touch')).toBe('dismiss')
    expect(dragIntent({ x: 4, y: 4 }, 'pen')).toBe('tap')
    expect(dragIntent({ x: 10, y: 10 }, 'pen')).toBe('undecided')
  })
})

describe('lightbox mouse navigation', () => {
  it('switches slides on a deliberate 150px ease-out drag', () => {
    const moves: TimedPoint[] = Array.from({ length: 15 }, (_, index) => {
      const progress = (index + 1) / 15
      const eased = 1 - (1 - progress) ** 3
      return [(index + 1) * 24, Math.round(-150 * eased)]
    })

    expect(releaseDrag(moves, 410).direction).toBe(1)
  })

  it('snaps back after a short 96px paused drag', () => {
    const moves: TimedPoint[] = Array.from({ length: 14 }, (_, index) => {
      const time = (index + 1) * 25
      return [time, Math.round(-96 * time / 350)]
    })

    expect(releaseDrag(moves, 450).direction).toBeUndefined()
    expect(releaseDrag(moves, 450, { pageDistance: 917 }).direction).toBeUndefined()
  })

  it('switches slides after holding before a quick flick', () => {
    const moves: TimedPoint[] = [[260, -12], [276, -30], [292, -46]]

    expect(releaseDrag(moves, 308).direction).toBe(1)
  })

  it('switches slides on a 30fps frame-dropped flick', () => {
    const moves: TimedPoint[] = [[40, -16], [80, -36]]

    expect(releaseDrag(moves, 110).direction).toBe(1)
  })

  it('switches slides on a single-step flick', () => {
    expect(releaseDrag([[24, -26]], 40).direction).toBe(1)
    expect(releaseDrag([[24, -26]], 120).direction).toBeUndefined()
  })

  it.each([60, 120, 240])('recognizes a short continuous mouse flick at %dHz', (rate) => {
    const delay = 1000 / rate
    const moves: TimedPoint[] = []
    for (let time = delay; time < 48; time += delay)
      moves.push([time, Math.round(-0.5 * time)])
    moves.push([48, -24])

    expect(releaseDrag(moves, 54).direction).toBe(1)
  })

  it('ignores small finger-lift recoil on fast whips unless paused or disproportionate', () => {
    const micro = releaseDrag([[16, -18], [32, -34], [40, -33]], 48)
    expect(micro.direction).toBe(1)
    expect(micro.velocity).toBeLessThan(-500)

    const whipRecoil = releaseDrag([[16, -55], [32, -110], [40, -106]], 44)
    expect(whipRecoil.direction).toBe(1)
    expect(whipRecoil.velocity).toBeLessThan(-2000)

    const highRateSteps: TimedPoint[] = Array.from({ length: 10 }, (_, index) => [
      (index + 1) * 4,
      -(index + 1) * 9,
    ])
    highRateSteps.push([44, -87])
    expect(releaseDrag(highRateSteps, 48).direction).toBe(1)

    const multiFrameRecoil: TimedPoint[] = [
      ...Array.from({ length: 10 }, (_, index): TimedPoint => [(index + 1) * 4, -(index + 1) * 9]),
      [44, -89],
      [48, -87],
    ]
    expect(releaseDrag(multiFrameRecoil, 52).direction).toBe(1)

    const plateauRecoil: TimedPoint[] = [[16, -55, 0], [32, -110, 0], [36, -110, 2], [40, -108, 3]]
    expect(releaseDrag(plateauRecoil, 44).direction).toBe(1)

    const pausedJitter = releaseDrag([[16, -36], [96, -35]], 100)
    expect(pausedJitter.direction).toBeUndefined()
    expect(pausedJitter.velocity).toBe(0)

    expect(releaseDrag([[16, -8], [32, -14], [40, -9]], 44).direction).toBeUndefined()
  })

  it('does not turn slow-drag micro-jitter or perpendicular pause drift into a flick', () => {
    expect(releaseDrag([[100, -25], [200, -50], [320, -51], [328, -54]], 336).direction).toBeUndefined()
    expect(releaseDrag([[200, -50], [400, -50], [404, -49], [408, -51]], 428).direction).toBeUndefined()
    expect(releaseDrag([[100, -20], [200, -40], [204, -39], [208, -42]], 220, { pointerType: 'touch', pageDistance: 390 }).direction).toBeUndefined()
    expect(releaseDrag([[16, -60, 0], [95, -60, 1]], 170).direction).toBeUndefined()

    const dismissJitter = recordPath([[100, 0, 12], [200, 0, 25], [320, 0, 26], [324, 0, 27]])
    expect(shouldDismiss({ x: 0, y: 27 }, releaseVelocity(dismissJitter, 340), 'mouse')).toBe(false)

    const dismissPauseDrift = recordPath([[16, 0, 40], [95, 1, 40]])
    expect(shouldDismiss({ x: 1, y: 40 }, releaseVelocity(dismissPauseDrift, 170), 'mouse')).toBe(false)
  })

  it('cancels a flick when the pointer reverses meaningfully at release', () => {
    const moves: TimedPoint[] = [[16, -24], [32, -44], [40, -34]]

    expect(releaseDrag(moves, 44).direction).toBeUndefined()
  })

  it('keeps fast curved mouse flicks and hold-then-whip single-frame switches', () => {
    expect(releaseDrag([[150, -100]], 166).direction).toBe(1)
    expect(releaseDrag([[140, -30]], 150).direction).toBeUndefined()
    expect(releaseNavigateDrag({
      offset: { x: -60, y: 20 },
      velocity: { x: -500, y: 700 },
      startOffset: 0,
      pageDistance: 1457,
      pointerType: 'mouse',
    }).direction).toBe(1)
  })

  it('handles mid-transition grabs and double-flicks cleanly', () => {
    expect(releaseDrag([[10, 6], [50, 50]], 205, { startOffset: 900 }).direction).toBe(-1)
    expect(releaseDrag([[10, 6], [50, 12]], 205, { startOffset: 200 }).direction).toBeUndefined()
    expect(releaseDrag([[12, -12], [24, -28]], 36, { startOffset: 900 }).direction).toBe(1)
    expect(releaseDrag([[30, 60], [180, 150]], 300, { startOffset: 200 }).direction).toBe(-1)
    expect(releaseDrag([[30, -90], [200, -180]], 320, { startOffset: 30 }).direction).toBe(1)
  })

  it('requires elapsed time between distinct positions to estimate velocity', () => {
    const sameTime = recordPath([[0, -30]])
    expect(releaseVelocity(sameTime, 10)).toEqual(still)

    const outOfOrder = recordPath([[20, -24], [10, -40]])
    expect(outOfOrder[0]).toEqual({ x: -24, y: 0, time: 20 })

    const updatedSameTime = recordPath([[20, -16], [20, -28]])
    expect(updatedSameTime[0]).toEqual({ x: -28, y: 0, time: 20 })
    expect(releaseVelocity(updatedSameTime, 24).x).toBe(-1400)
  })

  it('zeros velocity after a release pause', () => {
    const paused = recordPath([[16, -20], [32, -40]])
    expect(releaseVelocity(paused, 112)).toEqual(still)
  })
})

describe('lightbox touch and pen navigation', () => {
  it.each([
    ['touch', 390, 72, -1],
    ['touch', 1440, -96, 1],
    ['pen', 160, 36, undefined],
    ['touch', 160, -36, undefined],
  ])('uses bounded distance thresholds for slow %s drags on a %dpx stage', (pointerType, pageDistance, x, direction) => {
    expect(releaseNavigateDrag({
      offset: { x, y: 0 },
      velocity: still,
      startOffset: 0,
      pageDistance,
      pointerType,
    }).direction).toBe(direction)
  })

  it('accepts a short touch flick with one move and ignores paused release', () => {
    expect(releaseDrag([[20, -42, 2]], 31, { pointerType: 'touch', pageDistance: 390 }).direction).toBe(1)
    expect(releaseDrag([[20, -42, 2]], 100, { pointerType: 'touch', pageDistance: 390 }).direction).toBeUndefined()
  })

  it.each([60, 120, 240])('recognizes the same short touch flick at %dHz', (rate) => {
    const delay = 1000 / rate
    const moves: TimedPoint[] = []
    for (let time = delay; time < 48; time += delay)
      moves.push([time, Math.round(-0.75 * time)])
    moves.push([48, -36])

    expect(releaseDrag(moves, 51, { pointerType: 'touch', pageDistance: 390 }).direction).toBe(1)
  })

  it('rejects touch flicks that reverse or move too little', () => {
    expect(releaseDrag([[25, -40], [30, -30]], 30, { pointerType: 'touch', pageDistance: 390 }).direction).toBeUndefined()
    expect(releaseNavigateDrag({
      offset: { x: 12, y: 2 },
      velocity: { x: 1200, y: 200 },
      startOffset: 0,
      pageDistance: 390,
      pointerType: 'touch',
    }).direction).toBeUndefined()
  })
})

describe('lightbox vertical dismiss', () => {
  it('dismisses on a mouse quick flick even with a release gap', () => {
    const motion = recordPath([[16, 1, 14], [32, 2, 26]])
    const velocity = releaseVelocity(motion, 68)

    expect(shouldDismiss({ x: 2, y: 26 }, velocity, 'mouse')).toBe(true)
  })

  it('dismisses on a curved diagonal mouse pull', () => {
    expect(shouldDismiss({ x: 70, y: 55 }, still, 'mouse')).toBe(true)
    expect(shouldDismiss({ x: 140, y: 100 }, still, 'mouse')).toBe(true)
    expect(shouldDismiss({ x: 10, y: 30 }, still, 'mouse')).toBe(false)
  })

  it('ignores small vertical recoil and wrist curve on a fast mouse dismiss flick', () => {
    const micro = recordPath([[16, 0, 14], [32, 0, 28], [40, 0, 27]])
    expect(shouldDismiss({ x: 0, y: 27 }, releaseVelocity(micro, 48), 'mouse')).toBe(true)

    const recoil = recordPath([[8, 0, 15], [16, 0, 30], [24, 0, 45], [28, 0, 41]])
    expect(shouldDismiss({ x: 0, y: 41 }, releaseVelocity(recoil, 32), 'mouse')).toBe(true)

    expect(shouldDismiss({ x: 18, y: 36 }, { x: 500, y: 360 }, 'mouse')).toBe(true)
    expect(shouldDismiss({ x: 0, y: 30 }, releaseVelocity(recordPath([[140, 0, 30]]), 150), 'mouse')).toBe(false)
  })

  it('preserves touch dismiss threshold and diagonal cancellation', () => {
    expect(shouldDismiss({ x: 75, y: 64 }, still, 'touch')).toBe(false)
    expect(shouldDismiss({ x: 30, y: 64 }, still, 'touch')).toBe(true)
    expect(shouldDismiss({ x: 110, y: 100 }, still, 'touch')).toBe(true)
  })
})
