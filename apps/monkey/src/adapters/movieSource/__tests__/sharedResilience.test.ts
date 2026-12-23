// @vitest-environment jsdom
import type { OriginChallengeGuard } from '@115master/movie-source'
import { ScraperError } from '@115master/movie-source'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  javBusOptions: [] as Array<{ allowRedirect?: boolean, challengeGuard?: OriginChallengeGuard }>,
  javDBOptions: [] as Array<{ allowRedirect?: boolean }>,
  javBusLookup: vi.fn(),
  javDBLookup: vi.fn(),
}))

vi.mock('@/adapters/movieSource/clients', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource/clients')>()
  return {
    ...actual,
    createHostJavBusClient: (
      baseUrl = 'https://www.javbus.com',
      options: { allowRedirect?: boolean, challengeGuard?: OriginChallengeGuard } = {},
    ) => {
      mocks.javBusOptions.push(options)
      return {
        id: 'JavBus' as const,
        baseUrl,
        getInfo: async (code: string, signal?: AbortSignal) => {
          options.challengeGuard?.checkBlocked(baseUrl)
          return mocks.javBusLookup(code, signal, baseUrl)
        },
        lookup: async ({ code }: { code?: string }, lookupOpts: { signal: AbortSignal }) => {
          options.challengeGuard?.checkBlocked(baseUrl)
          return code ? mocks.javBusLookup(code, lookupOpts.signal, baseUrl) : undefined
        },
        getSearchUrl: (code: string) => `${baseUrl}/search/${code}`,
      }
    },
    createHostJavDBClient: (
      baseUrl = 'https://javdb.com',
      options: { allowRedirect?: boolean } = {},
    ) => {
      mocks.javDBOptions.push(options)
      return {
        id: 'JavDB' as const,
        baseUrl,
        getInfo: async (code: string, signal?: AbortSignal) => mocks.javDBLookup(code, signal, baseUrl),
        lookup: async ({ code }: { code?: string }, lookupOpts: { signal: AbortSignal }) => (
          code ? mocks.javDBLookup(code, lookupOpts.signal, baseUrl) : undefined
        ),
        getSearchUrl: (code: string) => `${baseUrl}/search?q=${code}`,
        getMovieId: () => undefined,
        confirmMissingAvatar: async () => false,
      }
    },
  }
})

const {
  hostCircuitBreaker,
  hostMovieService,
  hostOriginVerification,
  hostRateLimiter,
  hostScraperEngine,
  resetHostResilienceState,
} = await import('../service')

describe('shared host ScraperEngine & resilience singletons', () => {
  afterEach(() => {
    mocks.javBusOptions.length = 0
    mocks.javDBOptions.length = 0
    mocks.javBusLookup.mockReset()
    mocks.javDBLookup.mockReset()
    resetHostResilienceState()
    vi.restoreAllMocks()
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
    expect(mocks.javDBLookup).not.toHaveBeenCalled()
    expect(mocks.javBusLookup).not.toHaveBeenCalled()

    /** 4. 长廊与影库共享同一 hostRateLimiter 实例 */
    const taskStarted = vi.fn()
    await hostRateLimiter.schedule('JustWatch', async () => {
      taskStarted()
    }, { priority: 0 })
    expect(taskStarted).toHaveBeenCalledOnce()
  })

  it('shares hostOriginVerification and hostRateLimiter between planSingleLookup, lookupFallback, and hostScraperEngine', async () => {
    const scheduleSpy = vi.spyOn(hostRateLimiter, 'schedule')

    /**
     * 1. 共享 hostOriginVerification：在 hostOriginVerification 标记 JavBus 域名进入人机验证冷却后，
     * 播放页 planSingleLookup 与后台 hostScraperEngine 注入的是同一份 hostChallengeGuard，立即拦截 0 网络请求
     */
    const blockedOrigin = 'https://www.javbus.com'
    hostOriginVerification.blocked.set(blockedOrigin, Date.now() + 60_000)

    const blockedPlan = hostMovieService.planSingleLookup(
      { filename: 'ABC-123.mp4' },
      { includeSources: ['JavBus'], enabledSources: ['JavBus'], sourceOrder: ['JavBus'] },
    )
    expect(blockedPlan.sources).toHaveLength(1)
    await expect(blockedPlan.sources[0]!.load(new AbortController().signal)).rejects.toThrow(/验证/)
    expect(mocks.javBusLookup).not.toHaveBeenCalled()
    expect(scheduleSpy).toHaveBeenCalledWith('JavBus', expect.any(Function), expect.objectContaining({ priority: 0 }))
    expect(mocks.javBusOptions[0]?.challengeGuard?.state).toBe(hostOriginVerification)

    // 验证 planSingleLookup 注入的 challengeGuard 与 hostScraperEngine 使用的 challengeGuard 引用一致
    resetHostResilienceState()
    mocks.javBusOptions.length = 0
    mocks.javBusLookup.mockResolvedValue({
      provider: { id: 'JavBus', name: 'JavBus', baseUrl: blockedOrigin },
      sources: ['JavBus'],
      movie: { title: 'ABC-123 JavBus 结果' },
    })

    const singlePlan = hostMovieService.planSingleLookup(
      { filename: 'ABC-123.mp4' },
      { includeSources: ['JavBus'], enabledSources: ['JavBus'], sourceOrder: ['JavBus'] },
    )
    const singleResult = await singlePlan.sources[0]!.load(new AbortController().signal)
    expect(singleResult?.movie.title).toBe('ABC-123 JavBus 结果')

    const engineOutcome = await hostScraperEngine.scrapeOne({
      input: {
        fileName: 'ABC-123.mp4',
        identity: hostMovieService.identify({ filename: 'ABC-123.mp4' }),
      },
      policy: {
        version: 1,
        nfoEnabled: false,
        enabledSources: ['JavBus'],
        categoryOrders: {
          movie: [],
          tv_episode: [],
          anime: [],
          jav_code: ['JavBus'],
        },
      },
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(engineOutcome.status).toBe('matched')
    expect(mocks.javBusOptions.length).toBeGreaterThanOrEqual(2)
    expect(mocks.javBusOptions[0]!.challengeGuard).toBeDefined()
    expect(mocks.javBusOptions[0]!.challengeGuard).toBe(mocks.javBusOptions[1]!.challengeGuard)

    // 2. 验证 lookupFallback 同样经由 hostRateLimiter.schedule(..., { priority: 0 }) 统一限流
    resetHostResilienceState()
    scheduleSpy.mockClear()
    mocks.javDBLookup.mockResolvedValueOnce({
      provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://javdb.com' },
      sources: ['JavDB'],
      movie: { title: 'DEF-456 旧列表结果' },
    })
    const fallback = await hostMovieService.lookupFallback({
      avNumber: 'DEF-456',
      sourceIds: ['JavDB'],
      sourceOrder: ['JavDB'],
    })
    expect(fallback?.movie.title).toBe('DEF-456 旧列表结果')
    expect(scheduleSpy).toHaveBeenCalledWith('JavDB', expect.any(Function), expect.objectContaining({ priority: 0 }))
    expect(mocks.javDBOptions[mocks.javDBOptions.length - 1]?.allowRedirect).toBe(false)
  })
})
