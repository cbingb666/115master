import type { MovieSourceId, MovieSourceProvider, MovieSourceResult, ScheduledTaskContext, ScrapePriority, StashDBClientConfig } from '@115master/movie-source'
import type {
  DoubanProviderConfig,
  JavBusProviderConfig,
  JavDBProviderConfig,
  MovieScraperService,
  MovieSourceClientConfigMap,
  MovieSourceClientFactory,
  MovieSourceClientMap,
  MovieSourceConfigPort,
  MovieSourceConfigSnapshot,
  SingleLookupFile,
  SingleLookupOptions,
  SingleLookupPlan,
  ThePornDBConfig,
  TmdbProviderConfig,
} from '@115master/movie-source/service'
import {
  createDoubanFallbackCooldownState,
  createOriginChallengeGuard,
  createOriginVerificationState,
  createScraperEngine,
  createSourceCircuitBreaker,
  createSourceRateLimiterPool,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getMemberFlowPolicy,
  getMovieSourceMeta,
  identifyMedia,
  isLibreDmmCompatibleFile,
  isScraperError,
  lookupWithCacheFallback,
  normalizeMovieSourceOrder,
  ScraperError,
} from '@115master/movie-source'
import {
  createMovieScraperService,
  createMovieSourceClient,
  parseRetryAfter,
} from '@115master/movie-source/service'
import { computed } from 'vue'
import {
  createHostJavBusClient,
  createHostJavDBClient,
  createHostStashDBClient,
  createHostThePornDBClient,
  createHostTmdbClient,
} from '@/adapters/movieSource/clients'
import {
  defaultCategoryOrders,
  defaultOrder,
  hasSavedSelection,
  normalizeOrder,
  readSelection,
  resolveStoredCategoryOrders,
} from '@/gallery/preferences/order'
import { catalogs, lookupOffline } from '@/offline'
import { historySessionSignal, readUid } from '@/pages/video/data/historyAccount'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB } from '@/preferences/thePornDB'
import { getEffectiveTmdbConfigId, getEffectiveTmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { userSettings } from '@/utils/userSettings'
import { createHostLibreDmmClient } from './libreDmm'
import { calculateDriveOshash } from './oshash'
import { animeIndexes } from './titleIndexes'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

export const HOST_USER_AGENT = '115Master/1.0 (https://github.com/cbingb666/115master)'

function browserParseHtml(raw: string): Document {
  return new DOMParser().parseFromString(raw, 'text/html')
}

function browserParseXml(raw: string): Document {
  return new DOMParser().parseFromString(raw, 'application/xml')
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted)
    return true
  return error instanceof DOMException && error.name === 'AbortError'
}

/** 全局唯一共享限流池：长廊、播放页、旧列表与影库后台统一排队，P0/P1 前台自动抢占 P2/P3 后台。 */
export const hostRateLimiter = createSourceRateLimiterPool()

/** 全局唯一共享半开熔断器：按声明式 isolationGroup 隔离冷却域，全端即时共享冷却态。 */
export const hostCircuitBreaker = createSourceCircuitBreaker()

/** 全局唯一共享来源人机验证态：长廊、播放页、旧列表与影库后台共享同一份验证冷却记录。 */
export const hostOriginVerification = createOriginVerificationState()

/** 全局唯一共享豆瓣回退搜索子端点冷却态：与豆瓣主路径隔离，避免 weixin 403 连坐整源熔断。 */
export const hostDoubanFallbackCooldown = createDoubanFallbackCooldownState()

const hostChallengeGuard = createOriginChallengeGuard(hostOriginVerification, 15 * 60_000)

userSettings.watch('javOrigins', (next, prev) => {
  if (!prev || next.JavDB !== prev.JavDB) {
    hostCircuitBreaker.reset('JavDB')
    hostRateLimiter.resetSource('JavDB')
  }
  if (!prev || next.JavBus !== prev.JavBus) {
    hostCircuitBreaker.reset('JavBus')
    hostRateLimiter.resetSource('JavBus')
  }
})

