import { expect, it, vi } from 'vitest'
import { promiseDelay, promiseWithTimeout } from './index.ts'

it('promiseDelay', async () => {
  const start = Date.now()
  await promiseDelay(50)
  expect(Date.now() - start).toBeGreaterThanOrEqual(45)
})

it('promiseWithTimeout resolves when fn is fast', async () => {
  vi.useFakeTimers()
  try {
    expect(await promiseWithTimeout(() => Promise.resolve('ok'), 100)).toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
  }
  finally {
    vi.useRealTimers()
  }
})

it('promiseWithTimeout rejects when fn is slow', async () => {
  await expect(promiseWithTimeout(() => promiseDelay(200), 50)).rejects.toThrow('Timeout')
})
