import type { ArtworkHandle, HtmlDocumentParser, MovieSourceResult, MovieTransport, TmdbQuery } from '../model/types.ts'
import type { BatchMergeSite, BatchMergeSitePayload, BatchMergeState } from '../orchestrator/batchMerge.ts'
import type { OriginChallengeGuard, OriginVerificationState } from '../orchestrator/challengeGuard.ts'
import type { PauseableClock } from './clock.ts'
import type {
  ConfiguredMovieSource,
  MoviePermissionPort,
  MovieSourceConfigPort,
  MovieTransportFactory,
} from './config.ts'
import type { MovieLookupError, MovieLookupStatus } from './failure.ts'
import { createMemoryDataCache } from '@115master/shared'
import {
  DEFAULT_PORTRAIT_LIMIT,
  extractOnlineArtworkHandles,
  filterAvailablePayload,
  resolveBatchMerge,
} from '../orchestrator/batchMerge.ts'
import {
  createOriginChallengeGuard,
  createOriginVerificationState,
} from '../orchestrator/challengeGuard.ts'
import { createMovieSourceClient } from './clientFactory.ts'
import { createPauseableClock } from './clock.ts'
import { isSupportedHttpsOrigin } from './config.ts'
import { formatMovieFailureDetail, MovieLookupError as LookupError, normalizeMovieLookupError } from './failure.ts'

export const DEFAULT_BATCH_ROW_TIMEOUT_MS = 10_000
export const DEFAULT_BATCH_MEMORY_CACHE_MAX_ENTRIES = 512
export const DEFAULT_BATCH_MEMORY_CACHE_TTL_MS = 30 * 60 * 1000
export const DEFAULT_BATCH_MEMORY_NEGATIVE_TTL_MS = 5 * 60 * 1000

export interface BatchSessionItem {
  key: string
  filename: string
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
  failure?: MovieLookupError
  detail?: string
  retryAt?: number
}

export interface MovieBatchSessionOptions<
  Ctx extends BatchSessionContext,
  TItem extends BatchSessionItem = BatchSessionItem,
