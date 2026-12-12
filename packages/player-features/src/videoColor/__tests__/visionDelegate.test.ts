import { expect, it, vi } from 'vitest'
import { createFrameClock } from '../beauty/visionDelegate.js'

it('相邻回调读到相同时钟时仍向分割器提供严格递增的毫秒时间戳', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1234.5)
  try {
    const next = createFrameClock()
    expect([next(), next()]).toEqual([1234.5, 1235.5])
    now.mockReturnValue(2000)
    expect(next()).toBe(2000)
  }
  finally {
    now.mockRestore()
  }
})
