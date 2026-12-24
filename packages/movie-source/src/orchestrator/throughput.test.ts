import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSourceCircuitBreaker } from './circuitBreaker.ts'
import { runHedgedCandidates } from './hedged.ts'
import { createSourceRateLimiterPool } from './sourcePool.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('soft-limit yield backoff', () => {
  it('yields only after consecutive fast empty results, backs off exponentially on re-probe, and resets on a matched result', () => {
    let nowMs = 1_000_000
    const pool = createSourceRateLimiterPool({
      now: () => nowMs,
      flowPolicies: {
        Douban: {
          yieldBackoff: {
            maxElapsedMs: 300,
            threshold: 3,
            cooldownMs: 5_000,
            maxCooldownMs: 20_000,
          },
        },
      },
    })

    pool.recordEmptyResult('Douban', 120)
    pool.recordEmptyResult('Douban', 90)
    expect(pool.isYielding('Douban')).toBe(false)

    pool.recordEmptyResult('Douban', 800)
    pool.recordEmptyResult('Douban', 120)
    pool.recordEmptyResult('Douban', 110)
    expect(pool.isYielding('Douban')).toBe(false)

    pool.recordEmptyResult('Douban', 100)
    expect(pool.isYielding('Douban')).toBe(true)

    pool.recordOutcome('Douban', 'success', { elapsedMs: 80, lookupElapsedMs: 80, matched: false })
    expect(pool.isYielding('Douban')).toBe(true)

    nowMs += 5_000
    expect(pool.isYielding('Douban')).toBe(false)

    pool.recordEmptyResult('Douban', 70)
    expect(pool.isYielding('Douban')).toBe(true)
    nowMs += 9_999
    expect(pool.isYielding('Douban')).toBe(true)
    nowMs += 1
    expect(pool.isYielding('Douban')).toBe(false)

    pool.recordEmptyResult('Douban', 70)
    expect(pool.isYielding('Douban')).toBe(true)
    nowMs += 20_000
    expect(pool.isYielding('Douban')).toBe(false)

    pool.recordOutcome('Douban', 'success', { elapsedMs: 120, lookupElapsedMs: 600, matched: true })
    pool.recordEmptyResult('Douban', 80)
    pool.recordEmptyResult('Douban', 80)
    expect(pool.isYielding('Douban')).toBe(false)
    pool.recordEmptyResult('Douban', 80)
    expect(pool.isYielding('Douban')).toBe(true)
    nowMs += 4_999
    expect(pool.isYielding('Douban')).toBe(true)
    nowMs += 1
    expect(pool.isYielding('Douban')).toBe(false)

    pool.dispose()
  })

  it('leaves sources without yieldBackoff policy unaffected', () => {
    const nowMs = 2_000_000
    const pool = createSourceRateLimiterPool({ now: () => nowMs })
    for (let i = 0; i < 10; i += 1)
      pool.recordEmptyResult('IMDb', 50)
    expect(pool.isYielding('IMDb')).toBe(false)
    pool.dispose()
  })
})

describe('queue-aware wait estimation', () => {
  it('accounts for saturated lookup duration and queued entries', () => {
    const nowMs = 3_000_000
    const pool = createSourceRateLimiterPool({ now: () => nowMs })
    const occupy = pool.schedule('Douban', () => new Promise<void>(() => {}), { priority: 3 })

    pool.recordOutcome('Douban', 'success', {
      elapsedMs: 150,
      lookupElapsedMs: 1_800,
      priority: 3,
      matched: true,
    })
    expect(pool.estimateWaitMs('Douban', 3)).toBeGreaterThanOrEqual(1_000)

    const queued = pool.schedule('Douban', () => 'queued', { priority: 3 }).catch(() => undefined)
    expect(pool.estimateWaitMs('Douban', 3)).toBeGreaterThanOrEqual(1_800)

    const queued2 = pool.schedule('Douban', () => 'queued-2', { priority: 3 }).catch(() => undefined)
    const wait = pool.estimateWaitMs('Douban', 3)
    expect(wait).toBeGreaterThanOrEqual(2_400)

    pool.dispose()
    void occupy
    void queued
    void queued2
  })
})