/** 重置宿主全局限流、熔断与人机验证态（供切号与单测隔离使用）。 */
export function resetHostResilienceState(): void {
  hostRateLimiter.dispose()
  hostCircuitBreaker.reset()
  hostDoubanFallbackCooldown.blockedUntil = 0
  hostOriginVerification.blocked.clear()
  hostOriginVerification.allowed.clear()
  hostOriginVerification.pending.clear()
}

const sessionAccountUid = computed(() => readUid(historySessionSignal.value).catch(() => undefined))

async function readAccountSourceOrder(): Promise<MovieSourceId[]> {
  try {
    if (!hasSavedSelection())
      return defaultOrder
    const uid = await sessionAccountUid.value
    const stored = uid && readSelection(uid)
    if (stored)
      return normalizeOrder(stored.order)
  }
  catch {}
  return defaultOrder
}

async function readAccountCategoryOrders() {
  try {
    if (!hasSavedSelection())
      return defaultCategoryOrders
    const uid = await sessionAccountUid.value
    const stored = uid && readSelection(uid)
    if (stored)
      return resolveStoredCategoryOrders(stored)
  }
  catch {}
  return defaultCategoryOrders
}

/** 宿主配置端口：桥接 userSettings / GM_getValue，100% 保持既有存储键名与格式不变。 */
export const monkeyMovieConfigPort: MovieSourceConfigPort = {
  getSnapshot(): MovieSourceConfigSnapshot {
    return {
      javOrigins: userSettings.value.javOrigins,
      stashDB: getEffectiveStashDBConfig(userSettings.value.stashDB),
      thePornDB: getEffectiveThePornDBConfig(readThePornDB()),
      tmdb: {
        configId: getEffectiveTmdbConfigId(),
        getToken: getEffectiveTmdbToken,
      },
    }
  },
  getSourceOrder: readAccountSourceOrder,
  getCategoryOrders: readAccountCategoryOrders,
}

/** 播放页生效配置快照（含开发环境环境变量预填）。 */
export function getEffectiveHostMovieConfigSnapshot(overrides: {
  javOrigins?: MovieSourceConfigSnapshot['javOrigins']
  stashDB?: MovieSourceConfigSnapshot['stashDB']
  thePornDB?: MovieSourceConfigSnapshot['thePornDB']
  tmdbConfigId?: string
} = {}): MovieSourceConfigSnapshot {
  return {
    javOrigins: overrides.javOrigins ?? userSettings.value.javOrigins,
    stashDB: overrides.stashDB ?? getEffectiveStashDBConfig(userSettings.value.stashDB),
    thePornDB: overrides.thePornDB ?? getEffectiveThePornDBConfig(readThePornDB()),
    tmdb: {
      configId: 'tmdbConfigId' in overrides ? overrides.tmdbConfigId : getEffectiveTmdbConfigId(),
      getToken: getEffectiveTmdbToken,
    },
  }
}

export function watchHostJavOrigins(onChange: () => void) {
  return userSettings.watch('javOrigins', () => onChange())
}

const hostTransports = {
  anonymous: gmAnonymousTransport,
  credential: gmRequestTransport,
  bounded: gmBoundedTransport,
} as const

