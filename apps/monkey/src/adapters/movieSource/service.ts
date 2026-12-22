import type { MovieSourceId, MovieSourceProvider, MovieSourceResult, StashDBClientConfig } from '@115master/movie-source'
import type {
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
  createOriginChallengeGuard,
  createOriginVerificationState,
  createScraperEngine,
  createSourceCircuitBreaker,
  createSourceRateLimiterPool,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getMovieSourceMeta,
  identifyMedia,
  lookupWithCacheFallback,
  normalizeMovieSourceOrder,
  ScraperError,
} from '@115master/movie-source'
import {
  createMovieScraperService,
  createMovieSourceClient,
  DEFAULT_THEPORNDB_CONFIG,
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
import { historySessionSignal, readUid } from '@/pages/video/data/historyAccount'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB } from '@/preferences/thePornDB'
import { tmdbConfigId, tmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { userSettings } from '@/utils/userSettings'
import { calculateDriveOshash } from './oshash'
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

const hostRateLimiterClockOffsets = new Map<MovieSourceId, number>()
const hostRateLimiterPools = new Map<MovieSourceId, ReturnType<typeof createSourceRateLimiterPool>>()

function getSourcePool(sourceId: MovieSourceId) {
  let pool = hostRateLimiterPools.get(sourceId)
  if (!pool) {
    pool = createSourceRateLimiterPool({
      now: () => Date.now() + (hostRateLimiterClockOffsets.get(sourceId) ?? 0),
    })
    hostRateLimiterPools.set(sourceId, pool)
  }
  return pool
}

function resetSourceRateLimitInterval(sourceId: MovieSourceId): void {
  const pool = hostRateLimiterPools.get(sourceId)
  if (!pool)
    return
  const policy = pool.getPolicy(sourceId)
  const step = Math.max(policy.minIntervalMs, policy.backgroundMinIntervalMs ?? 0, 1_000)
  hostRateLimiterClockOffsets.set(sourceId, (hostRateLimiterClockOffsets.get(sourceId) ?? 0) + step)
}

/** 全局唯一共享限流池：长廊、播放页、旧列表与影库后台统一排队，P0/P1 前台自动抢占 P2/P3 后台。 */
export const hostRateLimiter: ReturnType<typeof createSourceRateLimiterPool> = {
  getPolicy: sourceId => getSourcePool(sourceId).getPolicy(sourceId),
  isIdle: sourceId => getSourcePool(sourceId).isIdle(sourceId),
  getRunningCount: sourceId => getSourcePool(sourceId).getRunningCount(sourceId),
  penalize: (sourceId, untilMs) => {
    const offset = hostRateLimiterClockOffsets.get(sourceId) ?? 0
    getSourcePool(sourceId).penalize(sourceId, untilMs + offset)
  },
  schedule: (sourceId, task, options) => getSourcePool(sourceId).schedule(sourceId, task, options),
  dispose: () => {
    for (const pool of hostRateLimiterPools.values())
      pool.dispose()
    hostRateLimiterPools.clear()
    hostRateLimiterClockOffsets.clear()
  },
}

/** 全局唯一共享半开熔断器：任一端触发豆瓣/JavBus 等源风控冷却，全端即时共享冷却态。 */
export const hostCircuitBreaker = createSourceCircuitBreaker()

/** 全局唯一共享来源人机验证态：长廊、播放页、旧列表与影库后台共享同一份验证冷却记录。 */
export const hostOriginVerification = createOriginVerificationState()

const hostChallengeGuard = createOriginChallengeGuard(hostOriginVerification, 15 * 60_000)

/** 用户切换 JavDB / JavBus 主站地址时，清除旧域名的熔断冷却与最小发包间隔，避免新站点被旧域名阻塞。 */
userSettings.watch('javOrigins', (next, prev) => {
  if (!prev || next.JavDB !== prev.JavDB) {
    hostCircuitBreaker.reset('JavDB')
    resetSourceRateLimitInterval('JavDB')
  }
  if (!prev || next.JavBus !== prev.JavBus) {
    hostCircuitBreaker.reset('JavBus')
    resetSourceRateLimitInterval('JavBus')
  }
})

/** 重置宿主全局限流、熔断与人机验证态（供切号与单测隔离使用）。 */
export function resetHostResilienceState(): void {
  hostRateLimiter.dispose()
  hostCircuitBreaker.reset()
  hostOriginVerification.blocked.clear()
  hostOriginVerification.allowed.clear()
  hostOriginVerification.pending.clear()
}

/** 同一登录会话内的官方旧列表预览共享一次账号核验。 */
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
      stashDB: userSettings.value.stashDB,
      thePornDB: readThePornDB() ?? DEFAULT_THEPORNDB_CONFIG,
      tmdb: {
        configId: tmdbConfigId(),
        getToken: tmdbToken,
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
      configId: overrides.tmdbConfigId ?? tmdbConfigId(),
      getToken: tmdbToken,
    },
  }
}