> {
  permission: MoviePermissionPort
  verification?: OriginVerificationState
  clock?: PauseableClock
  portraitLimit?: number
  rowTimeoutMs?: number
  cacheMaxEntries?: number
  cacheTtlMs?: number
  cacheNegativeTtlMs?: number
  loadLocal: (item: TItem, ctx: Ctx) => Promise<BatchMergeSitePayload<Ctx>>
  createOnlineArtworkHandle: (
    source: ConfiguredMovieSource,
    role: 'poster' | 'fanart' | 'actor',
    id: string,
    url: string,
    actor?: string,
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
  resolve: (
    item: TItem,
    ctx: Ctx,
    overrides?: Pick<BatchSessionContext, 'retry' | 'bad'>,
  ) => Promise<BatchSessionResult<Ctx>>
  pause: (paused: boolean) => void
  dispose: () => void
}

interface BatchRowState<Ctx> {
  stage: string
  deadline: number
  resolved?: BatchMergeSitePayload<Ctx>
  mergeState: BatchMergeState<Ctx>
  failure?: MovieLookupError
  pending?: { signal: AbortSignal, promise: Promise<BatchSessionResult<Ctx>> }
}

export interface BatchSessionDeps {
  config: MovieSourceConfigPort
  transports: MovieTransportFactory
  parseHtml?: HtmlDocumentParser
}

function buildResult<Ctx>(
  payload: BatchMergeSitePayload<Ctx>,
  stage: string,
  failure?: MovieLookupError,
): BatchSessionResult<Ctx> {
  return {
    payload,
    status: failure?.status ?? 'ready',
    confirmed: !failure,
    stage,
    failure,
    detail: failure ? `${stage} · ${formatMovieFailureDetail(stage, failure)}` : undefined,
    retryAt: failure?.retryAt,
  }
}

/**
 * 会话级批量影片刮削器（供 Space 长廊与未来影库共享）：
 * - 行去重与在途 Promise 复用
 * - 暂停感知时钟与单行超时控制
 * - 429 冷却期间禁止提前重置、JavBus 302 冷却门闸、403 熔断不换站
 * - 严格本地 NFO 优先 + 在线按序合并 + 坏图切源重试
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
  const { preferences } = permission
  const lifetime = new AbortController()
  const clock = options.clock ?? createPauseableClock()
  const verification = options.verification ?? createOriginVerificationState()
  const challengeGuard = createOriginChallengeGuard(verification)
  const portraitLimit = options.portraitLimit ?? DEFAULT_PORTRAIT_LIMIT
  const rowTimeoutMs = options.rowTimeoutMs ?? DEFAULT_BATCH_ROW_TIMEOUT_MS
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_BATCH_MEMORY_CACHE_TTL_MS
  const cacheNegativeTtlMs = options.cacheNegativeTtlMs ?? DEFAULT_BATCH_MEMORY_NEGATIVE_TTL_MS

  const memoryCache = createMemoryDataCache({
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
      createHandle: (role, id, url, actor) =>
        options.createOnlineArtworkHandle(source, role, id, url, actor),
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
    query: string | TmdbQuery,
    duration: number | undefined,
    ctx: Ctx,
  ): Promise<BatchMergeSitePayload<Ctx> | undefined> {
    if (source.id === 'JavBus' || source.id === 'JavDB') {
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
        : createMovieSourceClient('JavDB', {
            baseUrl: source.origin,
            allowRedirect: false,
            parseHtml: deps.parseHtml,
          }, transport, cacheOptions)
      const data = await client.lookup({ code: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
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
      lookupPromise = client.lookup({ tmdb: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (source.id === 'StashDB') {
      const config = snapshot.stashDB
      if (!config.apiKey || !isSupportedHttpsOrigin(source.origin) || !URL.canParse(config.endpoint) || new URL(config.endpoint).origin !== source.origin)
        throw new LookupError('unavailable', { reason: '请在「影片外部源」检查配置并重新启用此来源' })
      if (typeof query !== 'string')
        return undefined
      const client = createMovieSourceClient('StashDB', config, transport, cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (source.id === 'ThePornDB') {
      const config = snapshot.thePornDB
      if (!config.apiKey)
        throw new LookupError('unavailable', { reason: '请在「影片外部源」检查配置并重新启用此来源' })
      if (typeof query !== 'string')
        return undefined
      const client = createMovieSourceClient('ThePornDB', config, transport, cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }

    if (!lookupPromise)
      return undefined

    const data = await lookupPromise.catch(() => {
      ctx.signal.throwIfAborted()
      throw failure ?? new LookupError('unavailable', { reason: '未能解析返回的资料，请检查「影片外部源」中的配置' })
    })
    return data ? wrapOnlineArtwork(source, data) : undefined
  }

  async function lookup(
    item: TItem,
    ctx: Ctx,
    row: BatchRowState<Ctx>,
  ): Promise<BatchMergeSitePayload<Ctx>> {
    const sites: BatchMergeSite<Ctx>[] = preferences.sources.map(source => ({
      id: source.id,
      resolve: (query, context) => resolveSite(source, query, item.duration, context),
    }))

    try {
      return await resolveBatchMerge({
        filename: item.filename,
        enableNfo: preferences.nfo,
        enableOnline: preferences.online,
        sites,
        signal: ctx.signal,
        bad: ctx.bad,
        state: row.mergeState,
        loadLocal: () => options.loadLocal(item, ctx),
      }, ctx)
    }
    finally {
      row.stage = row.mergeState.stage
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
        deadline: clock.now() + rowTimeoutMs,
        mergeState: { stage: 'NFO', online: new Map() },
      }
      rows.set(item.key, row)
    }

    if (row.pending && !row.pending.signal.aborted)
      return row.pending.promise

    if (row.resolved && !ctx.bad?.size && !row.failure)
      return buildResult(row.resolved, row.stage)

    if (ctx.retry && !row.pending && (!row.failure?.retryAt || row.failure.retryAt <= Date.now())) {
      row.deadline = clock.now() + rowTimeoutMs
      row.failure = undefined
    }

    if (row.failure) {
      return buildResult(
        filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad),
        row.stage,
        row.failure,
      )
    }

    const promise = clock.within(row.deadline, signal, active => lookup(item, { ...ctx, signal: active }, row))
      .then((payload) => {
        signal.throwIfAborted()
        row.resolved = payload
        return buildResult(payload, row.stage)
      })
      .catch((cause: unknown) => {
        signal.throwIfAborted()
        row.failure = normalizeMovieLookupError(cause)
        return buildResult(
          filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad),
          row.stage,
          row.failure,
        )
      })
      .finally(() => {
        if (row.pending?.signal === signal)
          row.pending = undefined
      })

    row.pending = { signal, promise }
    return promise
  }

  return {
    signal: lifetime.signal,
    clock,
    verification,
    challengeGuard,
    resolve,
    pause: clock.pause,
    dispose,
  }
}
