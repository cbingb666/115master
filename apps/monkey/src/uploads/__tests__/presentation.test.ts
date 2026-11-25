import { describe, expect, it } from 'vitest'
import { compareCreatedAtDesc, compareTimeDesc } from '../presentation'

describe('compareTimeDesc', () => {
  it('orders newer finite timestamps ahead of older ones', () => {
    expect(compareTimeDesc(2000, 1000)).toBeLessThan(0)
    expect(compareTimeDesc(1000, 2000)).toBeGreaterThan(0)
    expect(compareTimeDesc(1000, 1000)).toBe(0)
  })

  it('treats 0 as a valid timestamp ahead of missing or non-finite values', () => {
    expect(compareTimeDesc(0, undefined)).toBeLessThan(0)
    expect(compareTimeDesc(undefined, 0)).toBeGreaterThan(0)
    expect(compareTimeDesc(0, Number.NaN)).toBeLessThan(0)
    expect(compareTimeDesc(0, Number.POSITIVE_INFINITY)).toBeLessThan(0)
  })

  it('never returns NaN for missing or non-finite timestamps', () => {
    expect(compareTimeDesc(undefined, undefined)).toBe(0)
    expect(compareTimeDesc(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(0)
    expect(compareTimeDesc(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(0)
    expect(compareTimeDesc(Number.NaN, Number.NaN)).toBe(0)
  })
})

describe('compareCreatedAtDesc', () => {
  it('sorts timestamped records newest-first, tie-breaks by reverse order, and puts legacy records after timestamped ones', () => {
    const records = [
      { id: 'legacy-old', createdAt: undefined, order: 0 },
      { id: 'legacy-new', createdAt: undefined, order: 1 },
      { id: 'epoch-zero', createdAt: 0, order: 2 },
      { id: 't1-first', createdAt: 1000, order: 3 },
      { id: 't1-second', createdAt: 1000, order: 4 },
      { id: 't2', createdAt: 2000, order: 5 },
    ]

    expect([...records].sort(compareCreatedAtDesc).map(item => item.id)).toEqual([
      't2',
      't1-second',
      't1-first',
      'epoch-zero',
      'legacy-new',
      'legacy-old',
    ])
  })
})