describe('readyDispatch hedging', () => {
  it('skips a queue-overflow primary to the next ready source, then falls back to the primary if later sources miss', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let releaseOccupied!: () => void
    const occupied = pool.schedule('Douban', () => new Promise<void>((resolve) => {
      releaseOccupied = resolve
    }), { priority: 3 })

    const called: string[] = []
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: (_signal) => {
            called.push('Douban')
            return Promise.resolve('douban-late')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve(undefined)
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(called).toEqual(['IMDb'])

    releaseOccupied()
    await occupied
    await vi.advanceTimersByTimeAsync(1_000)
    const result = await run
    expect(called).toEqual(['IMDb', 'Douban'])
    expect(result.sourceId).toBe('Douban')
    expect(result.value).toBe('douban-late')
    pool.dispose()
  })

  it('retries the deferred primary after the next source misses, before descending to lower-priority fallbacks', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let releaseOccupied!: () => void
    const occupied = pool.schedule('Douban', () => new Promise<void>((resolve) => {
      releaseOccupied = resolve
    }), { priority: 3 })

    const called: string[] = []
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            called.push('Douban')
            return Promise.resolve('douban-match')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve(undefined)
          },
        },
        {
          id: 'Bangumi',
          run: () => {
            called.push('Bangumi')
            return Promise.resolve('bangumi-match')
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(called).toEqual(['IMDb'])

    releaseOccupied()
    await occupied
    await vi.advanceTimersByTimeAsync(1_500)
    const result = await run
    expect(called).toEqual(['IMDb', 'Douban'])
    expect(result.sourceId).toBe('Douban')
    expect(result.value).toBe('douban-match')
    pool.dispose()
  })

  it('does not invert priority for sources without queueOverflow', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let release!: () => void
    const first = pool.schedule('IMDb', () => new Promise<void>((resolve) => {
      release = resolve
    }), { priority: 3 })
    const second = pool.schedule('IMDb', () => new Promise<void>(() => {}), { priority: 3 })
    pool.recordOutcome('IMDb', 'success', { elapsedMs: 550, lookupElapsedMs: 600, priority: 3, matched: true })

    const called: string[] = []
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve(undefined)
          },
        },
        {
          id: 'Bangumi',
          run: () => {
            called.push('Bangumi')
            return Promise.resolve('bangumi-win')
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(called).toEqual([])
    release()
    await first
    await vi.advanceTimersByTimeAsync(1_000)
    const result = await run
    expect(called).toEqual(['IMDb', 'Bangumi'])
    expect(result.sourceId).toBe('Bangumi')
    pool.dispose()
    void second
  })

  it('skips yielding sources while alternatives exist, but still probes when every source is yielding', async () => {
    vi.useFakeTimers()
    const nowMs = 4_000_000
    const pool = createSourceRateLimiterPool({
      now: () => nowMs,
      flowPolicies: {
        Douban: {
          yieldBackoff: { maxElapsedMs: 300, threshold: 1, cooldownMs: 10_000, maxCooldownMs: 30_000 },
        },
      },
    })
    const breaker = createSourceCircuitBreaker()
    pool.recordEmptyResult('Douban', 80)
    expect(pool.isYielding('Douban')).toBe(true)

    const called: string[] = []
    const skipped = await runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            called.push('Douban')
            return Promise.resolve('douban')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve('imdb')
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
      now: () => nowMs,
    })
    expect(called).toEqual(['IMDb'])
    expect(skipped.sourceId).toBe('IMDb')

    const probed: string[] = []
    const onlyYielded = await runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            probed.push('Douban')
            return Promise.resolve('douban-probe')
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
      now: () => nowMs,
    })
    expect(probed).toEqual(['Douban'])
    expect(onlyYielded.sourceId).toBe('Douban')
    pool.dispose()
  })

  it('does not queue a last-resort overflow source when its estimated wait cannot fit before the hard deadline', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    const occupied = pool.schedule('Douban', () => new Promise<void>(() => {}), { priority: 3 })
    pool.recordOutcome('Douban', 'success', { elapsedMs: 150, lookupElapsedMs: 4_000, priority: 3, matched: true })
    const called: string[] = []
    const result = await runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            called.push('Douban')
            return Promise.resolve('douban')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve(undefined)
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 3_000,
      priority: 3,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
    })
    expect(called).toEqual(['IMDb'])
    expect(result.sourceId).toBeUndefined()
    expect(result.queueTimedOut).toBe(false)
    expect(result.timedOut).toBe(false)
    pool.dispose()
    void occupied
  })

  it('ensures a protected overflow primary is attempted even when ordinary fallback estimation skips', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let releaseOccupied!: () => void
    const occupied = pool.schedule('Douban', () => new Promise<void>((resolve) => {
      releaseOccupied = resolve
    }), { priority: 3 })
    pool.recordOutcome('Douban', 'success', { elapsedMs: 150, lookupElapsedMs: 4_000, priority: 3, matched: true })

    const called: string[] = []
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            called.push('Douban')
            return Promise.resolve('douban-match')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve(undefined)
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: { ensureAttempt: sourceId => sourceId === 'Douban' },
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(called).toEqual(['IMDb'])
    releaseOccupied()
    await occupied
    await vi.advanceTimersByTimeAsync(1_000)
    const result = await run
    expect(called).toEqual(['IMDb', 'Douban'])
    expect(result.sourceId).toBe('Douban')
    expect(result.value).toBe('douban-match')
    pool.dispose()
  })

  it('cancels a queued protected overflow attempt when another source already matches', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let releaseOccupied!: () => void
    const occupied = pool.schedule('Douban', () => new Promise<void>((resolve) => {
      releaseOccupied = resolve
    }), { priority: 3 })

    const called: string[] = []
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: () => {
            called.push('Douban')
            return Promise.resolve('douban-match')
          },
        },
        {
          id: 'IMDb',
          run: () => {
            called.push('IMDb')
            return Promise.resolve('imdb-match')
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: { ensureAttempt: sourceId => sourceId === 'Douban' },
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    const result = await run
    expect(result.sourceId).toBe('IMDb')
    expect(called).toEqual(['IMDb'])
    releaseOccupied()
    await occupied
    await vi.advanceTimersByTimeAsync(1_000)
    expect(called).toEqual(['IMDb'])
    pool.dispose()
  })

  it('repays overflow-source queue wait from the hard deadline so a queued lookup completes instead of timing out', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let releaseOccupied!: () => void
    const occupied = pool.schedule('Douban', () => new Promise<void>((resolve) => {
      releaseOccupied = resolve
    }), { priority: 3 })

    let called = false
    const run = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: (signal) => {
            called = true
            return new Promise<string>((resolve, reject) => {
              // eslint-disable-next-line no-restricted-syntax -- 已在 vi.useFakeTimers() 下驱动虚拟时钟
              const timer = setTimeout(() => resolve('douban-match'), 3_500)
              signal.addEventListener('abort', () => {
                clearTimeout(timer)
                reject(signal.reason)
              }, { once: true })
            })
          },
        },
        {
          id: 'IMDb',
          run: () => Promise.resolve(undefined),
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      priority: 3,
      readyDispatch: {},
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(called).toBe(false)

    await vi.advanceTimersByTimeAsync(1_600)
    releaseOccupied()
    await occupied
    await vi.advanceTimersByTimeAsync(0)
    expect(called).toBe(true)
    await vi.advanceTimersByTimeAsync(3_500)
    const result = await run
    expect(result.sourceId).toBe('Douban')
    expect(result.value).toBe('douban-match')
    expect(result.timedOut).toBe(false)
    expect(result.queueTimedOut).toBe(false)
    pool.dispose()
  })
})