export function watchHostJavOrigins(onChange: () => void) {
  return userSettings.watch('javOrigins', () => onChange())
}

/**
 * 经由 `@/adapters/movieSource/clients` 路由单文件 / 旧列表 / 连接测试 / 影库客户端创建，
 * 保证 `vite.mock.config.ts` 的 mock alias 与现有测试替身继续无缝生效，
 * 并强制对 JavBus 注入全局唯一 `hostChallengeGuard`（覆盖 `createMovieScraperService` 内部私有 guard）。
 */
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
          allowRedirect: options.allowRedirect,
          challengeGuard: hostChallengeGuard,
        },
      ) as MovieSourceClientMap[Id]
    }
    case 'JavDB':
      return createHostJavDBClient((config as JavDBProviderConfig).baseUrl) as MovieSourceClientMap[Id]
    case 'StashDB':
      return createHostStashDBClient(config as Readonly<StashDBClientConfig>) as MovieSourceClientMap[Id]
    case 'ThePornDB':
      return createHostThePornDBClient(config as Readonly<ThePornDBConfig>) as MovieSourceClientMap[Id]
    case 'TMDB': {
      const options = config as TmdbProviderConfig
      if (options.configId)
        return createHostTmdbClient(options.configId) as MovieSourceClientMap[Id]
      return createMovieSourceClient('TMDB', options, transport, cacheOptions) as MovieSourceClientMap[Id]
    }
    case 'Douban':
    case 'JustWatch':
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

const hostTransports = {
  anonymous: gmAnonymousTransport,
  credential: gmRequestTransport,
  bounded: gmBoundedTransport,
} as const

const hostCacheOptions = {
  cache: dataCache,
  ttlMs: MOVIE_CACHE_TTL_MS,
  negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
} as const

/** 全局唯一共享刮削引擎实例：影库后台与前台统一经由它调度并共享限流/熔断/人机验证态。 */
export const hostScraperEngine = createScraperEngine({
  config: monkeyMovieConfigPort,
  transports: hostTransports,
  cache: hostCacheOptions,
  createClient: hostClientFactory,
  parseHtml: browserParseHtml,
  parseXml: browserParseXml,
  userAgent: HOST_USER_AGENT,
  rateLimiter: hostRateLimiter,
  circuitBreaker: hostCircuitBreaker,
  verification: hostOriginVerification,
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
  task: (activeSignal: AbortSignal) => Promise<T>,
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
    (scheduledSignal) => {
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
      const startedAt = Date.now()
      let promise: Promise<T>
      try {
        promise = raceWithAbort(Promise.resolve(task(activeSignal)), activeSignal)
      }
      catch (error) {
        if (!isAbortLikeError(error, activeSignal))
          hostCircuitBreaker.recordFailure(sourceId, error)
        return Promise.reject(error)
      }
      return promise.then(
        (result) => {
          hostCircuitBreaker.recordSuccess(sourceId, Date.now() - startedAt)
          return result
        },
        (error) => {
          if (!isAbortLikeError(error, activeSignal))
            hostCircuitBreaker.recordFailure(sourceId, error)
          throw error
        },
      )
    },
    { signal, priority: 0 },
  )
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
  createBatchSession: baseHostMovieService.createBatchSession,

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