const hostClientFactory: MovieSourceClientFactory = <Id extends MovieSourceId>(
  sourceId: Id,
  config: MovieSourceClientConfigMap[Id],
  transport: Parameters<MovieSourceClientFactory>[2],
  cacheOptions?: Parameters<MovieSourceClientFactory>[3],
): MovieSourceClientMap[Id] => {
  switch (sourceId) {
    case 'JavBus': {
      const options = config as JavBusProviderConfig
      return createHostJavBusClient(
        options.baseUrl,
        {
          allowRedirect: options.allowRedirect ?? getMemberFlowPolicy('JavBus').errorSignals.allowRedirect ?? false,
          challengeGuard: hostChallengeGuard,
          ...(transport !== hostTransports.anonymous ? { transport } : {}),
        },
      ) as MovieSourceClientMap[Id]
    }
    case 'JavDB': {
      const options = config as JavDBProviderConfig
      return createHostJavDBClient(
        options.baseUrl,
        {
          allowRedirect: options.allowRedirect ?? getMemberFlowPolicy('JavDB').errorSignals.allowRedirect ?? false,
          ...(transport !== hostTransports.anonymous ? { transport } : {}),
        },
      ) as MovieSourceClientMap[Id]
    }
    case 'StashDB': {
      const stashConfig = config as Readonly<StashDBClientConfig>
      return (transport !== hostTransports.credential
        ? createHostStashDBClient(stashConfig, transport)
        : createHostStashDBClient(stashConfig)) as MovieSourceClientMap[Id]
    }
    case 'ThePornDB': {
      const tpConfig = config as Readonly<ThePornDBConfig>
      return (transport !== hostTransports.credential
        ? createHostThePornDBClient(tpConfig, transport)
        : createHostThePornDBClient(tpConfig)) as MovieSourceClientMap[Id]
    }
    case 'TMDB': {
      const options = config as TmdbProviderConfig
      if (options.configId) {
        return (transport !== hostTransports.bounded
          ? createHostTmdbClient(options.configId, transport)
          : createHostTmdbClient(options.configId)) as MovieSourceClientMap[Id]
      }
      return createMovieSourceClient('TMDB', options, transport, cacheOptions) as MovieSourceClientMap[Id]
    }
    case 'Douban': {
      const doubanConfig = config as DoubanProviderConfig
      return createMovieSourceClient('Douban', {
        fallbackCooldownState: hostDoubanFallbackCooldown,
        ...doubanConfig,
      }, transport, cacheOptions) as MovieSourceClientMap[Id]
    }
    case 'LibreDMM':
      return createHostLibreDmmClient(transport === hostTransports.anonymous ? hostTransports.bounded : transport) as MovieSourceClientMap[Id]
    case 'AVBase':
    case 'JustWatch':
    case 'Cinemeta':
    case 'IMDb':
    case 'TVmaze':
    case 'Bangumi':
    case 'AniList':
      return createMovieSourceClient(sourceId, config, transport, cacheOptions)
    default: {
      const _exhaustive: never = sourceId
      return _exhaustive
    }
  }
}

const hostCacheOptions = {
  cache: dataCache,
  ttlMs: MOVIE_CACHE_TTL_MS,
  negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
} as const

