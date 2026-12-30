import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MagnetBudget } from '../budget'

const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('$', () => ({
  GM_getValue: (key: string) => store.get(key),
  GM_setValue: (key: string, value: unknown) => store.set(key, structuredClone(value)),
}))

beforeEach(() => {
  store.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-01T00:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

it('serializes, spaces starts, and drops canceled jobs before sending', async () => {
  const queue = new MagnetBudget()
  const start = Date.now()
  const action = vi.fn(async () => Date.now() - start)
  let release!: () => void
  const deferred = new Promise<void>((resolve) => {
    release = resolve
  })
  const first = queue.run(() => deferred)
  const controller = new AbortController()
  const canceled = queue.run(action, controller.signal).catch(() => null)
  const second = queue.run(action)
  const third = queue.run(action)
  await vi.advanceTimersByTimeAsync(1600)
  expect(action).not.toHaveBeenCalled()
  controller.abort()
  release()
  await vi.runAllTimersAsync()
  expect(await Promise.all([first, canceled, second, third])).toEqual([undefined, null, 1650, 2700])
  expect(action).toHaveBeenCalledTimes(2)
})

it.each([405, 418, 429, 590075, 770004])('shares cooldown for %i, respects Retry-After and ramps back gradually', async (code) => {
  const queue = new MagnetBudget()
  const run = () => queue.run(async () => Date.now())
  const pair = async () => {
    const one = run()
    const two = run()
    await vi.runAllTimersAsync()
    return await two - await one
  }
  queue.stop(code, '3600')
  vi.advanceTimersByTime(46 * 60000)
  await expect(new MagnetBudget().run(async () => 0)).rejects.toThrow('稍后')
  vi.advanceTimersByTime(14 * 60000)
  expect(await pair()).toBe(4050)
  vi.advanceTimersByTime(30 * 60000)
  expect(await pair()).toBe(2050)
  vi.advanceTimersByTime(30 * 60000)
  expect(await pair()).toBe(1050)
})

it.each([401, 99, 990001, 911])('discards queued operations on %i', async (code) => {
  const queue = new MagnetBudget()
  const action = vi.fn(async () => {})
  const first = queue.run(async () => queue.stop(code))
  const stale = queue.run(action)
  const stopped = expect(stale).rejects.toThrow('稍后')
  await vi.runAllTimersAsync()
  await Promise.all([first, stopped])
  const other = new MagnetBudget()
  await expect(other.run(action)).rejects.toThrow('人工处理')
  other.resumeAfterConfirmation(code === 911 ? 'verify' : 'login')
  const resumed = queue.run(async () => 'ok')
  await vi.runAllTimersAsync()
  expect(await resumed).toBe('ok')
  expect(action).not.toHaveBeenCalled()
})

it('rejects concurrent claims from another instance while a lease is held', async () => {
  const first = new MagnetBudget()
  const second = new MagnetBudget()
  const action = vi.fn(async () => 1)
  const result = first.run(action)
  await expect(second.run(action)).rejects.toThrow('稍后')
  await vi.runAllTimersAsync()
  expect(await result).toBe(1)
  expect(action).toHaveBeenCalledTimes(1)
})
