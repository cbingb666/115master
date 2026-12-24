// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSearchRequestGate,
  GLOBAL_SEARCH_REQUEST_INTERVAL_MS,
} from '../searchRequestGate'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('全局搜索请求门控', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('serializes requests and enforces the minimum interval between starts', async () => {
    expect(GLOBAL_SEARCH_REQUEST_INTERVAL_MS).toBeGreaterThanOrEqual(200)
    const gate = createSearchRequestGate({ minIntervalMs: 1000 })
    const events: string[] = []
    const first = gate.run(undefined, async () => {
      events.push('start-1')
      await new Promise(resolve => setTimeout(resolve, 50))
      events.push('end-1')
      return 1
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(['start-1'])

    const second = gate.run(undefined, async () => {
      events.push('start-2')
      return 2
    })
    await vi.advanceTimersByTimeAsync(49)
    expect(events).toEqual(['start-1'])
    await vi.advanceTimersByTimeAsync(1)
    expect(events).toEqual(['start-1', 'end-1'])
    await vi.advanceTimersByTimeAsync(949)
    expect(events).toEqual(['start-1', 'end-1'])
    await vi.advanceTimersByTimeAsync(1)
    expect(events).toEqual(['start-1', 'end-1', 'start-2'])
    await expect(first).resolves.toBe(1)
    await expect(second).resolves.toBe(2)
    gate.dispose()
  })

  it('cancels queued work when its signal aborts and releases aborted in-flight work', async () => {
    const gate = createSearchRequestGate({ minIntervalMs: 1000 })
    const running = deferred<number>()
    const first = gate.run(undefined, () => running.promise)
    await vi.advanceTimersByTimeAsync(0)

    const queuedController = new AbortController()
    const queuedFn = vi.fn(async () => 2)
    const queued = gate.run(queuedController.signal, queuedFn)
    queuedController.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(queuedFn).not.toHaveBeenCalled()

    const liveController = new AbortController()
    const liveFn = vi.fn(async () => 3)
    const live = gate.run(liveController.signal, liveFn)
    liveController.abort()
    await expect(live).rejects.toMatchObject({ name: 'AbortError' })
    running.resolve(1)
    await expect(first).resolves.toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(liveFn).not.toHaveBeenCalled()
    gate.dispose()
  })

  it('records a cooldown after a rate-limit error and rejects new work without sending', async () => {
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const limited = gate.run(undefined, async () => {
      throw Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 10_000 })
    })
    await expect(limited).rejects.toMatchObject({ rateLimited: true })

    const blockedFn = vi.fn(async () => 'unexpected')
    await expect(gate.run(undefined, blockedFn)).rejects.toMatchObject({ rateLimited: true })
    expect(blockedFn).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(9_999)
    await expect(gate.run(undefined, blockedFn)).rejects.toMatchObject({ rateLimited: true })
    expect(blockedFn).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    const recovered = vi.fn(async () => 'ok')
    await expect(gate.run(undefined, recovered)).resolves.toBe('ok')
    expect(recovered).toHaveBeenCalledTimes(1)
    gate.dispose()
  })

  it('rejects queued requests when disposed while leaving the active request to settle', async () => {
    const gate = createSearchRequestGate({ minIntervalMs: 500 })
    const running = deferred<string>()
    const active = gate.run(undefined, () => running.promise)
    await vi.advanceTimersByTimeAsync(0)
    const queued = gate.run(undefined, async () => 'queued')
    gate.dispose()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    running.resolve('done')
    await expect(active).resolves.toBe('done')
  })

  it('reset clears cooldown, cancels active and queued work, and starts fresh after account switch', async () => {
    const gate = createSearchRequestGate({ minIntervalMs: 1000 })
    const running = deferred<number>()
    const activeFn = vi.fn(() => running.promise)
    const active = gate.run(undefined, activeFn)
    await vi.advanceTimersByTimeAsync(0)
    const queued = gate.run(undefined, async () => 'queued')
    gate.reset()
    await expect(active).rejects.toMatchObject({ name: 'AbortError' })
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    const next = vi.fn(async () => 'next')
    await expect(gate.run(undefined, next)).resolves.toBe('next')
    expect(next).toHaveBeenCalledTimes(1)
    running.resolve(1)

    const limitedGate = createSearchRequestGate({ minIntervalMs: 1000 })
    await expect(limitedGate.run(undefined, async () => {
      throw Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 10_000 })
    })).rejects.toMatchObject({ rateLimited: true })
    await expect(limitedGate.run(undefined, async () => 'blocked')).rejects.toMatchObject({ rateLimited: true })
    limitedGate.reset()
    await expect(limitedGate.run(undefined, async () => 'recovered')).resolves.toBe('recovered')
    gate.dispose()
    limitedGate.dispose()
  })
})