/** 全局唯一共享刮削引擎实例：影库后台与前台统一经由它调度并共享限流/熔断/人机验证态。 */
export const hostScraperEngine = createScraperEngine({
  lookupOffline: catalogs.some(item => item.available) ? lookupOffline : undefined,
  config: monkeyMovieConfigPort,
  transports: hostTransports,
  cache: hostCacheOptions,
  createClient: hostClientFactory,
  parseHtml: browserParseHtml,
  parseXml: browserParseXml,
  userAgent: HOST_USER_AGENT,
  titleIdentity: { wikidata: true, animeIndexes },
  rateLimiter: hostRateLimiter,
  circuitBreaker: hostCircuitBreaker,
  verification: hostOriginVerification,
  doubanFallbackCooldown: hostDoubanFallbackCooldown,
})

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {})
    return Promise.reject(signal.reason)
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => {})
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function runWithSharedResilience<T>(
  sourceId: MovieSourceId,
  signal: AbortSignal | undefined,
  task: (activeSignal: AbortSignal, context?: ScheduledTaskContext) => Promise<T>,
  priority: ScrapePriority = 0,
  paceHttp = false,
): Promise<T> {
  if (signal?.aborted)
    return Promise.reject(signal.reason)

  if (!hostCircuitBreaker.canAttempt(sourceId)) {
    const lastError = hostCircuitBreaker.getLastError(sourceId)
    if (lastError)
      return Promise.reject(lastError)
    const cooldownUntil = hostCircuitBreaker.getCooldownUntil(sourceId)
    return Promise.reject(new ScraperError(
      'rate_limited',
      `${getMovieSourceMeta(sourceId).name}限流冷却中`,
      { ...(cooldownUntil !== undefined ? { retryAt: cooldownUntil } : {}) },
    ))
  }

  return hostRateLimiter.schedule(
    sourceId,
    (scheduledSignal, taskContext) => {
      const activeSignal = scheduledSignal ?? signal ?? new AbortController().signal
      if (activeSignal.aborted)
        return Promise.reject(activeSignal.reason)
      if (!hostCircuitBreaker.canAttempt(sourceId)) {
        const lastError = hostCircuitBreaker.getLastError(sourceId)
        if (lastError)
          return Promise.reject(lastError)
        const cooldownUntil = hostCircuitBreaker.getCooldownUntil(sourceId)
        return Promise.reject(new ScraperError(
          'rate_limited',
          `${getMovieSourceMeta(sourceId).name}限流冷却中`,
          { ...(cooldownUntil !== undefined ? { retryAt: cooldownUntil } : {}) },
        ))
      }
      hostCircuitBreaker.beginAttempt(sourceId)
      const flowPolicy = hostRateLimiter.getFlowPolicy(sourceId)
      const startedAt = Date.now()
      const recordErrorOutcome = (error: unknown) => {
        const elapsed = Math.max(0, Date.now() - startedAt - (taskContext?.getLocalPacingDelayMs() ?? 0))
        if (isScraperError(error, 'rate_limited'))
          hostRateLimiter.recordOutcome(sourceId, 'rate_limited', { elapsedMs: elapsed, priority })
        else if (isScraperError(error, 'challenge'))
          hostRateLimiter.recordOutcome(sourceId, 'challenge', { elapsedMs: elapsed, priority })
        else if ((error instanceof DOMException && error.name === 'TimeoutError') || elapsed > flowPolicy.circuitBreaker.degradedLatencyMs)
          hostRateLimiter.recordOutcome(sourceId, 'latency_degraded', { elapsedMs: elapsed, priority })
      }
      let promise: Promise<T>
      try {
        const result = Promise.resolve(task(activeSignal, taskContext))
        promise = paceHttp ? result : raceWithAbort(result, activeSignal)
      }
      catch (error) {
        if (!isAbortLikeError(error, activeSignal)) {
          hostCircuitBreaker.recordFailure(sourceId, error)
          recordErrorOutcome(error)
        }
        return Promise.reject(error)
      }
      return promise.then(
        (result) => {
          const elapsed = Math.max(0, Date.now() - startedAt - (taskContext?.getLocalPacingDelayMs() ?? 0))
          hostCircuitBreaker.recordSuccess(sourceId, elapsed)
          hostRateLimiter.recordOutcome(
            sourceId,
            elapsed > flowPolicy.circuitBreaker.degradedLatencyMs ? 'latency_degraded' : 'success',
            { elapsedMs: elapsed, priority },
          )
          return result
        },
        (error) => {
          if (!isAbortLikeError(error, activeSignal)) {
            hostCircuitBreaker.recordFailure(sourceId, error)
            recordErrorOutcome(error)
          }
          throw error
        },
      )
    },
    { signal, priority, paceHttp },
  )
}

export function isExternalArtworkUrl(url: string): boolean {
  if (!URL.canParse(url))
    return false
  const target = new URL(url)
  return target.protocol === 'https:' && !target.username && !target.password
    && !/(?:^|\.)(?:115\.com|115cdn\.net|115vod\.com|anxia\.com)\.?$/i.test(target.hostname)
}

