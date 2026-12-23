import type { MovieSourceResult } from '../model/types.ts'
import type { BatchMergeSitePayload, BatchMergeState } from './batchMerge.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError, ScraperError } from '../model/errors.ts'
import { resolveBatchMerge } from './batchMerge.ts'
import { createSourceCircuitBreaker } from './circuitBreaker.ts'
import { createFlowPolicyRegistry, DEFAULT_MEMBER_FLOW_POLICIES } from './flowPolicy.ts'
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

  it('does not trip circuit breaker or pollute ewmaLatencyMs when 10 concurrent P0 requests queue-timeout on Douban', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    const recordFailureSpy = vi.spyOn(breaker, 'recordFailure')
    const seenBudgets: number[] = []
    let executedCount = 0

    const runs = Array.from({ length: 10 }, (_, idx) =>
      runHedgedCandidates<string>({
        candidates: [
          {
            id: 'Douban',
            run: (signal, meta) => {
              executedCount += 1
              if (meta)
                seenBudgets.push(meta.requestBudgetMs)
              return new Promise<string>((resolve, reject) => {
                const timer = setTimeout(() => resolve(`ok-${idx}`), 80)
                signal.addEventListener('abort', () => {
                  clearTimeout(timer)
                  reject(signal.reason)
                }, { once: true })
              })
            },
          },
        ],
        signal: new AbortController().signal,
        hardDeadlineMs: 5_000,
        hedgeDelayMs: 1_000,
        priority: 0,
        rateLimiter: pool,
        circuitBreaker: breaker,
      }))

    await vi.advanceTimersByTimeAsync(5_000)
    const results = await Promise.all(runs)

    const matched = results.filter(r => r.value !== undefined)
    const queueTimedOut = results.filter(r => r.queueTimedOut)

    // 豆瓣并发 1、间隔 1200ms、queueBudgetMs 3500ms：前 3 个在 0/1200/2400ms 发包成功，后 7 个在本地排队阶段超时
    expect(executedCount).toBe(3)
    expect(matched).toHaveLength(3)
    expect(queueTimedOut).toHaveLength(7)
    expect(queueTimedOut.every(r => isScraperError(r.firstError?.error, 'queue_timeout'))).toBe(true)

    // 排队超时绝不触发 recordFailure，豆瓣保持 closed，EWMA 仅反映真实网络耗时（120ms），不含 1200ms/2400ms 排队耗时
    expect(recordFailureSpy).not.toHaveBeenCalled()
    const health = breaker.getHealth('Douban')
    expect(health.state).toBe('closed')
    expect(health.health).toBe('healthy')
    expect(health.consecutiveFailures).toBe(0)
    expect(health.ewmaLatencyMs).toBe(80)
    expect(seenBudgets.length).toBe(3)
    expect(seenBudgets.every(budget => budget > 0 && budget <= 3_500)).toBe(true)
    pool.dispose()
  })

  it('bypasses rateLimiter and open circuitBreaker in 0ms on cache hits without mutating lastStartedAt', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const pool = createSourceRateLimiterPool()
    const breaker = createSourceCircuitBreaker()
    const scheduleSpy = vi.spyOn(pool, 'schedule')

    // 将豆瓣直接打入 open 熔断冷却态
    breaker.recordFailure('Douban', new ScraperError('challenge', '418', { httpStatus: 418 }))
    expect(breaker.canAttempt('Douban')).toBe(false)
    const initialLastStartedAt = pool.getLastStartedAt('Douban')

    const networkRun = vi.fn(async () => 'should-not-run')
    const hitResult = await runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          readCache: async () => ({ hit: true, value: 'cached-movie' }),
          run: networkRun,
        },
      ],
      signal: new AbortController().signal,
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    expect(hitResult.value).toBe('cached-movie')
    expect(hitResult.sourceId).toBe('Douban')
    expect(hitResult.elapsedMs).toBe(0)
    expect(hitResult.allSkippedCooldown).toBe(false)
    expect(scheduleSpy).not.toHaveBeenCalled()
    expect(networkRun).not.toHaveBeenCalled()
    expect(pool.getLastStartedAt('Douban')).toBe(initialLastStartedAt)

    /** 有效负缓存同样 0ms 跳过，不占限流槽、不改 lastStartedAt */
    const negativeResult = await runHedgedCandidates<string>({
      candidates: [
        {
          id: 'Douban',
          readCache: async () => ({ hit: true, value: undefined }),
          run: networkRun,
        },
      ],
      signal: new AbortController().signal,
      rateLimiter: pool,
      circuitBreaker: breaker,
    })

    expect(negativeResult.value).toBeUndefined()
    expect(negativeResult.elapsedMs).toBe(0)
    expect(negativeResult.allSkippedCooldown).toBe(false)
    expect(scheduleSpy).not.toHaveBeenCalled()
    expect(pool.getLastStartedAt('Douban')).toBe(initialLastStartedAt)
    pool.dispose()
  })

  it('supports declarative MemberFlowPolicy overrides, retryAfter clamping with jitter, resetSource, and isolationGroup separation', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const registry = createFlowPolicyRegistry({
      Douban: { pacing: { foregroundMinIntervalMs: 800 } },
    })
    expect(registry.get('Douban').pacing.foregroundMinIntervalMs).toBe(800)
    expect(DEFAULT_MEMBER_FLOW_POLICIES['drive115:oshash'].isolationGroup).toBe('drive115:background')
    expect(DEFAULT_MEMBER_FLOW_POLICIES['drive115:playback'].isolationGroup).toBe('drive115:playback')

    const pool = createSourceRateLimiterPool({ policyRegistry: registry })
    await pool.schedule('Douban', async () => 'first')
    expect(pool.getLastStartedAt('Douban')).toBe(Date.now())
    expect(pool.isIdle('Douban')).toBe(false)

    // resetSource 显式重置最小间隔，无需时钟偏移 hack
    pool.resetSource('Douban')
    expect(pool.getLastStartedAt('Douban')).toBe(0)
    expect(pool.isIdle('Douban')).toBe(true)

    /** circuitBreaker 对 explicitRetryAt 夹紧至 retryAfterClampMs 并叠加正向抖动，且按 isolationGroup 隔离 */
    const breaker = createSourceCircuitBreaker({ policyRegistry: registry, random: () => 0.5 })
    const now = Date.now()
    // 过短 Retry-After (1s) 被夹紧到 TMDB minClamp (10s) + 0.1 * 0.5 = 10.5s
    breaker.recordFailure('TMDB', new ScraperError('rate_limited', '429', { httpStatus: 429, retryAt: now + 1_000 }))
    expect(breaker.getCooldownUntil('TMDB')).toBe(now + 10_500)

    // 过长 Retry-After (1h) 被夹紧到 JavDB maxClamp (5m = 300s)
    breaker.recordFailure('JavDB', new ScraperError('rate_limited', '429', { httpStatus: 429, retryAt: now + 3_600_000 }))
    expect(breaker.getCooldownUntil('JavDB')).toBe(now + 5 * 60_000)

    // drive115:oshash 熔断隔离在 drive115:background，绝不影响 drive115:playback
    breaker.recordFailure('drive115:oshash', new ScraperError('rate_limited', '590075', { httpStatus: 429 }))
    expect(breaker.canAttempt('drive115:oshash')).toBe(false)
    expect(breaker.canAttempt('drive115:list')).toBe(false)
    expect(breaker.canAttempt('drive115:playback')).toBe(true)
    pool.dispose()
  })
})
