import type { HeroPress } from '../components/heroSwipe'
import { describe, expect, it } from 'vitest'
import { shouldAdvanceHero, trackHeroPress } from '../components/heroSwipe'

function makePress(canSwipe = true): HeroPress {
  const start = { x: 0, y: 0, time: 0 }
  return { id: 1, start, samples: [start], axis: 'pending', canSwipe, moved: false }
}

describe('hero swipe', () => {
  it('keeps light taps pending and leaves a gesture that starts diagonally to native scrolling', () => {
    const press = makePress()
    trackHeroPress(press, { x: 9, y: 0, time: 10 })
    expect(press.moved).toBe(false)
    trackHeroPress(press, { x: 9, y: 6, time: 20 })
    expect(press.axis).toBe('scroll')
    const dx = trackHeroPress(press, { x: 140, y: 50, time: 35 })
    expect(shouldAdvanceHero(press, dx, 300)).toBe(false)
  })

  it('keeps a drag that starts on a control or a single film from switching', () => {
    const press = makePress(false)
    const dx = trackHeroPress(press, { x: 100, y: 3, time: 30 })
    expect(press.moved).toBe(true)
    expect(shouldAdvanceHero(press, dx, 300)).toBe(false)
  })

  it('uses 22% of the available width for a slow swipe in either direction', () => {
    for (const direction of [-1, 1]) {
      const press = makePress()
      trackHeroPress(press, { x: direction * 10, y: 0, time: 40 })
      const dx = trackHeroPress(press, { x: direction * 66, y: 10, time: 200 })
      expect(shouldAdvanceHero(press, dx, 300)).toBe(true)
      expect(shouldAdvanceHero(press, dx, 320)).toBe(false)
    }
  })

  it('requires at least 24 pixels, recent speed above 0.5 px/ms, and the same direction for a flick', () => {
    const press = makePress()
    const short = trackHeroPress(press, { x: -23, y: 0, time: 20 })
    expect(shouldAdvanceHero(press, short, 300)).toBe(false)
    const flick = trackHeroPress(press, { x: -24, y: 0, time: 40 })
    expect(shouldAdvanceHero(press, flick, 300)).toBe(true)
    const atLimit = trackHeroPress(press, { x: -24, y: 0, time: 48 })
    expect(shouldAdvanceHero(press, atLimit, 300)).toBe(false)
    trackHeroPress(press, { x: -60, y: 0, time: 100 })
    const reversed = trackHeroPress(press, { x: -30, y: 0, time: 180 })
    expect(shouldAdvanceHero(press, reversed, 300)).toBe(false)
    const held = trackHeroPress(press, { x: -30, y: 0, time: 300 })
    expect(shouldAdvanceHero(press, held, 300)).toBe(false)
  })
})