export function lookupJavDetailSource(
  sourceId: 'JavDB' | 'JavBus' | 'LibreDMM',
  code: string,
  priority: ScrapePriority,
  signal: AbortSignal,
) {
  if (sourceId === 'LibreDMM') {
    return runWithSharedResilience(sourceId, signal, active => hostClientFactory(sourceId, {}, hostTransports.bounded)
      .lookup({ code }, { signal: active, strict: true }), priority)
  }
  const baseUrl = monkeyMovieConfigPort.getSnapshot().javOrigins[sourceId]
  if (!isExternalArtworkUrl(baseUrl))
    return Promise.reject(new ScraperError('network', '番号详情补查来源不可用'))
  return runWithSharedResilience(sourceId, signal, (active, context) => {
    const flow = hostRateLimiter.getFlowPolicy(sourceId)
    let remainingRequests = sourceId === 'JavDB' ? 2 : 1
    const transport: typeof gmBoundedTransport = (url, init) => {
      const send = async (httpSignal?: AbortSignal) => {
        if (new URL(url).origin !== baseUrl)
          throw new ScraperError('network', '番号详情补查地址与来源不一致')
        if (!remainingRequests)
          throw new ScraperError('network', '番号详情补查已达到请求上限')
        remainingRequests--
        const response = await gmBoundedTransport(url, {
          ...init,
          credentials: 'omit',
          redirect: 'manual',
          signal: httpSignal,
          timeout: flow.timeout.requestBudgetMs,
        })
        const retryAfter = response.headers.get('retry-after')
        const blocked = [401, 405, 418].includes(response.status)
        const retryAt = parseRetryAfter(retryAfter)
        if (Number.isFinite(retryAt) && ((!response.ok && retryAfter) || response.status >= 500))
          hostRateLimiter.penalize(sourceId, retryAt)
        if (blocked)
          throw new ScraperError('challenge', '番号详情补查触发来源验证', { httpStatus: response.status, retryAt })
        return response
      }
      return context?.paceHttp(send, active) ?? send(active)
    }
    const client = hostClientFactory(sourceId, { baseUrl, parseHtml: browserParseHtml, allowRedirect: false }, transport, hostCacheOptions)
    return client.lookup({ code }, { signal: active, strict: true })
  }, priority, true)
}

const baseHostMovieService = createMovieScraperService({
  config: monkeyMovieConfigPort,
  transports: hostTransports,
  cache: hostCacheOptions,
  oshash: {
    compute: ({ fileKey, size }, signal) => calculateDriveOshash({ pickCode: fileKey, size }, signal),
  },
  createClient: hostClientFactory,
  parseHtml: browserParseHtml,
  parseXml: browserParseXml,
  userAgent: HOST_USER_AGENT,
})

function wrapFallbackProvider(provider: MovieSourceProvider): MovieSourceProvider {
  return {
    id: provider.id,
    baseUrl: provider.baseUrl,
    getCached: provider.getCached
      ? async (avNumber) => {
        try {
          return await provider.getCached!(avNumber)
        }
        catch {
          return undefined
        }
      }
      : undefined,
    lookup: (query, options) => runWithSharedResilience(
      provider.id,
      options.signal,
      activeSignal => provider.lookup(query, { ...options, signal: activeSignal }),
    ),
  }
}

