import type { ArtworkHandle, HtmlDocumentParser, MovieSourceId, MovieSourceResult, MovieTransport, XmlDocumentParser } from '../model/types.ts'
import type { BatchMergeQuery, BatchMergeSite, BatchMergeSitePayload, BatchMergeState } from '../orchestrator/batchMerge.ts'
import type { OriginChallengeGuard, OriginVerificationState } from '../orchestrator/challengeGuard.ts'
import type { SourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import type { HedgedCandidateRunMeta } from '../orchestrator/hedged.ts'
import type { SourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import type { DoubanFallbackCooldownState } from '../providers/douban/client.ts'
import type { MediaLookupQuery } from '../providers/types.ts'
import type { CategorySourceOrders, ScrapableMediaCategory } from '../registry/index.ts'
import type { MovieSourceClientFactory } from './clientFactory.ts'
import type { PauseableClock } from './clock.ts'
import type {
  ConfiguredMovieSource,
  MoviePermissionPort,
  MoviePermissionPreferences,
  MovieSourceConfigPort,
  MovieTransportFactory,
} from './config.ts'
import type { MovieLookupError, MovieLookupStatus } from './failure.ts'
import { createMemoryKeyValueCache } from '../cache/memory.ts'
import { isScraperError } from '../model/errors.ts'
import {
  DEFAULT_LOCAL_NFO_WINDOW_MS,
  DEFAULT_PORTRAIT_LIMIT,
  extractOnlineArtworkHandles,
  filterAvailablePayload,
  resolveBatchMerge,
} from '../orchestrator/batchMerge.ts'
import {
  createOriginChallengeGuard,
  createOriginVerificationState,
} from '../orchestrator/challengeGuard.ts'
import { createSourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import { DEFAULT_HARD_DEADLINE_MS, DEFAULT_HEDGE_DELAY_MS } from '../orchestrator/hedged.ts'
import { createSourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import { createDoubanFallbackCooldownState } from '../providers/douban/client.ts'
import { isLibreDmmCompatibleFile } from '../providers/libredmm/client.ts'
import {
  createDefaultCategorySourceOrders,
  getEffectiveCategorySources,
  SCRAPABLE_MEDIA_CATEGORIES,
} from '../registry/index.ts'
import { createMovieSourceClient } from './clientFactory.ts'
import { createPauseableClock } from './clock.ts'
import { isSameConfiguredSource, isSupportedHttpsOrigin } from './config.ts'
import { formatMovieFailureDetail, MovieLookupError as LookupError, normalizeMovieLookupError } from './failure.ts'

export const DEFAULT_BATCH_ROW_TIMEOUT_MS = DEFAULT_HARD_DEADLINE_MS
export const DEFAULT_BATCH_MEMORY_CACHE_MAX_ENTRIES = 512
export const DEFAULT_BATCH_MEMORY_CACHE_TTL_MS = 30 * 60 * 1000
export const DEFAULT_BATCH_MEMORY_NEGATIVE_TTL_MS = 5 * 60 * 1000

const KEY_FREE_MEDIA_SOURCES = new Set<MovieSourceId>([
  'Douban',
  'JustWatch',
  'Cinemeta',
  'IMDb',
  'TVmaze',
  'Bangumi',
  'AniList',
])

export interface BatchSessionItem {
  key: string
  filename: string
  parentDirName?: string
  parentDirNames?: readonly string[]
  duration?: number
}

export interface BatchSessionContext {
  signal: AbortSignal
  retry?: boolean
  bad?: ReadonlySet<string>
}

export interface BatchSessionResult<Ctx> {
  payload: BatchMergeSitePayload<Ctx>
  status: MovieLookupStatus
  confirmed: boolean
  stage: string
  category?: ScrapableMediaCategory
  policyVersion?: number
  failure?: MovieLookupError
  detail?: string
  retryAt?: number
}

export interface BatchPreferencesUpdateResult {
  policyVersion: number
  affectedCategories: ScrapableMediaCategory[]
  revokedSources: MovieSourceId[]
  invalidatedKeys: string[]
}

export interface MovieBatchSessionOptions<
  Ctx extends BatchSessionContext,
  TItem extends BatchSessionItem = BatchSessionItem,
> {
  permission: MoviePermissionPort
  verification?: OriginVerificationState
  doubanFallbackCooldown?: DoubanFallbackCooldownState
  rateLimiter?: SourceRateLimiterPool
  circuitBreaker?: SourceCircuitBreaker
  clock?: PauseableClock
  portraitLimit?: number
  rowTimeoutMs?: number
  hedgeDelayMs?: number
  /** 目录快照是否完整，决定是否启用本地 NFO 600ms 并行优先窗口 */
  isLocalFast?: () => boolean
  localNfoWindowMs?: number
  cacheMaxEntries?: number
  cacheTtlMs?: number
  cacheNegativeTtlMs?: number
  lookupOffline?: (code: string, signal: AbortSignal) => Promise<MovieSourceResult<Ctx> | undefined>
  loadLocal: (item: TItem, ctx: Ctx) => Promise<BatchMergeSitePayload<Ctx>>
  createOnlineArtworkHandle: (
    source: ConfiguredMovieSource,
    role: 'poster' | 'fanart' | 'actor',
    id: string,
    url: string,
    actor?: string,
    referer?: string,
  ) => ArtworkHandle<Ctx>
  createHtmlTransport?: (source: ConfiguredMovieSource, ctx: Ctx) => MovieTransport
  createApiTransport?: (
    source: ConfiguredMovieSource,
    ctx: Ctx,
    onFailure: (error: unknown) => void,
  ) => MovieTransport
  onDispose?: () => void
}

export interface MovieBatchSession<
  Ctx extends BatchSessionContext,
  TItem extends BatchSessionItem = BatchSessionItem,
> {
  readonly signal: AbortSignal
  readonly clock: PauseableClock
  readonly verification: OriginVerificationState
  readonly challengeGuard: OriginChallengeGuard
  readonly rateLimiter: SourceRateLimiterPool
  readonly circuitBreaker: SourceCircuitBreaker
  readonly policyVersion: number
  resolve: (
    item: TItem,
    ctx: Ctx,
    overrides?: Pick<BatchSessionContext, 'retry' | 'bad'>,
  ) => Promise<BatchSessionResult<Ctx>>
  /** 平滑更新源顺序与开关，保留已完成命中行与正缓存，仅重排受影响分类的未匹配/失败行。 */
  updatePreferences: (next: MoviePermissionPreferences) => BatchPreferencesUpdateResult
  pause: (paused: boolean) => void
  dispose: () => void
}

interface BatchRowState<Ctx> {
  stage: string
  category?: ScrapableMediaCategory
  policyVersion: number
  deadline: number
  resolved?: BatchMergeSitePayload<Ctx>
  mergeState: BatchMergeState<Ctx>
  failure?: MovieLookupError
  pending?: {
    signal: AbortSignal
    policyVersion: number
    promise: Promise<BatchSessionResult<Ctx>>
  }
}

export interface BatchSessionDeps {
  config: MovieSourceConfigPort
  transports: MovieTransportFactory
  createClient?: MovieSourceClientFactory
  parseHtml?: HtmlDocumentParser
  parseXml?: XmlDocumentParser
  userAgent?: string
}

function buildResult<Ctx>(
  payload: BatchMergeSitePayload<Ctx>,
  stage: string,
  failure?: MovieLookupError,
  extra?: { category?: ScrapableMediaCategory, policyVersion?: number },
): BatchSessionResult<Ctx> {
  return {
    payload,
    status: failure?.status ?? 'ready',
    confirmed: !failure,
    stage,
    category: extra?.category,
    policyVersion: extra?.policyVersion,
    failure,
    detail: failure ? `${stage} · ${formatMovieFailureDetail(stage, failure)}` : undefined,
    retryAt: failure?.retryAt,
  }
}

function hasEffectiveMatch<Ctx>(payload: BatchMergeSitePayload<Ctx> | undefined): boolean {
  if (!payload)
    return false
  return Boolean(payload.result?.movie || payload.poster || payload.stills.length)
}

function effectiveOrdersForPreferences(prefs: MoviePermissionPreferences): CategorySourceOrders {
  if (prefs.categoryOrders)
    return prefs.categoryOrders as CategorySourceOrders
  const fallback = createDefaultCategorySourceOrders()
  const ids = prefs.sources.map(source => source.id)
  if (!ids.length)
    return fallback
  for (const category of SCRAPABLE_MEDIA_CATEGORIES) {
    const allowed = new Set(fallback[category])
    const present = ids.filter(id => allowed.has(id))
    fallback[category] = [...new Set([...present, ...fallback[category]])]
  }
  return fallback
}

function isMediaLookupQuery(query: BatchMergeQuery): query is MediaLookupQuery {
  return typeof query === 'object' && query !== null && 'category' in query
}

/**
 * 会话级批量影片刮削器（供 Space 长廊与未来影库共享）：
 * - 行去重与在途 Promise 复用
 * - 暂停感知时钟与单行 5 秒硬超时控制
 * - 分源独立限流桶 + 源级半开熔断 + 阶梯对冲编排
 * - 本地 NFO 与在线 600ms 优先窗口解耦 + 字段级合并
 * - 第三方在线结果仅驻留纯内存缓存，撤权信号触发即刻清空不落盘
 */
export function createMovieBatchSession<
  Ctx extends BatchSessionContext,
  TItem extends BatchSessionItem = BatchSessionItem,
>(
  deps: BatchSessionDeps,
  options: MovieBatchSessionOptions<Ctx, TItem>,
): MovieBatchSession<Ctx, TItem> {
  const { permission } = options
  let currentPreferences: MoviePermissionPreferences = permission.preferences
  let currentPolicyVersion = permission.preferences.sourcePolicyVersion ?? permission.revision ?? 0
  const lifetime = new AbortController()
  const clock = options.clock ?? createPauseableClock()
  const verification = options.verification ?? createOriginVerificationState()
  const doubanFallbackCooldown = options.doubanFallbackCooldown ?? createDoubanFallbackCooldownState()
  const challengeGuard = createOriginChallengeGuard(verification, 15 * 60_000)
  const paceHttpByCtx = new WeakMap<object, HedgedCandidateRunMeta['paceHttp']>()
  const ownsRateLimiter = !options.rateLimiter
  const rateLimiter = options.rateLimiter ?? createSourceRateLimiterPool()
  const circuitBreaker = options.circuitBreaker ?? createSourceCircuitBreaker()
  const portraitLimit = options.portraitLimit ?? DEFAULT_PORTRAIT_LIMIT
  const rowTimeoutMs = options.rowTimeoutMs ?? DEFAULT_BATCH_ROW_TIMEOUT_MS
  const hedgeDelayMs = options.hedgeDelayMs ?? DEFAULT_HEDGE_DELAY_MS
  const localNfoWindowMs = options.localNfoWindowMs ?? DEFAULT_LOCAL_NFO_WINDOW_MS
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_BATCH_MEMORY_CACHE_TTL_MS
  const cacheNegativeTtlMs = options.cacheNegativeTtlMs ?? DEFAULT_BATCH_MEMORY_NEGATIVE_TTL_MS

  const memoryCache = createMemoryKeyValueCache({
    maxEntries: options.cacheMaxEntries ?? DEFAULT_BATCH_MEMORY_CACHE_MAX_ENTRIES,
    signal: lifetime.signal,
  })
  const cacheOptions = {
    cache: memoryCache,
    ttlMs: cacheTtlMs,
    negativeTtlMs: cacheNegativeTtlMs,
  } as const

  const rows = new Map<string, BatchRowState<Ctx>>()

  function dispose() {
    permission.signal.removeEventListener('abort', dispose)
    lifetime.abort()
    rows.clear()
    if (ownsRateLimiter)
      rateLimiter.dispose()
    options.onDispose?.()
  }

  if (permission.signal.aborted)
    dispose()
  else
    permission.signal.addEventListener('abort', dispose, { once: true })

  function wrapOnlineArtwork(
    source: ConfiguredMovieSource,
    result: MovieSourceResult,
  ): BatchMergeSitePayload<Ctx> {
    const artwork = extractOnlineArtworkHandles<Ctx>(result, {
      source: source.id,
      origin: source.origin,
      allowedImageOrigins: source.allowedImageOrigins,
      portraitLimit,
      createHandle: (role, id, url, actor, referer) =>
        options.createOnlineArtworkHandle(source, role, id, url, actor, referer),
    })
    return {
      result: { ...result, artwork },
      poster: artwork.poster,
      stills: artwork.stills,
      portraits: artwork.portraits,
    }
  }

  async function resolveSite(
    source: ConfiguredMovieSource,
    query: BatchMergeQuery,
    item: TItem,
    ctx: Ctx,
  ): Promise<BatchMergeSitePayload<Ctx> | undefined> {
    const { duration } = item
    if (source.id === 'LibreDMM') {
      if (typeof query !== 'string' || !isLibreDmmCompatibleFile(item.filename))
        return undefined
      const transport = options.createApiTransport?.(source, ctx, () => {}) ?? deps.transports.bounded
      const client = (deps.createClient ?? createMovieSourceClient)('LibreDMM', {}, transport, cacheOptions)
      const result = await client.lookup({ code: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
      return result ? wrapOnlineArtwork(source, result) : undefined
    }

    if (source.id === 'JavBus' || source.id === 'JavDB' || source.id === 'AVBase') {
      if (!isSupportedHttpsOrigin(source.origin))
        throw new LookupError('unavailable', { reason: '来源地址无效，仅支持标准 HTTPS 主站地址' })
      if (typeof query !== 'string')
        return undefined

      const transport = options.createHtmlTransport?.(source, ctx)
        ?? deps.transports.createBatchHtml?.(source, ctx)
        ?? deps.transports.anonymous
      const client = source.id === 'JavBus'
        ? createMovieSourceClient('JavBus', {
            baseUrl: source.origin,
            allowRedirect: false,
            challengeGuard,
            parseHtml: deps.parseHtml,
          }, transport, cacheOptions)
        : source.id === 'JavDB'
          ? createMovieSourceClient('JavDB', {
              baseUrl: source.origin,
              allowRedirect: false,
              parseHtml: deps.parseHtml,
            }, transport, cacheOptions)
          : createMovieSourceClient('AVBase', { parseHtml: deps.parseHtml }, transport, cacheOptions)
      const data = await client.lookup({ code: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
      return data ? wrapOnlineArtwork(source, data) : undefined
    }

    if (KEY_FREE_MEDIA_SOURCES.has(source.id)) {
      if (!isMediaLookupQuery(query))
        return undefined
      let failure: unknown
      const onFailure = (error: unknown) => {
        failure = error
      }
      const baseTransport = options.createApiTransport?.(source, ctx, onFailure)
        ?? deps.transports.createBatchApi?.(source, ctx, onFailure)
        ?? deps.transports.anonymous
      const paceHttp = paceHttpByCtx.get(ctx)
      const transport: MovieTransport = paceHttp
        ? (url, init) => paceHttp(
            activeSignal => baseTransport(url, { ...init, ...(activeSignal ? { signal: activeSignal } : {}) }),
            init?.signal ?? undefined,
          )
        : baseTransport

      let data: MovieSourceResult | undefined
      try {
        if (source.id === 'Douban') {
          const client = createMovieSourceClient('Douban', {
            fallbackCooldownState: doubanFallbackCooldown,
          }, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'JustWatch') {
          const client = createMovieSourceClient('JustWatch', {}, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'Cinemeta') {
          const client = createMovieSourceClient('Cinemeta', {}, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'Bangumi') {
          const client = createMovieSourceClient('Bangumi', { userAgent: deps.userAgent }, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'IMDb') {
          const client = createMovieSourceClient('IMDb', {}, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'TVmaze') {
          const client = createMovieSourceClient('TVmaze', {}, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
        else if (source.id === 'AniList') {
          const client = createMovieSourceClient('AniList', {
            onRateLimit: (info) => {
              if (info.remaining !== undefined && info.remaining <= 1) {
                const until = info.resetAt && info.resetAt > Date.now() ? info.resetAt : Date.now() + 60_000
                rateLimiter.penalize('AniList', until)
              }
            },
          }, transport, cacheOptions)
          data = await client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        }
      }
      catch (error) {
        ctx.signal.throwIfAborted()
        if (isScraperError(error))
          throw error
        throw failure ?? error
      }
      return data ? wrapOnlineArtwork(source, data) : undefined
    }

    let failure: unknown
    const onFailure = (error: unknown) => {
      failure = error
    }
    const transport = options.createApiTransport?.(source, ctx, onFailure)
      ?? deps.transports.createBatchApi?.(source, ctx, onFailure)
      ?? (source.id === 'TMDB' ? deps.transports.bounded : deps.transports.credential)

    const snapshot = deps.config.getSnapshot()
    let lookupPromise: Promise<MovieSourceResult | undefined> | undefined

    if (source.id === 'TMDB') {
      if (typeof query === 'string' || !source.configId || !snapshot.tmdb)
        return undefined
      const configId = source.configId
      const client = createMovieSourceClient('TMDB', {
        configId,
        getToken: () => deps.config.getSnapshot().tmdb?.getToken(configId),
      }, transport, cacheOptions)
      lookupPromise = isMediaLookupQuery(query)
        ? client.lookup({ media: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
        : client.lookup({ tmdb: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (source.id === 'StashDB') {
      const config = snapshot.stashDB
      if (!config.apiKey || !isSupportedHttpsOrigin(source.origin) || !URL.canParse(config.endpoint) || new URL(config.endpoint).origin !== source.origin)
        throw new LookupError('unavailable', { reason: '请在「影片来源」检查配置并重新启用此来源' })
      if (typeof query !== 'string')
        return undefined
      const client = createMovieSourceClient('StashDB', config, transport, cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (source.id === 'ThePornDB') {
      const config = snapshot.thePornDB
      if (!config.apiKey)
        throw new LookupError('unavailable', { reason: '请在「影片来源」检查配置并重新启用此来源' })
      if (typeof query !== 'string')
        return undefined
      const client = createMovieSourceClient('ThePornDB', config, transport, cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }

    if (!lookupPromise)
      return undefined

    const data = await lookupPromise.catch(() => {
      ctx.signal.throwIfAborted()
      throw failure ?? new LookupError('unavailable', { reason: '未能解析返回的资料，请检查「影片来源」中的配置' })
    })
    return data ? wrapOnlineArtwork(source, data) : undefined
  }

  async function lookup(
    item: TItem,
    ctx: Ctx,
    row: BatchRowState<Ctx>,
  ): Promise<BatchMergeSitePayload<Ctx>> {
    const prefs = currentPreferences
    const sites: BatchMergeSite<Ctx>[] = prefs.sources.map(source => ({
      id: source.id,
      resolve: (query, context) => resolveSite(source, query, item, context),
    }))

    const remainingMs = Math.max(200, row.deadline - clock.now())
    try {
      return await resolveBatchMerge({
        filename: item.filename,
        parentDirName: item.parentDirName,
        parentDirNames: item.parentDirNames,
        enableNfo: prefs.nfo,
        enableOnline: prefs.online,
        sites,
        categoryOrders: prefs.categoryOrders,
        categoryEnabled: prefs.categoryEnabled,
        signal: ctx.signal,
        bad: ctx.bad,
        state: row.mergeState,
        isLocalFast: options.isLocalFast ? options.isLocalFast() : true,
        localNfoWindowMs,
        rateLimiter,
        circuitBreaker,
        clock,
        hardDeadlineMs: Math.min(rowTimeoutMs, remainingMs),
        hedgeDelayMs,
        withSignal: (context, activeSignal, meta) => {
          const next = { ...context, signal: activeSignal }
          if (meta?.paceHttp)
            paceHttpByCtx.set(next, meta.paceHttp)
          return next
        },
        lookupOffline: options.lookupOffline,
        loadLocal: () => options.loadLocal(item, ctx),
      }, ctx)
    }
    finally {
      row.stage = row.mergeState.stage
      row.category = row.mergeState.category
    }
  }

  function updatePreferences(next: MoviePermissionPreferences): BatchPreferencesUpdateResult {
    const previous = currentPreferences
    const prevEnabled = previous.categoryEnabled ?? new Set(previous.sources.map(source => source.id))
    const nextEnabled = next.categoryEnabled ?? new Set(next.sources.map(source => source.id))
    const prevOrders = effectiveOrdersForPreferences(previous)
    const nextOrders = effectiveOrdersForPreferences(next)

    const revokedSources = previous.sources
      .filter(source => !next.sources.some(candidate => isSameConfiguredSource(source, candidate)))
      .map(source => source.id)
    const revokedSet = new Set(revokedSources)
    const nfoTurnedOn = !previous.nfo && next.nfo
    const nfoTurnedOff = previous.nfo && !next.nfo

    const affectedCategories = SCRAPABLE_MEDIA_CATEGORIES.filter((category) => {
      if (nfoTurnedOn || nfoTurnedOff)
        return true
      const before = getEffectiveCategorySources(category, prevOrders, prevEnabled)
      const after = getEffectiveCategorySources(category, nextOrders, nextEnabled)
      return before.length !== after.length || before.some((id, index) => id !== after[index])
    })
    const affectedSet = new Set(affectedCategories)

    currentPreferences = next
    currentPolicyVersion = next.sourcePolicyVersion !== undefined && next.sourcePolicyVersion > currentPolicyVersion
      ? next.sourcePolicyVersion
      : currentPolicyVersion + 1

    const invalidatedKeys: string[] = []
    for (const [key, row] of rows) {
      if (revokedSet.size) {
        for (const sourceId of revokedSet)
          row.mergeState.online.delete(sourceId)
      }
      if (nfoTurnedOff)
        row.mergeState.local = undefined

      const winningSources = row.resolved?.result?.sources ?? []
      const nextCategorySources = row.category
        ? getEffectiveCategorySources(row.category, nextOrders, nextEnabled)
        : undefined
      const usedRevokedSource = winningSources.some((id) => {
        if (id === 'NFO')
          return nfoTurnedOff
        return revokedSet.has(id as MovieSourceId) || Boolean(nextCategorySources && !nextCategorySources.includes(id as MovieSourceId))
      })
      const matched = hasEffectiveMatch(row.resolved)

      if (matched && !usedRevokedSource && !row.failure)
        continue

      const categoryAffected = !row.category || affectedSet.has(row.category)
      if (!usedRevokedSource && !categoryAffected)
        continue

      row.resolved = undefined
      row.failure = undefined
      row.deadline = clock.now() + rowTimeoutMs
      row.policyVersion = currentPolicyVersion
      for (const [sourceId, payload] of row.mergeState.online) {
        if (!hasEffectiveMatch(payload))
          row.mergeState.online.delete(sourceId)
      }
      invalidatedKeys.push(key)
    }

    return {
      policyVersion: currentPolicyVersion,
      affectedCategories,
      revokedSources,
      invalidatedKeys,
    }
  }

  async function resolve(
    item: TItem,
    context: Ctx,
    overrides?: Pick<BatchSessionContext, 'retry' | 'bad'>,
  ): Promise<BatchSessionResult<Ctx>> {
    const signal = AbortSignal.any([lifetime.signal, context.signal])
    signal.throwIfAborted()

    const ctx = overrides ? { ...context, ...overrides } : context
    let row = rows.get(item.key)
    if (!row) {
      row = {
        stage: 'NFO',
        policyVersion: currentPolicyVersion,
        deadline: clock.now() + rowTimeoutMs,
        mergeState: { stage: 'NFO', online: new Map() },
      }
      rows.set(item.key, row)
    }

    if (row.pending && !row.pending.signal.aborted && row.pending.policyVersion === currentPolicyVersion)
      return row.pending.promise

    if (row.resolved && !ctx.bad?.size && !row.failure)
      return buildResult(row.resolved, row.stage, undefined, { category: row.category, policyVersion: row.policyVersion })

    if (ctx.retry && !row.pending && (!row.failure?.retryAt || row.failure.retryAt <= Date.now())) {
      row.deadline = clock.now() + rowTimeoutMs
      row.failure = undefined
      const retrySourceId = row.stage as MovieSourceId | undefined
      const retryEffective = currentPreferences.categoryEnabled
        ? row.category
          ? getEffectiveCategorySources(
              row.category,
              effectiveOrdersForPreferences(currentPreferences),
              currentPreferences.categoryEnabled,
            )
          : SCRAPABLE_MEDIA_CATEGORIES.some(category =>
              getEffectiveCategorySources(
                category,
                effectiveOrdersForPreferences(currentPreferences),
                currentPreferences.categoryEnabled!,
              ).includes(retrySourceId!))
        : currentPreferences.sources.some(source => source.id === retrySourceId)
      if (retrySourceId && retryEffective) {
        const sourceId = retrySourceId
        const cooldown = circuitBreaker.getCooldownUntil(sourceId)
        if (!cooldown || cooldown <= Date.now() || row.failure === undefined) {
          const lastErr = circuitBreaker.getLastError(sourceId)
          const hasRetryAt = lastErr && typeof lastErr === 'object' && 'retryAt' in lastErr && typeof lastErr.retryAt === 'number' && lastErr.retryAt > Date.now()
          if (!hasRetryAt)
            circuitBreaker.reset(sourceId)
        }
      }
    }

    if (row.failure) {
      return buildResult(
        filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad),
        row.stage,
        row.failure,
        { category: row.category, policyVersion: row.policyVersion },
      )
    }

    const attemptVersion = currentPolicyVersion
    const promise = clock.within(row.deadline, signal, active => lookup(item, { ...ctx, signal: active }, row))
      .then((payload) => {
        signal.throwIfAborted()
        if (attemptVersion === currentPolicyVersion || hasEffectiveMatch(payload)) {
          row.resolved = payload
          row.policyVersion = attemptVersion
        }
        return buildResult(payload, row.stage, undefined, { category: row.category, policyVersion: attemptVersion })
      })
      .catch((cause: unknown) => {
        signal.throwIfAborted()
        const failure = normalizeMovieLookupError(cause)
        if (attemptVersion === currentPolicyVersion) {
          row.failure = failure
          row.policyVersion = attemptVersion
        }
        return buildResult(
          filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad),
          row.stage,
          failure,
          { category: row.category, policyVersion: attemptVersion },
        )
      })
      .finally(() => {
        if (row.pending?.signal === signal)
          row.pending = undefined
      })

    row.pending = { signal, policyVersion: attemptVersion, promise }
    return promise
  }

  return {
    signal: lifetime.signal,
    clock,
    verification,
    challengeGuard,
    rateLimiter,
    circuitBreaker,
    get policyVersion() {
      return currentPolicyVersion
    },
    resolve,
    updatePreferences,
    pause: clock.pause,
    dispose,
  }
}
