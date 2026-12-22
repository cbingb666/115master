// @vitest-environment jsdom
import { ScraperError } from '@115master/movie-source'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hostCircuitBreaker,
  hostMovieService,
  hostOriginVerification,
  hostRateLimiter,
  hostScraperEngine,
} from '../service'

describe('shared host ScraperEngine & resilience singletons', () => {
  afterEach(() => {
    hostCircuitBreaker.reset()
    hostOriginVerification.blocked.clear()
    hostOriginVerification.allowed.clear()
    hostOriginVerification.pending.clear()
  })

  it('shares circuitBreaker cooldown state across MediaLibrary ScraperEngine, gallery, and playback/old-list lookups', async () => {
    expect(hostCircuitBreaker.canAttempt('Douban')).toBe(true)
    expect(hostCircuitBreaker.canAttempt('JavDB')).toBe(true)
    expect(hostRateLimiter.isIdle('Douban')).toBe(true)

    // 模拟影库后台或长廊在豆瓣触发 418 风控熔断
    hostCircuitBreaker.recordFailure(
      'Douban',
      new ScraperError('challenge', '豆瓣触发风控冷却', { httpStatus: 418, kind: 'verification' }),
    )

    /** 1. ScraperEngine（影库后台）立即反映豆瓣冷却态 */
    const doubanHealth = hostScraperEngine.getSourceHealth().find(item => item.id === 'Douban')
    expect(doubanHealth?.health).toBe('cooldown')
    expect(doubanHealth?.state).toBe('open')

    /** 2. 播放页 planSingleLookup 立即命中共享熔断，直接拒绝而不发起外部网络请求 */
    const plan = hostMovieService.planSingleLookup(
      { filename: 'Interstellar.2014.mkv' },
      { includeSources: ['Douban'], enabledSources: ['Douban'] },
    )
    expect(plan.sources).toHaveLength(1)
    await expect(plan.sources[0]!.load(new AbortController().signal)).rejects.toThrow(/豆瓣触发风控冷却/)

    // 3. 旧列表 lookupFallback 在 JavDB 与 JavBus 均冷却时 0 请求直接返回 undefined
    hostCircuitBreaker.recordFailure('JavDB', new ScraperError('rate_limited', 'JavDB 429', { httpStatus: 429 }))
    hostCircuitBreaker.recordFailure('JavBus', new ScraperError('challenge', 'JavBus verify', { kind: 'verification' }))
    const fallbackResult = await hostMovieService.lookupFallback({ avNumber: 'ABC-123' })
    expect(fallbackResult).toBeUndefined()

    /** 4. 长廊与影库共享同一 hostRateLimiter 实例 */
    const taskStarted = vi.fn()
    await hostRateLimiter.schedule('JustWatch', async () => {
      taskStarted()
    }, { priority: 0 })
    expect(taskStarted).toHaveBeenCalledOnce()
  })
})