/** 宿主统一影片服务门面单例：全端共享唯一 `hostRateLimiter`、`hostCircuitBreaker` 与 `hostOriginVerification`。 */
export const hostMovieService: MovieScraperService = {
  identify: baseHostMovieService.identify,
  parseNfo: baseHostMovieService.parseNfo,
  createFileOshash: baseHostMovieService.createFileOshash,
  testConnection: baseHostMovieService.testConnection,
  createBatchSession: options => baseHostMovieService.createBatchSession({
    lookupOffline: catalogs.some(item => item.available) ? lookupOffline : undefined,
    doubanFallbackCooldown: hostDoubanFallbackCooldown,
    ...options,
  }),

  planSingleLookup(file: SingleLookupFile, options?: SingleLookupOptions): SingleLookupPlan {
    const plan = baseHostMovieService.planSingleLookup(file, options)
    return {
      ...plan,
      sources: plan.sources.map(entry => ({
        ...entry,
        load: signal => runWithSharedResilience(entry.id, signal, entry.load),
      })),
    }
  },

  async lookupFallback(input, signal): Promise<MovieSourceResult | undefined> {
    const avNumber = input.avNumber?.trim() || (input.filename ? identifyMedia({ filename: input.filename }).code : undefined)
    if (!avNumber)
      return undefined

    const snapshot = monkeyMovieConfigPort.getSnapshot()
    if (!input.sourceIds?.length) {
      const offline = await lookupOffline(avNumber, signal ?? new AbortController().signal)
      if (offline && !input.isCancelled?.())
        return offline
    }
    const requestedIds = input.sourceIds?.length ? input.sourceIds : (['JavDB', 'JavBus'] as const)
    const providers: MovieSourceProvider[] = []

    for (const id of requestedIds) {
      if (id === 'JavDB') {
        const client = hostClientFactory('JavDB', { baseUrl: snapshot.javOrigins.JavDB, parseHtml: browserParseHtml }, hostTransports.anonymous, hostCacheOptions)
        providers.push(wrapFallbackProvider(client))
      }
      else if (id === 'JavBus') {
        const client = hostClientFactory('JavBus', { baseUrl: snapshot.javOrigins.JavBus, allowRedirect: false, challengeGuard: hostChallengeGuard, parseHtml: browserParseHtml }, hostTransports.anonymous, hostCacheOptions)
        providers.push(wrapFallbackProvider(client))
      }
      else if (id === 'LibreDMM' && isLibreDmmCompatibleFile(input.filename)) {
        providers.push(wrapFallbackProvider(hostClientFactory('LibreDMM', {}, hostTransports.bounded)))
      }
      else if (id === 'AVBase') {
        const client = hostClientFactory('AVBase', { parseHtml: browserParseHtml }, hostTransports.anonymous, hostCacheOptions)
        providers.push(wrapFallbackProvider(client))
      }
      else if (id === 'StashDB' && snapshot.stashDB.apiKey) {
        const client = hostClientFactory('StashDB', snapshot.stashDB, hostTransports.credential, hostCacheOptions)
        providers.push(wrapFallbackProvider(client))
      }
      else if (id === 'ThePornDB' && snapshot.thePornDB.apiKey) {
        const client = hostClientFactory('ThePornDB', snapshot.thePornDB, hostTransports.credential, hostCacheOptions)
        providers.push(wrapFallbackProvider(client))
      }
    }

    if (!providers.length)
      return undefined

    const rawOrder = input.sourceOrder
      ?? (monkeyMovieConfigPort.getSourceOrder ? await monkeyMovieConfigPort.getSourceOrder() : undefined)
      ?? snapshot.sourceOrder
      ?? DEFAULT_MOVIE_SOURCE_ORDER
    if (signal?.aborted || input.isCancelled?.())
      return undefined

    const order = normalizeMovieSourceOrder(rawOrder)
    providers.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))

    const cancelled = () => Boolean(signal?.aborted || input.isCancelled?.())
    for (const provider of providers) {
      if (!provider.getCached)
        continue
      const cached = await provider.getCached(avNumber)
      if (cancelled())
        return undefined
      if (cached)
        return cached
    }

    const activeProviders = providers
      .filter(provider => hostCircuitBreaker.canAttempt(provider.id))
      .map<MovieSourceProvider>(provider => ({
        id: provider.id,
        baseUrl: provider.baseUrl,
        lookup: provider.lookup,
      }))
    if (!activeProviders.length)
      return undefined

    const result = await lookupWithCacheFallback(activeProviders, {
      avNumber,
      signal,
      isCancelled: input.isCancelled,
    })
    return result
  },
}
