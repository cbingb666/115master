import type { PointerMotion } from '../pointerDrag'
import { describe, expect, it } from 'vitest'
import { dragIntent, mouseDragIntent, recordMouseMotion, recordPointerMotion, releaseMouseDrag, releaseVelocity, shouldDismiss, swipeDirection } from '../pointerDrag'

const still = { x: 0, y: 0 }

type MouseSample = [time: number, x: number]

function releaseMouse(offset: number, moves: MouseSample[], [time, x]: MouseSample, { pageDistance = 1457, startOffset = 0 } = {}) {
  const motion = moves.reduce<PointerMotion>(
    (samples, [time, x]) => recordMouseMotion(samples, { x, y: 0, time }),
    [{ ...still, time: 0 }],
  )
  return releaseMouseDrag({ offset: { x: offset, y: 0 }, motion, end: { x, y: 0, time }, startOffset, pageDistance }).direction
}

describe('lightbox mouse navigation', () => {
  it('recognizes the dominant axis only after movement exceeds 5px', () => {
    expect(mouseDragIntent({ x: -5, y: 0 })).toBe('tap')
    expect(mouseDragIntent({ x: -6, y: -6 })).toBe('navigate')
    expect(mouseDragIntent({ x: -9, y: -8 })).toBe('navigate')
    expect(mouseDragIntent({ x: -8, y: -9 })).toBe('dismiss')
  })

  it('returns to the current page after a 96px drag over 350ms', () => {
    const moves: MouseSample[] = Array.from({ length: 13 }, (_, index) => {
      const time = (index + 1) * 25
      return [time, Math.round(-96 * time / 350)]
    })

    expect(releaseMouse(-82, moves, [350, -96])).toBeUndefined()
  })

  it.each([
    [-722, undefined],
    [-729, 1],
    [722, undefined],
    [729, -1],
  ])('selects the closest page after a slow %dpx drag', (offset, direction) => {
    const activation = Math.sign(offset) * 6
    expect(releaseMouse(offset, [[10, activation], [300, offset + activation]], [450, offset + activation])).toBe(direction)
  })

  it('uses the earlier page at exactly half the page distance', () => {
    expect(releaseMouse(-729, [[10, -6], [300, -735]], [450, -735], { pageDistance: 1458 })).toBeUndefined()
    expect(releaseMouse(729, [[10, 6], [300, 735]], [450, 735], { pageDistance: 1458 })).toBe(-1)
  })

  it('starts from the visible track position when grabbing a running transition', () => {
    expect(releaseMouse(50, [[10, 6], [50, 56]], [205, 56], { startOffset: 900 })).toBe(-1)
  })

  it('advances again after a second quick flick in the same direction', () => {
    expect(releaseMouse(-30, [[8, -6], [16, -18], [24, -36]], [32, -36], { startOffset: 900 })).toBe(1)
  })

  it('projects release velocity across the halfway point even below the flick threshold', () => {
    expect(releaseMouse(-95, [[10, -7], [110, -96], [120, -99], [130, -102]], [140, -103], { pageDistance: 200 })).toBe(1)
    expect(releaseMouse(-95, [[10, -7], [110, -107], [120, -105], [130, -102]], [140, -100], { pageDistance: 200 })).toBeUndefined()
  })

  it.each([60, 120, 240])('recognizes a short continuous flick at %dHz', (rate) => {
    const delay = 1000 / rate
    const moves: MouseSample[] = []
    for (let time = delay; time < 45; time += delay)
      moves.push([time, Math.round(-0.4 * time)])
    moves.push([45, -18])

    expect(releaseMouse(-11, moves, [48, -18])).toBe(1)
  })

  it('keeps the current page after one move, jitter, or a pause', () => {
    expect(releaseMouse(0, [[20, -36]], [31, -36])).toBeUndefined()
    expect(releaseMouse(1, [[10, -13], [20, 8], [30, -12]], [35, -3])).toBeUndefined()
    expect(releaseMouse(-22, [[4, -12], [9, -25], [16, -34]], [116, -34])).toBeUndefined()
  })

  it('stays on the current page when no movement follows activation', () => {
    expect(releaseMouse(0, [[8, -3], [20, -28]], [24, -28])).toBeUndefined()
  })

  it('requires four samples in the recent window including mouseup', () => {
    expect(releaseMouse(-12, [[8, -6], [16, -18]], [24, -18])).toBe(1)
    expect(releaseMouse(-12, [[110, -6], [120, -18]], [130, -18])).toBeUndefined()
  })

  it('requires movement over time and a flick projection strictly above 10px', () => {
    expect(releaseMouse(-10, [[0, -6], [0, -16]], [0, -16])).toBeUndefined()
    const moves: MouseSample[] = [[5, -6], [15, -10], [25, -10]]
    expect(releaseMouse(-4, moves, [30, -10])).toBeUndefined()
    expect(releaseMouse(-4, moves, [30, -11])).toBe(1)
  })

  it('can flick opposite the drag when the recent movement reverses', () => {
    expect(releaseMouse(-14, [[10, -7], [110, -44], [120, -33], [130, -21]], [140, -16])).toBe(-1)
  })
})

