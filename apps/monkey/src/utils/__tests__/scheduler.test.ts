import { expect, it, vi } from 'vitest'
import { createScheduler } from '../scheduler'

it('removes cancelled waiters but holds running slots until work has stopped', async () => {
  const schedule = createScheduler(1)
  let finish!: () => void
  const work = new Promise<void>(resolve => finish = resolve)
  const active = new AbortController()
  const pending = new AbortController()
  const skipped = vi.fn()
  const run = vi.fn(async () => 'ok')
  const first = schedule(() => work, active.signal)
  const cancelled = schedule(skipped, pending.signal)
  const last = schedule(run, new AbortController().signal)

  active.abort()
  pending.abort()
  await expect(cancelled).rejects.toBe(pending.signal.reason)
  expect(run).not.toHaveBeenCalled()
  finish()
  await first
  await expect(last).resolves.toBe('ok')
  expect(skipped).not.toHaveBeenCalled()
  expect(run).toHaveBeenCalledOnce()
})

it('releases exactly one slot on failure and drains in submission order', async () => {
  const schedule = createScheduler(1)
  const { signal } = new AbortController()
  const starts: number[] = []
  const jobs = [1, 2, 3].map(number => schedule(async () => {
    starts.push(number)
    if (number === 1)
      throw new Error('failed')
    return number
  }, signal))
  expect(starts).toEqual([1])
  expect((await Promise.allSettled(jobs)).map(job => job.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
  expect(starts).toEqual([1, 2, 3])
})
