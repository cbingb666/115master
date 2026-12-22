import type { MovieSourceResult } from '../model/types.ts'
import type { BatchMergeSitePayload, BatchMergeState } from './batchMerge.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScraperError } from '../model/errors.ts'
import { resolveBatchMerge } from './batchMerge.ts'
import { createSourceCircuitBreaker } from './circuitBreaker.ts'
import { runHedgedCandidates } from './hedged.ts'
import { createSourceRateLimiterPool } from './sourcePool.ts'

afterEach(() => {
  vi.useRealTimers()
})

function payloadFor(source: MovieSourceResult['provider']['id'], title: string): BatchMergeSitePayload<unknown> {
  return {
    result: {
      movie: { title },
      provider: { id: source, name: source },
      sources: [source],
    },
    stills: [{ id: `${source}:s1`, role: 'fanart', source, online: true, url: `https://img.example.test/${source}.jpg` }],
    portraits: [],
  }
}

describe('independent rate limiter, circuit breaker, staggered hedging & 5s hard deadline', () => {
  it('enforces per-source concurrency/interval isolation and P0 > P3 priority preemption', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const order: string[] = []
    let releaseFirst!: () => void

    /** 豆瓣最大并发=1, 最小间隔=900ms；JustWatch 与豆瓣完全隔离并行 */
    const douban1 = pool.schedule('Douban', async () => {
      order.push('douban-1')
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      return 'd1'
    }, { priority: 2 })

    const doubanLow = pool.schedule('Douban', async () => {
      order.push('douban-p3')
      return 'd3'
    }, { priority: 3 })

    const doubanHigh = pool.schedule('Douban', async () => {
      order.push('douban-p0')
      return 'd0'
    }, { priority: 0 })

    /** JustWatch 不被豆瓣占用阻塞，立即执行 */
    const jw = pool.schedule('JustWatch', async () => {
      order.push('justwatch-1')
      return 'jw1'
    }, { priority: 0 })

    expect(order).toEqual(['douban-1', 'justwatch-1'])
    expect(await jw).toBe('jw1')

    releaseFirst()
    await douban1
    // 豆瓣前台 P0 遵守 minIntervalMs=1200ms
    await vi.advanceTimersByTimeAsync(1199)
    expect(order).toEqual(['douban-1', 'justwatch-1'])
    await vi.advanceTimersByTimeAsync(1)
    expect(await doubanHigh).toBe('d0')
    expect(order).toEqual(['douban-1', 'justwatch-1', 'douban-p0'])

    // 豆瓣后台 P3 自动遵守注册表声明的 backgroundMinIntervalMs=2500ms
    await vi.advanceTimersByTimeAsync(2499)
    expect(order).toEqual(['douban-1', 'justwatch-1', 'douban-p0'])
    await vi.advanceTimersByTimeAsync(1)
    expect(await doubanLow).toBe('d3')
    expect(order).toEqual(['douban-1', 'justwatch-1', 'douban-p0', 'douban-p3'])
    pool.dispose()
  })

  it('circuit breaker skips open sources in 0ms and recovers via half-open single probe', () => {
    vi.useFakeTimers()
    const breaker = createSourceCircuitBreaker()

    // JavBus 遇 driver-verify 立即熔断 15 分钟
    breaker.recordFailure('JavBus', new ScraperError('challenge', 'verify', { kind: 'verification' }))
    expect(breaker.canAttempt('JavBus')).toBe(false)
    expect(breaker.getHealth('JavBus')).toMatchObject({ state: 'open', health: 'cooldown' })
    expect(breaker.getCooldownUntil('JavBus')).toBe(Date.now() + 15 * 60_000)

    vi.advanceTimersByTime(15 * 60_000 - 1)
    expect(breaker.canAttempt('JavBus')).toBe(false)

    // 冷却期满转 half_open，仅放行 1 个探针
    vi.advanceTimersByTime(1)
    expect(breaker.canAttempt('JavBus')).toBe(true)
    breaker.beginAttempt('JavBus')
    expect(breaker.canAttempt('JavBus')).toBe(false)

    // 探针失败指数拉长至 30 分钟
    breaker.recordFailure('JavBus', new ScraperError('challenge', 'still blocked', { kind: 'verification' }))
    expect(breaker.getCooldownUntil('JavBus')).toBe(Date.now() + 30 * 60_000)

    // 冷却期满探针成功恢复 closed
    vi.advanceTimersByTime(30 * 60_000)
    expect(breaker.canAttempt('JavBus')).toBe(true)
    breaker.beginAttempt('JavBus')
    breaker.recordSuccess('JavBus', 320)
    expect(breaker.getHealth('JavBus')).toMatchObject({ state: 'closed', health: 'healthy', ewmaLatencyMs: 320 })

    // 豆瓣 418 立即熔断 5 分钟，连续失败探针拉长至 10 分钟
    breaker.recordFailure('Douban', new ScraperError('challenge', '418', { httpStatus: 418 }))
    expect(breaker.getCooldownUntil('Douban')).toBe(Date.now() + 5 * 60_000)
  })

  it('staggered hedging launches backup after 1000ms, cancels loser, and enforces 5s hard deadline', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    let primaryAborted = false

    let resolveJustWatch!: (value: string) => void
    const justWatchPromise = new Promise<string>((resolve) => {
      resolveJustWatch = resolve
    })
    let justWatchStarted = false

    const hedged = runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          run: signal => new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              primaryAborted = true
              reject(signal.reason)
            })
          }),
        },
        {
          id: 'JustWatch',
          run: () => {
            justWatchStarted = true
            return justWatchPromise
          },
        },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      hedgeDelayMs: 1_000,
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(1_000)
    expect(justWatchStarted).toBe(true)
    await vi.advanceTimersByTimeAsync(250)
    resolveJustWatch('jw-win')
    const win = await hedged
    expect(win.value).toBe('jw-win')
    expect(win.sourceId).toBe('JustWatch')
    expect(win.elapsedMs).toBeLessThanOrEqual(1_300)
    expect(primaryAborted).toBe(true)

    /** 多源持续卡死时严格在 5000ms 硬超时结束，绝不累积到 10–20s */
    const hang = (signal: AbortSignal) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    const hardTimeout = runHedgedCandidates<string>({
      candidates: [
        { id: 'Douban', run: hang },
        { id: 'JustWatch', run: hang },
        { id: 'Bangumi', run: hang },
      ],
      signal: new AbortController().signal,
      hardDeadlineMs: 5_000,
      hedgeDelayMs: 1_000,
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    await vi.advanceTimersByTimeAsync(5_000)
    const timed = await hardTimeout
    expect(timed.timedOut).toBe(true)
    expect(timed.elapsedMs).toBeLessThanOrEqual(5_000)
    expect(timed.firstError?.error).toMatchObject({ name: 'TimeoutError' })
    pool.dispose()
  })

  it('resolveBatchMerge falls back across 5xx/429/timeout, routes by category, and decouples slow local NFO with 600ms window', async () => {
    vi.useFakeTimers()
    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    const called: string[] = []

    const state: BatchMergeState<unknown> = { stage: 'NFO', online: new Map() }
    const promise = resolveBatchMerge({
      filename: '庆余年.S01E02.2019.1080p.mkv',
      enableNfo: true,
      enableOnline: true,
      isLocalFast: false,
      localNfoWindowMs: 600,
      signal: new AbortController().signal,
      state,
      rateLimiter: pool,
      circuitBreaker: breaker,
      /** 模拟大目录分页长时间未完成的本地 NFO */
      loadLocal: () => new Promise(() => {}),
      sites: [
        // 剧集不应打 JavDB
        {
          id: 'JavDB',
          resolve: async () => {
            called.push('JavDB')
            return payloadFor('JavDB', '错')
          },
        },
        // 豆瓣遇 503 必须立刻切源 JustWatch，绝不抛错中断链
        {
          id: 'Douban',
          resolve: async () => {
            called.push('Douban')
            throw new ScraperError('network', '503', { httpStatus: 503 })
          },
        },
        {
          id: 'JustWatch',
          resolve: async () => {
            called.push('JustWatch')
            return payloadFor('JustWatch', '庆余年')
          },
        },
      ],
    }, {})

    // 600ms 窗口到期后立即吐出在线结果，无需等 8000ms 本地分页
    await vi.advanceTimersByTimeAsync(600)
    const resolved = await promise
    expect(called).toEqual(['Douban', 'JustWatch'])
    expect(resolved.result?.sources).toEqual(['JustWatch'])
    expect(resolved.result?.movie.title).toBe('庆余年')

    // 无意义拍摄名 IMG_20250101_123456.mp4 即使开启 TMDB 也触发 0 次外部请求
    called.length = 0
    const unknownState: BatchMergeState<unknown> = { stage: 'NFO', online: new Map() }
    const unknownRes = await resolveBatchMerge({
      filename: 'IMG_20250101_123456.mp4',
      enableNfo: false,
      enableOnline: true,
      signal: new AbortController().signal,
      state: unknownState,
      loadLocal: async () => ({ stills: [], portraits: [] }),
      sites: [
        {
          id: 'TMDB',
          resolve: async () => {
            called.push('TMDB')
            return undefined
          },
        },
        {
          id: 'Douban',
          resolve: async () => {
            called.push('Douban')
            return undefined
          },
        },
        {
          id: 'JavDB',
          resolve: async () => {
            called.push('JavDB')
            return undefined
          },
        },
      ],
    }, {})
    expect(called).toEqual([])
    expect(unknownRes.result).toBeUndefined()

    // 四分类独立顺序：即使 sites 扁平列表把 Douban 排在前面，动画仍按 categoryOrders.anime 优先调用 Bangumi
    called.length = 0
    const animeState: BatchMergeState<unknown> = { stage: 'NFO', online: new Map() }
    const animeRes = await resolveBatchMerge({
      filename: '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4',
      enableNfo: false,
      enableOnline: true,
      signal: new AbortController().signal,
      state: animeState,
      rateLimiter: pool,
      categoryOrders: {
        movie: ['Douban', 'JustWatch', 'IMDb', 'Bangumi', 'TMDB'],
        tv_episode: ['Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'TMDB'],
        anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'],
        jav_code: ['JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
      },
      loadLocal: async () => ({ stills: [], portraits: [] }),
      sites: [
        {
          id: 'Douban',
          resolve: async () => {
            called.push('Douban')
            return payloadFor('Douban', '葬送的芙莉莲')
          },
        },
        {
          id: 'Bangumi',
          resolve: async () => {
            called.push('Bangumi')
            return payloadFor('Bangumi', '葬送的芙莉莲')
          },
        },
      ],
    }, {})
    expect(called).toEqual(['Bangumi'])
    expect(animeRes.result?.sources).toEqual(['Bangumi'])
    pool.dispose()
  })
})