describe('lightbox pointer drags', () => {
  it.each([
    ['touch', 390, 72, -1],
    ['touch', 1440, -96, 1],
    ['pen', 160, 36, undefined],
    ['touch', 160, -36, undefined],
  ])('uses a bounded distance for slow %s drags on a %dpx stage', (pointerType, width, x, direction) => {
    expect(swipeDirection({ x, y: 0 }, still, width, pointerType)).toBe(direction)
  })

  it('accepts a short touch flick with one move', () => {
    const offset = { x: -42, y: 2 }
    const motion = recordPointerMotion([{ ...still, time: 0 }], offset, 20)

    expect(swipeDirection(offset, releaseVelocity(motion, 31), 390, 'touch')).toBe(1)
    expect(swipeDirection(offset, releaseVelocity(motion, 100), 390, 'touch')).toBeUndefined()
  })

  it.each([60, 120, 240])('recognizes the same short touch flick at %dHz', (rate) => {
    const delay = 1000 / rate
    const speed = 0.75
    const duration = 48
    const offset = { x: -36, y: 0 }
    let motion: PointerMotion = [{ ...still, time: 0 }]
    for (let time = delay; time < duration; time += delay)
      motion = recordPointerMotion(motion, { x: Math.round(-speed * time), y: 0 }, time)
    motion = recordPointerMotion(motion, offset, duration)

    const velocity = releaseVelocity(motion, duration + 3)
    expect(swipeDirection(offset, velocity, 390, 'touch')).toBe(1)
  })

  it('avoids flicking when the pointer reverses at release', () => {
    const swiped = recordPointerMotion([{ ...still, time: 0 }], { x: -40, y: 0 }, 25)
    const offset = { x: -30, y: 0 }
    const released = recordPointerMotion(swiped, offset, 30)

    expect(swipeDirection(offset, releaseVelocity(released, 30), 390, 'touch')).toBeUndefined()
  })

  it('requires movement between two different times to estimate velocity', () => {
    const offset = { x: -30, y: 0 }
    const motion = recordPointerMotion([{ ...still, time: 0 }], offset, 0)

    expect(swipeDirection(offset, releaseVelocity(motion, 10), 390, 'touch')).toBeUndefined()
    expect(swipeDirection({ x: 12, y: 2 }, { x: 1200, y: 200 }, 390, 'touch')).toBeUndefined()
  })

  it('distinguishes vertical dismissal from diagonal movement and jitter', () => {
    expect(dragIntent({ x: 4, y: 5 }, 'touch')).toBe('tap')
    expect(dragIntent({ x: 34, y: 38 }, 'touch')).toBe('undecided')
    expect(dragIntent({ x: 70, y: 19 }, 'touch')).toBe('navigate')
    expect(dragIntent({ x: 30, y: 64 }, 'touch')).toBe('dismiss')
    expect(shouldDismiss({ x: 75, y: 64 }, still, 'touch')).toBe(false)
    expect(shouldDismiss({ x: 30, y: 64 }, still, 'touch')).toBe(true)
  })
})
