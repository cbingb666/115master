import type { MediaIdentity } from '@115master/movie-code'
import type { WithMovieCacheOptions } from '../cache/middleware.ts'
import type { TitleIdentityOptions } from '../identity/resolver.ts'
import type { ScraperErrorCode } from '../model/errors.ts'
import type { NfoDocument, NfoMovie } from '../model/nfo.ts'
import type {
  HtmlDocumentParser,
  MovieSourceId,
  MovieSourceResult,
  MovieTransport,
  TmdbQuery,
  XmlDocumentParser,
} from '../model/types.ts'
import type { OriginVerificationState } from '../orchestrator/challengeGuard.ts'
import type { SourceCircuitBreaker, SourceHealthSnapshot } from '../orchestrator/circuitBreaker.ts'
import type { HedgedCandidate, HedgedCandidateCacheResult, HedgedCandidateRunMeta } from '../orchestrator/hedged.ts'
import type { ScrapePriority, SourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import type { DoubanFallbackCooldownState } from '../providers/douban/client.ts'
import type { MediaLookupQuery, ProviderLookupQuery } from '../providers/types.ts'
import type { CategorySourceEnabled, ScrapableMediaCategory } from '../registry/index.ts'
import type { MovieSourceClientConfigMap, MovieSourceClientFactory, MovieSourceClientMap } from './clientFactory.ts'
import type { MovieSourceConfigPort, MovieSourceConfigSnapshot, MovieTransportFactory } from './config.ts'
import { areMovieCodesEquivalent, identifyMedia } from '@115master/movie-code'
import { lookupMovieCacheEntry } from '../cache/middleware.ts'
import { createTitleIdentityResolver } from '../identity/resolver.ts'
import { AmbiguousMediaError, isScraperError } from '../model/errors.ts'
import { getMovieAvNumber } from '../model/nfo.ts'
import { decodeNfoDocument } from '../nfo/index.ts'
import { parseNfo } from '../nfo/parse.ts'
import { createOriginChallengeGuard, createOriginVerificationState } from '../orchestrator/challengeGuard.ts'
import { createSourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import { DEFAULT_HARD_DEADLINE_MS, DEFAULT_HEDGE_DELAY_MS, runHedgedCandidates } from '../orchestrator/hedged.ts'
import { mergeMovieSourceResults } from '../orchestrator/merge.ts'
import { lookupByCodeOrOshash } from '../orchestrator/single.ts'
import { createSourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import { createDoubanFallbackCooldownState } from '../providers/douban/client.ts'
import { isLibreDmmCompatibleFile } from '../providers/libredmm/client.ts'
import {
  DEFAULT_MOVIE_SOURCE_ORDER,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  shouldSkipSourceForTitle,
} from '../registry/index.ts'
import { checkCandidateEvidence, checkCodeMatch } from './candidateEvidence.ts'
import { createMovieSourceClient } from './clientFactory.ts'
import { createPauseableClock } from './clock.ts'

export type { ScrapePriority, SourceHealthSnapshot }

export interface ScrapeLocalNfoHelpers {
  parseNfo: (raw: string) => NfoDocument
  decodeNfoDocument: (bytes: Uint8Array, contentType?: string) => Promise<NfoDocument>
}

/**
 * 统一刮削输入：严禁透传任何宿主存储标识或平台元数据，
 * 本地 NFO 与 OSHASH 能力均通过无状态闭包按需注入。
 */
export interface ScrapeInput {
  identity: MediaIdentity
  fileName: string
  sizeBytes?: number
  parentDirNames?: readonly string[]
  durationSec?: number
  libreDmmWork?: { workId: string, productId: string }
  animeIds?: MediaLookupQuery['animeIds']
  loadLocalNfo?: (signal: AbortSignal, helpers: ScrapeLocalNfoHelpers) => Promise<NfoMovie | null>
  computeOshash?: (signal: AbortSignal) => Promise<string | null>
}

export interface ScrapePolicy {
  version: number
  nfoEnabled: boolean
  enabledSources: readonly MovieSourceId[]
  categoryOrders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>
  /** 四分类独立启用来源（缺省时回退到 enabledSources 全局列表） */
  categoryEnabled?: Readonly<CategorySourceEnabled>
  /** 是否以保守模式执行后台调度（未指定时，P2/P3 自动启用保守对冲） */
  backgroundConservative?: boolean
  /** 单条硬超时上限（毫秒），默认 5000 */
  hardDeadlineMs?: number
  /** 阶梯对冲延迟（毫秒），默认 1000 */
  hedgeDelayMs?: number
}

export interface ScrapeOneRequest {
  input: ScrapeInput
  policy: ScrapePolicy
  priority: ScrapePriority
  signal: AbortSignal
  reviewCandidates?: boolean
  deferTitleIdentity?: boolean
  /** 主动刷新时逐源取最新结果，按来源顺序合并。 */
  refresh?: boolean
  /** Bulk reconciliation may reuse LibreDMM cache with outbound requests disabled. */
  libreDmmCacheOnly?: boolean
}

export type ScrapeOutcome
  = | { status: 'matched', result: MovieSourceResult, matchedSource: MovieSourceResult['provider']['id'], elapsedMs: number }
    | { status: 'unmatched', candidates?: MovieSourceResult[], failureReason?: string, elapsedMs: number, completeTitleIdentity?: (signal: AbortSignal) => Promise<ScrapeOutcome> }
    | {
      status: 'failed'
      matchedSource?: MovieSourceResult['provider']['id']
      failureReason: string
      errorCode?: ScraperErrorCode
      retryAfterMs?: number
      allSourcesCooldown?: boolean
      elapsedMs: number
    }

export interface ScraperEngineOptions {
  lookupOffline?: (code: string, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
  config: MovieSourceConfigPort
  transports: MovieTransportFactory
  cache?: WithMovieCacheOptions
  createClient?: MovieSourceClientFactory
  parseHtml?: HtmlDocumentParser
  parseXml?: XmlDocumentParser
  userAgent?: string
  titleIdentity?: TitleIdentityOptions
  /** 按原片名搜索无结果后，允许 IMDb 多查一次片名和年份。 */
  imdbYearFallback?: boolean
  /** 额外拒绝无法用标题或年份交叉确认的弱候选。 */
  strictCandidateTitleEvidence?: boolean
  /** 可选共享限流池；默认在引擎内部创建唯一实例 */
  rateLimiter?: SourceRateLimiterPool
  /** 可选共享半开熔断器；默认在引擎内部创建唯一实例 */
  circuitBreaker?: SourceCircuitBreaker
  /** 可选来源人机验证状态；默认在引擎内部创建唯一实例 */
  verification?: OriginVerificationState
  /** 可选豆瓣回退搜索子端点独立冷却状态；默认在引擎内部创建唯一实例 */
  doubanFallbackCooldown?: DoubanFallbackCooldownState
  /** 可注入时钟（便于虚拟时钟测试） */
  now?: () => number
}

export interface ScraperEngine {
  scrapeOne: (req: ScrapeOneRequest) => Promise<ScrapeOutcome>
  getSourceHealth: () => SourceHealthSnapshot[]
  parseNfo: (raw: string) => NfoDocument
  refreshTitleIndexes?: () => Promise<void>
  dispose: () => void
}

type SharedScrapeOutcome
  = | { status: 'matched', result: MovieSourceResult, matchedSource: MovieSourceResult['provider']['id'], elapsedMs?: number }
    | { status: 'unmatched', candidates?: MovieSourceResult[], failureReason?: string, elapsedMs?: number }
    | {
      status: 'failed'
      matchedSource?: MovieSourceResult['provider']['id']
      failureReason: string
      errorCode?: ScraperErrorCode
      retryAfterMs?: number
      allSourcesCooldown?: boolean
      elapsedMs?: number
    }

interface SharedScrapeResult {
  outcome: SharedScrapeOutcome
}

interface InFlightScrapeEntry {
  controller: AbortController
  subscribers: Set<AbortSignal>
  promise: Promise<SharedScrapeResult>
}

const KEY_FREE_MEDIA_SOURCES = new Set<MovieSourceId>([
  'Douban',
  'JustWatch',
  'Cinemeta',
  'IMDb',
  'TVmaze',
  'Bangumi',
  'AniList',
])

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

function serializeTmdbQuery(query: TmdbQuery | undefined): string {
  if (!query)
    return ''
  if ('id' in query)
    return `id:${query.mediaType ?? 'movie'}:${query.id}`
  const seasonPart = query.season !== undefined ? `\0${query.season}` : ''
  return `title:${query.mediaType ?? 'movie'}:${query.title.trim().toLowerCase()}\0${(query.englishTitle ?? '').trim().toLowerCase()}\0${query.year ?? ''}${seasonPart}`
}

function buildDedupeQueryKey(
  policyVersion: number,
  category: ScrapableMediaCategory,
  candidateIds: readonly MovieSourceId[],
  identity: MediaIdentity,
): string | undefined {
  const sourcesPart = candidateIds.join(',')
  const avNumber = identity.code ?? identity.parsed.javCode
  if (category === 'jav_code') {
    if (!avNumber)
      return undefined
    return `v${policyVersion}|jav|${sourcesPart}|${avNumber.trim().toUpperCase()}`
  }

  const parsed = identity.parsed
  const title = parsed.title?.trim().toLowerCase() ?? ''
  const altTitle = parsed.altTitle?.trim().toLowerCase() ?? ''
  const explicitIds = parsed.explicitIds
    ? JSON.stringify(Object.entries(parsed.explicitIds).sort(([a], [b]) => a.localeCompare(b)))
    : ''
  const tmdbPart = serializeTmdbQuery(identity.tmdb)
  if (!title && !altTitle && !explicitIds && !tmdbPart)
    return undefined

  return `v${policyVersion}|${category}|${sourcesPart}|${title}|${altTitle}|${parsed.year ?? ''}|${parsed.season ?? ''}|${explicitIds}|${tmdbPart}`
}

function formatDeadlineFailureReason(hardDeadlineMs: number): string {
  return `超时 ${Math.max(1, Math.round(hardDeadlineMs / 1000))}s`
}

function formatScrapeFailureReason(
  sourceId: MovieSourceId | undefined,
  error: unknown,
  hardDeadlineMs: number = DEFAULT_HARD_DEADLINE_MS,
): string {
  const sourceName = sourceId ? getMovieSourceMeta(sourceId).name : ''
  if (isScraperError(error)) {
    if (error.code === 'queue_timeout')
      return '排队等待超时'
    if (error.code === 'rate_limited')
      return `${sourceName || '数据源'}限流冷却中`
    if (error.code === 'challenge')
      return `${sourceName || '数据源'}触发风控冷却`
    if (error.code === 'unauthorized')
      return `${sourceName || '数据源'}凭据无效`
    if (error.code === 'network')
      return '网络连接失败'
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    if (error.message.includes('单条刮削超时'))
      return formatDeadlineFailureReason(hardDeadlineMs)
    return '请求超时'
  }
  if (error instanceof Error && /timeout|超时/i.test(error.message))
    return '请求超时'
  return '查询未能完成'
}

function formatCooldownFailureReason(sourceId: MovieSourceId | undefined, error: unknown): string {
  if (isScraperError(error) && (error.code === 'challenge' || error.code === 'rate_limited'))
    return formatScrapeFailureReason(sourceId, error)
  const sourceName = sourceId ? getMovieSourceMeta(sourceId).name : ''
  return sourceName ? `${sourceName}冷却中，稍后重试` : '来源冷却中，稍后重试'
}

function resolveEffectiveCategory(identity: MediaIdentity): ScrapableMediaCategory | undefined {
  if (identity.code || identity.parsed.category === 'jav_code')
    return 'jav_code'
  if (isScrapableCategory(identity.parsed.category))
    return identity.parsed.category
  return undefined
}

function isPureChineseQuery(identity: MediaIdentity): boolean {
  const { title, altTitle } = identity.parsed
  const primary = title ?? altTitle ?? ''
  if (!/[\u3400-\u9FFF]/u.test(primary))
    return false
  const hasLatin = (value: string | undefined) => Boolean(value && /[A-Z]/i.test(value))
  return !hasLatin(title) && !hasLatin(altTitle)
}

function buildMediaQuery(category: ScrapableMediaCategory, identity: MediaIdentity): MediaLookupQuery | undefined {
  if (category === 'jav_code')
    return undefined
  const parsed = identity.parsed
  const title = parsed.title ?? parsed.altTitle
  if (!title && !parsed.explicitIds)
    return undefined
  const altTitle = parsed.title ? parsed.altTitle : undefined
  return {
    category,
    title: title ?? '',
    ...(altTitle ? { altTitle } : {}),
    ...(parsed.year !== undefined ? { year: parsed.year } : {}),
    ...(parsed.season !== undefined ? { season: parsed.season } : {}),
    ...(parsed.episode !== undefined ? { episode: parsed.episode } : {}),
    ...(parsed.explicitIds ? { explicitIds: parsed.explicitIds } : {}),
  }
}

function normalizeRefreshResult(result: MovieSourceResult): MovieSourceResult {
  const movie = { ...result.movie }
  for (const key of ['title', 'originalTitle', 'year', 'premiered', 'plot', 'outline', 'mpaa'] as const)
    movie[key] = movie[key]?.trim() || undefined
  for (const key of ['directors', 'actors', 'genres', 'tags', 'studios', 'sets'] as const) {
    const items = movie[key]
    if (items)
      movie[key] = items.filter(item => item.name.trim())
  }
  if (!Number.isFinite(movie.runtime) || movie.runtime! <= 0)
    delete movie.runtime
  movie.ratings = movie.ratings?.filter(rating => Number.isFinite(rating.value) && rating.value > 0)
  return { ...result, movie }
}

function resolveContextualIdentity(input: ScrapeInput): MediaIdentity {
  const parentDirs = input.parentDirNames?.filter(dir => dir.trim()) ?? []
  if (!parentDirs.length)
    return input.identity
  const base = input.identity.parsed
  const needsContext = base.category === 'unknown' || !base.title || base.year === undefined || base.season === undefined
  if (!needsContext)
    return input.identity
  const contextual = identifyMedia({
    filename: input.fileName,
    parentDirName: parentDirs[0],
    parentDirNames: parentDirs,
    duration: input.durationSec,
    nfoTmdbIds: base.explicitIds?.tmdb ? [base.explicitIds.tmdb] : [],
  })
  const contextualParsed = contextual.parsed
  if (!contextualParsed.title && !contextualParsed.explicitIds)
    return input.identity
  const parsed = base.category === 'unknown' || !base.title
    ? {
        ...contextualParsed,
        ...(base.explicitIds ? { explicitIds: base.explicitIds } : {}),
      }
    : {
        ...base,
        title: base.title,
        altTitle: base.altTitle ?? contextualParsed.altTitle,
        year: base.year ?? contextualParsed.year,
        season: contextualParsed.season ?? base.season,
        episode: base.episode ?? contextualParsed.episode,
        explicitIds: base.explicitIds ?? contextualParsed.explicitIds,
      }
  return {
    ...input.identity,
    code: input.identity.code ?? contextual.code,
    isEpisodic: input.identity.isEpisodic || contextual.isEpisodic,
    tmdb: input.identity.tmdb ?? contextual.tmdb,
    tmdbIds: input.identity.tmdbIds.length ? input.identity.tmdbIds : contextual.tmdbIds,
    parsed,
  }
}

/**
 * 统一无库刮削引擎（零存储、零 115 语义、零 DOM 全局依赖）：
 * - 单实例统一收口分源限流桶、半开熔断器、阶梯对冲与内存 in-flight 查询去重
 * - 自动执行 `MOVIE_SOURCE_REGISTRY` 中声明的源级风控与过滤元数据（后台间隔、触发熔断状态码、纯中文标题过滤）
 * - 支持纯 Node 注入 `parseHtml` / `parseXml` / `userAgent` 与按需闭包 `loadLocalNfo` / `computeOshash`
 */
export function createScraperEngine(options: ScraperEngineOptions): ScraperEngine {
  const now = options.now ?? (() => Date.now())
  const clientFactory = options.createClient ?? createMovieSourceClient
  const ownsRateLimiter = !options.rateLimiter
  const rateLimiter = options.rateLimiter ?? createSourceRateLimiterPool({ now })
  const circuitBreaker = options.circuitBreaker ?? createSourceCircuitBreaker({ now })
  const verification = options.verification ?? createOriginVerificationState()
  const doubanFallbackCooldown = options.doubanFallbackCooldown ?? createDoubanFallbackCooldownState()
  const challengeGuard = createOriginChallengeGuard(verification, 15 * 60_000)
  const inFlight = new Map<string, InFlightScrapeEntry>()
  const titleIdentity = options.titleIdentity && createTitleIdentityResolver({
    ...options.titleIdentity,
    rateLimiter,
    circuitBreaker,
    transport: options.transports.bounded,
    userAgent: options.userAgent,
    cache: options.cache?.cache,
    now,
  })
  const identityClock = createPauseableClock({ now })

  const localNfoHelpers: ScrapeLocalNfoHelpers = {
    parseNfo: raw => parseNfo(raw, options.parseXml),
    decodeNfoDocument: (bytes, contentType) => decodeNfoDocument(bytes, contentType, { parseXml: options.parseXml }),
  }

  function createPacedClient<Id extends MovieSourceId>(
    sourceId: Id,
    config: MovieSourceClientConfigMap[Id],
    runMeta?: HedgedCandidateRunMeta,
    refresh = false,
  ): MovieSourceClientMap[Id] {
    const baseTransport = sourceId === 'TMDB' || sourceId === 'LibreDMM'
      ? options.transports.bounded
      : sourceId === 'StashDB' || sourceId === 'ThePornDB'
        ? options.transports.credential
        : options.transports.anonymous
    const effectiveBudget = runMeta?.requestBudgetMs ?? rateLimiter.getFlowPolicy(sourceId).timeout.requestBudgetMs
    const paceHttp = runMeta?.paceHttp
    const transport: MovieTransport = (url, init) => {
      const timeout = init?.timeout !== undefined ? Math.min(init.timeout, effectiveBudget) : effectiveBudget
      const requestSignal = init?.signal ?? undefined
      const runRequest = (activeSignal?: AbortSignal) =>
        baseTransport(url, { ...init, ...(activeSignal ? { signal: activeSignal } : {}), ...(refresh ? { cache: 'no-cache' } : {}), timeout })
      return paceHttp ? paceHttp(runRequest, requestSignal) : runRequest(requestSignal)
    }
    return clientFactory(sourceId, config, transport, options.cache)
  }

  function createCacheReader(
    sourceId: MovieSourceId,
    query: ProviderLookupQuery | undefined,
    readOptions: { baseUrl?: string, bypassOnNegative?: boolean } = {},
  ): (() => Promise<HedgedCandidateCacheResult<MovieSourceResult>>) | undefined {
    if (!options.cache || !query)
      return undefined
    const cacheOpts = options.cache
    return async () => {
      const status = await lookupMovieCacheEntry(cacheOpts, sourceId, query, {
        baseUrl: readOptions.baseUrl,
        strict: false,
      })
      if (status.status === 'hit')
        return { hit: true, value: status.value }
      if (status.status === 'negative' && readOptions.bypassOnNegative !== false)
        return { hit: true, value: undefined }
      return { hit: false }
    }
  }

  function createCandidate(
    sourceId: MovieSourceId,
    snapshot: MovieSourceConfigSnapshot,
    input: ScrapeInput,
    mediaQuery: MediaLookupQuery | undefined,
    loadOshash: (signal: AbortSignal) => Promise<string | null>,
    refresh = false,
    libreDmmCacheOnly?: boolean,
    reviewCandidates?: boolean,
  ): HedgedCandidate<MovieSourceResult> | undefined {
    const avNumber = input.identity.code ?? input.identity.parsed.javCode
    const flowPolicy = rateLimiter.getFlowPolicy(sourceId)
    const retry = refresh || undefined
    const instantiateClient = <Id extends MovieSourceId>(id: Id, config: MovieSourceClientConfigMap[Id], meta?: HedgedCandidateRunMeta) =>
      createPacedClient(id, config, meta, refresh)

    if (sourceId === 'JavDB') {
      if (!avNumber)
        return undefined
      const baseUrl = snapshot.javOrigins.JavDB
      const allowRedirect = flowPolicy.errorSignals.allowRedirect ?? false
      return {
        id: sourceId,
        readCache: createCacheReader(sourceId, { code: avNumber }, { baseUrl }),
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient('JavDB', { baseUrl, allowRedirect, parseHtml: options.parseHtml }, meta)
          return client.lookup({ code: avNumber }, { signal, strict: false, retry })
        },
      }
    }

    if (sourceId === 'JavBus') {
      if (!avNumber)
        return undefined
      const baseUrl = snapshot.javOrigins.JavBus
      const allowRedirect = flowPolicy.errorSignals.allowRedirect ?? false
      return {
        id: sourceId,
        readCache: createCacheReader(sourceId, { code: avNumber }, { baseUrl }),
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient('JavBus', {
            baseUrl,
            allowRedirect,
            challengeGuard,
            parseHtml: options.parseHtml,
          }, meta)
          return client.lookup({ code: avNumber }, { signal, strict: false, retry })
        },
      }
    }

    if (sourceId === 'LibreDMM') {
      if (!avNumber || !isLibreDmmCompatibleFile(input.fileName))
        return undefined
      return {
        id: sourceId,
        run: async (signal, meta) => {
          const client = instantiateClient('LibreDMM', {}, meta)
          const result = libreDmmCacheOnly
            ? await client.getCached?.(avNumber)
            : await client.lookup({ code: avNumber }, { signal, strict: true, retry })
          const stored = input.libreDmmWork
          const found = result?.extra?.libreDmm
          if (stored && (!found || found.workId !== stored.workId || found.productId !== stored.productId))
            return
          return result
        },
      }
    }

    if (sourceId === 'AVBase') {
      if (!avNumber)
        return undefined
      return {
        id: sourceId,
        readCache: createCacheReader(sourceId, { code: avNumber }),
        run: (signal, meta) => instantiateClient('AVBase', { parseHtml: options.parseHtml }, meta)
          .lookup({ code: avNumber }, { signal, strict: true, retry }),
      }
    }

    if (KEY_FREE_MEDIA_SOURCES.has(sourceId)) {
      if (!mediaQuery)
        return undefined
      const lookupQuery: ProviderLookupQuery = {
        media: mediaQuery,
        ...(sourceId === 'IMDb' && options.imdbYearFallback ? { imdbYearFallback: true } : {}),
      }
      const review = sourceId === 'JustWatch' && reviewCandidates
      const readCache = review ? undefined : createCacheReader(sourceId, lookupQuery)
      if (sourceId === 'Douban') {
        return {
          id: sourceId,
          readCache,
          run: (signal, meta?: HedgedCandidateRunMeta) => {
            const client = instantiateClient('Douban', {
              fallbackCooldownState: doubanFallbackCooldown,
              now,
            }, meta)
            return client.lookup({ media: mediaQuery }, { signal, strict: false, retry })
          },
        }
      }
      if (sourceId === 'Bangumi') {
        return {
          id: sourceId,
          readCache,
          run: (signal, meta?: HedgedCandidateRunMeta) => {
            const client = instantiateClient('Bangumi', { userAgent: options.userAgent }, meta)
            return client.lookup({ media: mediaQuery }, { signal, strict: false, retry })
          },
        }
      }
      if (sourceId === 'AniList') {
        return {
          id: sourceId,
          readCache,
          run: (signal, meta?: HedgedCandidateRunMeta) => {
            const client = instantiateClient('AniList', {
              onRateLimit: (info) => {
                if (info.remaining !== undefined && info.remaining <= 1) {
                  const until = info.resetAt && info.resetAt > now() ? info.resetAt : now() + 60_000
                  rateLimiter.penalize('AniList', until)
                }
              },
            }, meta)
            return client.lookup({ media: mediaQuery }, { signal, strict: false, retry })
          },
        }
      }
      return {
        id: sourceId,
        readCache,
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient(sourceId, {} as never, meta)
          return client.lookup(lookupQuery, { signal, strict: false, retry: review || retry })
        },
      }
    }

    if (sourceId === 'TMDB') {
      const configId = options.config.getAuthorizedConfigId?.('TMDB') ?? snapshot.tmdb?.configId
      if (!configId)
        return undefined
      const tmdbQuery = input.identity.tmdb
      if (!tmdbQuery && !mediaQuery)
        return undefined
      const cacheQuery: ProviderLookupQuery = tmdbQuery ? { tmdb: tmdbQuery } : { media: mediaQuery! }
      return {
        id: sourceId,
        readCache: createCacheReader(sourceId, cacheQuery),
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient('TMDB', {
            configId,
            getToken: () => options.config.getSnapshot().tmdb?.getToken(configId),
          }, meta)
          return tmdbQuery
            ? client.lookup({ tmdb: tmdbQuery }, { signal, strict: false, retry })
            : client.lookup({ media: mediaQuery! }, { signal, strict: false, retry })
        },
      }
    }

    if (sourceId === 'StashDB') {
      if (!snapshot.stashDB.apiKey || (!avNumber && !input.computeOshash))
        return undefined
      const stashConfig = snapshot.stashDB
      const baseUrl = URL.canParse(stashConfig.endpoint) ? new URL(stashConfig.endpoint).origin : stashConfig.endpoint
      return {
        id: sourceId,
        readCache: avNumber
          ? createCacheReader(sourceId, { code: avNumber, duration: input.durationSec }, {
              baseUrl,
              bypassOnNegative: !input.computeOshash,
            })
          : undefined,
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient('StashDB', stashConfig, meta)
          const findByCode = (code: string, active: AbortSignal, duration?: number) =>
            client.lookup({ code, duration }, { signal: active, retry })
          if (!input.computeOshash)
            return findByCode(avNumber!, signal, input.durationSec)
          return lookupByCodeOrOshash({
            avNumber,
            duration: input.durationSec,
            signal,
            findByCode: async (code, active, length) => checkCodeMatch(code, await findByCode(code, active, length)),
            findByOshash: (hash, active) => hash ? client.lookup({ oshash: hash }, { signal: active, retry }) : Promise.resolve(undefined),
            loadOshash: async () => (await loadOshash(signal)) ?? '',
          })
        },
      }
    }

    if (sourceId === 'ThePornDB') {
      if (!snapshot.thePornDB.apiKey || (!avNumber && !input.computeOshash))
        return undefined
      const tpConfig = snapshot.thePornDB
      return {
        id: sourceId,
        readCache: avNumber
          ? createCacheReader(sourceId, { code: avNumber, duration: input.durationSec }, {
              bypassOnNegative: !input.computeOshash,
            })
          : undefined,
        run: (signal, meta?: HedgedCandidateRunMeta) => {
          const client = instantiateClient('ThePornDB', tpConfig, meta)
          const findByCode = (code: string, active: AbortSignal, duration?: number) =>
            client.lookup({ code, duration }, { signal: active, retry })
          if (!input.computeOshash)
            return findByCode(avNumber!, signal, input.durationSec)
          return lookupByCodeOrOshash({
            avNumber,
            duration: input.durationSec,
            signal,
            findByCode: async (code, active, length) => checkCodeMatch(code, await findByCode(code, active, length)),
            findByOshash: (hash, active) => hash ? client.lookup({ oshash: hash }, { signal: active, retry }) : Promise.resolve(undefined),
            loadOshash: async () => (await loadOshash(signal)) ?? '',
          })
        },
      }
    }

    return undefined
  }

  function awaitWithCallerSignal(
    entry: InFlightScrapeEntry,
    callerSignal: AbortSignal,
    startedAt: number,
  ): Promise<ScrapeOutcome> {
    if (callerSignal.aborted)
      return Promise.reject(callerSignal.reason)

    entry.subscribers.add(callerSignal)

    return new Promise<ScrapeOutcome>((resolve, reject) => {
      function onCallerAbort() {
        callerSignal.removeEventListener('abort', onCallerAbort)
        entry.subscribers.delete(callerSignal)
        if (entry.subscribers.size === 0)
          entry.controller.abort(callerSignal.reason)
        reject(callerSignal.reason)
      }

      const cleanup = () => {
        callerSignal.removeEventListener('abort', onCallerAbort)
        entry.subscribers.delete(callerSignal)
      }

      callerSignal.addEventListener('abort', onCallerAbort, { once: true })
      entry.promise.then(
        (shared) => {
          cleanup()
          if (callerSignal.aborted) {
            reject(callerSignal.reason)
            return
          }
          resolve({
            ...shared.outcome,
            elapsedMs: Math.max(shared.outcome.elapsedMs ?? 0, Math.max(0, now() - startedAt)),
          })
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  function share(
    key: string,
    signal: AbortSignal,
    startedAt: number,
    execute: (signal: AbortSignal) => Promise<SharedScrapeResult>,
  ): Promise<ScrapeOutcome> {
    signal.throwIfAborted()
    const existing = inFlight.get(key)
    if (existing && !existing.controller.signal.aborted)
      return awaitWithCallerSignal(existing, signal, startedAt)
    const controller = new AbortController()
    const entry: InFlightScrapeEntry = {
      controller,
      subscribers: new Set<AbortSignal>(),
      promise: execute(controller.signal).finally(() => {
        if (inFlight.get(key) === entry)
          inFlight.delete(key)
      }),
    }
    inFlight.set(key, entry)
    return awaitWithCallerSignal(entry, signal, startedAt)
  }

  async function scrapeOne(req: ScrapeOneRequest): Promise<ScrapeOutcome> {
    const { input, policy, priority, signal, deferTitleIdentity, refresh = false } = req
    signal.throwIfAborted()
    const startedAt = now()
    const hardDeadlineMs = policy.hardDeadlineMs ?? DEFAULT_HARD_DEADLINE_MS
    let local: MovieSourceResult | undefined
    let localFailure: string | undefined

    const { libreDmmCacheOnly } = req
    if (policy.nfoEnabled && input.loadLocalNfo) {
      const load = (active: AbortSignal) => input.loadLocalNfo!(active, localNfoHelpers)
      const localMovie = refresh
        ? await identityClock.within(startedAt + hardDeadlineMs, signal, load).catch(() => {
            localFailure = '本地 NFO 读取失败或超时'
            return null
          })
        : await load(signal)
      signal.throwIfAborted()
      if (localMovie?.title?.trim()) {
        local = { movie: localMovie, provider: { id: 'NFO', name: 'NFO' }, sources: ['NFO'] }
        if (refresh)
          local = normalizeRefreshResult(local)
      }
      if (local && !refresh) {
        const code = getMovieAvNumber(local.movie)
        const enabled = getEffectiveCategorySources('jav_code', policy.categoryOrders, policy.categoryEnabled ?? new Set(policy.enabledSources))
        const inputCode = input.identity.code ?? input.identity.parsed.javCode
        const candidate = code && enabled.includes('LibreDMM') && areMovieCodesEquivalent(code, inputCode)
          ? createCandidate('LibreDMM', options.config.getSnapshot(), { ...input, identity: { ...input.identity, code } }, undefined, async () => null, false, libreDmmCacheOnly)
          : undefined
        const supplemental = candidate
          ? await runHedgedCandidates({ candidates: [candidate], signal, priority, rateLimiter, circuitBreaker, now, hardDeadlineMs: policy.hardDeadlineMs })
          : undefined
        return {
          status: 'matched',
          result: mergeMovieSourceResults(local, supplemental?.value) ?? local,
          matchedSource: 'NFO',
          elapsedMs: Math.max(0, now() - startedAt),
        }
      }
    }
    const unavailable = (reason: string): ScrapeOutcome => local
      ? { status: 'matched', result: local, matchedSource: 'NFO', elapsedMs: Math.max(0, now() - startedAt) }
      : { status: 'unmatched', failureReason: localFailure ?? reason, elapsedMs: Math.max(0, now() - startedAt) }

    const enabledSet = new Set<MovieSourceId>(policy.enabledSources)
    const effectiveEnabled = policy.categoryEnabled ?? enabledSet
    const effectiveInput: ScrapeInput = { ...input, identity: resolveContextualIdentity(input) }
    const category = resolveEffectiveCategory(effectiveInput.identity)
    const tmdbEnabled = policy.categoryEnabled
      ? (policy.categoryEnabled.movie.includes('TMDB')
        || policy.categoryEnabled.tv_episode.includes('TMDB')
        || policy.categoryEnabled.anime.includes('TMDB'))
      : enabledSet.has('TMDB')
    const explicitTmdbOnly = !category && Boolean(effectiveInput.identity.tmdb && tmdbEnabled)
    if (!category && !explicitTmdbOnly)
      return unavailable('未识别出影片名称或番号')

    const orderedIds: MovieSourceId[] = explicitTmdbOnly
      ? ['TMDB']
      : getEffectiveCategorySources(category!, policy.categoryOrders, effectiveEnabled)
    const offlineCode = effectiveInput.identity.code ?? effectiveInput.identity.parsed.javCode
    if (category === 'jav_code' && offlineCode && options.lookupOffline && (!refresh || !orderedIds.length) && !local) {
      const offline = await identityClock.within(startedAt + hardDeadlineMs, signal, active => options.lookupOffline!(offlineCode, active)).catch(() => undefined)
      signal.throwIfAborted()
      if (offline?.movie.title)
        return { status: 'matched', result: offline, matchedSource: offline.provider.id, elapsedMs: Math.max(0, now() - startedAt) }
    }
    if (!orderedIds.length)
      return unavailable('未启用可用在线来源')

    const snapshot = options.config.getSnapshot()
    const mediaQuery = category ? buildMediaQuery(category, effectiveInput.identity) : undefined
    const alternatives: MovieSourceResult[] = []
    if (mediaQuery)
      mediaQuery.reportAmbiguity = true
    if (mediaQuery?.category === 'anime') {
      if (titleIdentity && orderedIds.some(id => id === 'Bangumi' || id === 'AniList')) {
        mediaQuery.animeIds = titleIdentity.resolveAnime(mediaQuery)
        void titleIdentity.refreshIndexes()
      }
      if (input.animeIds)
        mediaQuery.animeIds = { ...mediaQuery.animeIds, ...input.animeIds }
    }

    let cachedOshashPromise: Promise<string | null> | undefined
    const loadOshash = (activeSignal: AbortSignal): Promise<string | null> => {
      if (!input.computeOshash)
        return Promise.resolve(null)
      cachedOshashPromise ??= input.computeOshash(activeSignal).catch((error) => {
        cachedOshashPromise = undefined
        throw error
      })
      return cachedOshashPromise
    }

    const candidates: HedgedCandidate<MovieSourceResult>[] = []
    for (const id of orderedIds) {
      const hasAnimeId = id === 'Bangumi' ? mediaQuery?.animeIds?.bangumi : id === 'AniList' && mediaQuery?.animeIds?.anilist
      if (!hasAnimeId && shouldSkipSourceForTitle(id, effectiveInput.identity.parsed.title, effectiveInput.identity.parsed.altTitle))
        continue
      const candidate = createCandidate(id, snapshot, effectiveInput, mediaQuery, loadOshash, refresh, libreDmmCacheOnly, req.reviewCandidates)
      if (candidate) {
        const reviewed: HedgedCandidate<MovieSourceResult> = id === 'JustWatch'
          ? {
              ...candidate,
              run: async (signal, meta) => {
                try {
                  return await candidate.run(signal, meta)
                }
                catch (error) {
                  if (!(error instanceof AmbiguousMediaError))
                    throw error
                  alternatives.push(...error.candidates)
                  return undefined
                }
              },
            }
          : candidate
        const checksCodeBeforeHash = Boolean(input.computeOshash && (id === 'StashDB' || id === 'ThePornDB'))
        candidates.push(checkCandidateEvidence(reviewed, effectiveInput.identity, mediaQuery, {
          checksCodeBeforeHash,
          strictTitleEvidence: options.strictCandidateTitleEvidence,
        }))
      }
    }

    if (!candidates.length)
      return unavailable('没有可查询的已配置来源')

    if (refresh) {
      const outcomes = await Promise.all(candidates.map(candidate => runHedgedCandidates({
        candidates: [{
          id: candidate.id,
          run: async (active, meta) => {
            try {
              const value = await candidate.run(active, meta)
              return value?.movie.title?.trim() ? normalizeRefreshResult(value) : undefined
            }
            catch (error) {
              if (!isScraperError(error, 'not_found'))
                throw error
              return undefined
            }
          },
        }],
        signal,
        hardDeadlineMs,
        priority,
        rateLimiter,
        circuitBreaker,
        now,
      })))
      signal.throwIfAborted()
      const result = outcomes.reduce((merged, run) => mergeMovieSourceResults(merged, run.value), local)
      const elapsedMs = Math.max(0, now() - startedAt)
      if (result)
        return { status: 'matched', result, matchedSource: local ? 'NFO' : outcomes.find(run => run.value)!.sourceId!, elapsedMs }
      const failure = outcomes.find(run => run.firstError || run.allSkippedCooldown || run.timedOut)
      if (failure) {
        const failureReason = failure.firstError
          ? formatScrapeFailureReason(failure.firstError.sourceId, failure.firstError.error, hardDeadlineMs)
          : failure.allSkippedCooldown
            ? formatCooldownFailureReason(failure.cooldown?.sourceId, failure.cooldown?.error)
            : formatDeadlineFailureReason(hardDeadlineMs)
        return { status: 'failed', failureReason, elapsedMs }
      }
      return unavailable('来源未返回有效匹配')
    }

    const candidateIds = candidates.map(candidate => candidate.id)
    const canDedupe = !req.reviewCandidates && !input.computeOshash
    const rawDedupeKey = canDedupe && category
      ? buildDedupeQueryKey(policy.version, category, candidateIds, effectiveInput.identity)
      : undefined
    const dedupeKey = rawDedupeKey && JSON.stringify([rawDedupeKey, hardDeadlineMs, mediaQuery?.animeIds, req.libreDmmCacheOnly, input.libreDmmWork])

    const isBackgroundConservative = policy.backgroundConservative ?? (priority >= 2)
    const hedgeDelayMs = policy.hedgeDelayMs ?? (isBackgroundConservative ? hardDeadlineMs : DEFAULT_HEDGE_DELAY_MS)

    const executeOnline = async (runSignal: AbortSignal): Promise<SharedScrapeResult> => {
      const onlineStartedAt = now()
      const finish = <T extends SharedScrapeOutcome>(outcome: T): T => ({
        ...outcome,
        elapsedMs: Math.max(0, now() - onlineStartedAt),
      })
      const run = await runHedgedCandidates<MovieSourceResult>({
        candidates,
        signal: runSignal,
        hardDeadlineMs,
        hedgeDelayMs,
        readyDispatch: isPureChineseQuery(effectiveInput.identity)
          ? { ensureAttempt: sourceId => sourceId === 'Douban' || sourceId === 'Bangumi' }
          : {},
        priority,
        rateLimiter,
        circuitBreaker,
        now,
        isAccepted: value => Boolean(value?.movie?.title),
      })

      if (alternatives.length) {
        return {
          outcome: finish({ status: 'unmatched', candidates: alternatives, failureReason: '有多个同名版本，请选择年份。' }),
        }
      }

      const winner = run.value && run.sourceId
        ? { value: run.value, sourceId: run.sourceId }
        : run.fallback
      if (winner) {
        const supplemental = candidates.find(candidate => candidate.id === 'LibreDMM')
        const code = effectiveInput.identity.code ?? effectiveInput.identity.parsed.javCode
        const remainingMs = hardDeadlineMs - (now() - onlineStartedAt)
        const supplement = supplemental && areMovieCodesEquivalent(getMovieAvNumber(winner.value.movie), code)
          && winner.sourceId !== 'LibreDMM' && remainingMs > 0
          ? await runHedgedCandidates({
              candidates: [supplemental],
              signal: runSignal,
              hardDeadlineMs: remainingMs,
              hedgeDelayMs,
              priority,
              rateLimiter,
              circuitBreaker,
              now,
            })
          : undefined
        const result = supplement?.value ? mergeMovieSourceResults(winner.value, supplement.value) ?? winner.value : winner.value
        return {
          outcome: finish({
            status: 'matched',
            result,
            matchedSource: winner.sourceId,
          }),
        }
      }

      let earliestCooldownUntil: number | undefined
      let cooldownCount = 0
      for (const id of candidateIds) {
        const until = circuitBreaker.getCooldownUntil(id)
        if (until !== undefined) {
          cooldownCount++
          if (earliestCooldownUntil === undefined || until < earliestCooldownUntil)
            earliestCooldownUntil = until
        }
      }
      const allNowCooldown = candidateIds.length > 0 && cooldownCount === candidateIds.length

      if (run.allSkippedCooldown || allNowCooldown) {
        const retryAfterMs = earliestCooldownUntil !== undefined
          ? Math.max(0, earliestCooldownUntil - now())
          : undefined
        const cooldownSourceId = run.firstError?.sourceId ?? run.cooldown?.sourceId ?? candidateIds[0]
        const cooldownError = run.firstError?.error ?? run.cooldown?.error
        return {
          outcome: finish({
            status: 'failed',
            matchedSource: cooldownSourceId,
            failureReason: formatCooldownFailureReason(cooldownSourceId, cooldownError),
            allSourcesCooldown: true,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          }),
        }
      }

      if (run.queueTimedOut && (!run.firstError || isScraperError(run.firstError.error, 'queue_timeout'))) {
        return {
          outcome: finish({
            status: 'failed',
            matchedSource: run.firstError?.sourceId,
            failureReason: '排队等待超时',
            errorCode: 'queue_timeout',
          }),
        }
      }

      if (run.timedOut) {
        return {
          outcome: finish({
            status: 'failed',
            matchedSource: run.firstError?.sourceId,
            failureReason: formatDeadlineFailureReason(hardDeadlineMs),
          }),
        }
      }

      if (run.firstError) {
        const errorCode = isScraperError(run.firstError.error) ? run.firstError.error.code : undefined
        const until = circuitBreaker.getCooldownUntil(run.firstError.sourceId)
        return {
          outcome: finish({
            status: 'failed',
            matchedSource: run.firstError.sourceId,
            failureReason: formatScrapeFailureReason(run.firstError.sourceId, run.firstError.error, hardDeadlineMs),
            ...(errorCode ? { errorCode } : {}),
            ...(until !== undefined ? { retryAfterMs: Math.max(0, until - now()) } : {}),
          }),
        }
      }

      if (run.cooldown) {
        const until = circuitBreaker.getCooldownUntil(run.cooldown.sourceId)
        return {
          outcome: finish({
            status: 'failed',
            matchedSource: run.cooldown.sourceId,
            ...(until !== undefined ? { retryAfterMs: Math.max(0, until - now()) } : {}),
            failureReason: formatCooldownFailureReason(run.cooldown.sourceId, run.cooldown.error),
          }),
        }
      }

      return {
        outcome: finish({
          status: 'unmatched',
          failureReason: '无命中来源',
        }),
      }
    }

    function withElapsed(shared: SharedScrapeResult): ScrapeOutcome {
      return {
        ...shared.outcome,
        elapsedMs: Math.max(shared.outcome.elapsedMs ?? 0, Math.max(0, now() - startedAt)),
      }
    }

    if (!dedupeKey) {
      const shared = await executeOnline(signal)
      return withElapsed(shared)
    }

    const primary = await share(dedupeKey, signal, startedAt, executeOnline)
    if (primary.status === 'matched' && mediaQuery?.episode !== undefined
      && primary.result.movie.episode !== undefined && primary.result.movie.episode !== mediaQuery.episode) {
      return withElapsed(await executeOnline(signal))
    }
    if (primary.status !== 'unmatched' || (!deferTitleIdentity && priority < 2) || !options.titleIdentity?.wikidata || !titleIdentity
      || !mediaQuery || mediaQuery.category === 'anime' || mediaQuery.year === undefined || mediaQuery.explicitIds) {
      return primary
    }
    const followupIds = candidateIds.filter(id => id === 'Cinemeta' || id === 'IMDb' || (id === 'TMDB' && category === 'movie'))
    const remaining = hardDeadlineMs - (now() - startedAt)
    if (!followupIds.length || remaining <= 0)
      return primary

    const resolver = titleIdentity
    const deadline = startedAt + hardDeadlineMs
    const completeTitleIdentity = async (callerSignal: AbortSignal): Promise<ScrapeOutcome> => {
      const remaining = deadline - now()
      if (remaining <= 0)
        return primary
      try {
        return await identityClock.within(deadline, callerSignal, async (active) => {
          const evidence = await resolver.resolveWikidata(mediaQuery, active)
          const id = followupIds.find(id => id === 'TMDB' ? evidence?.ids.tmdb : evidence?.ids.imdb)
          if (!id || !evidence)
            return primary
          const altTitle = evidence.aliases.find(alias => /[a-z]/i.test(alias))
          const query = { ...mediaQuery, altTitle, explicitIds: evidence.ids }
          const key = JSON.stringify(['identity', policy.version, mediaQuery.category, mediaQuery.season, id, evidence.entity])
          return share(key, active, startedAt, async (sharedSignal) => {
            const candidate = createCandidate(id, snapshot, {
              ...effectiveInput,
              identity: { ...effectiveInput.identity, tmdb: undefined },
            }, query, loadOshash)
            if (!candidate)
              return { outcome: primary }
            const { value } = await runHedgedCandidates({
              candidates: [checkCandidateEvidence(candidate, effectiveInput.identity, query, {
                strictTitleEvidence: options.strictCandidateTitleEvidence,
              })],
              signal: sharedSignal,
              hardDeadlineMs,
              hedgeDelayMs: hardDeadlineMs,
              priority: 3,
              rateLimiter,
              circuitBreaker,
              now,
              isAccepted: value => Boolean(value?.movie?.title),
            })
            const idType = id === 'TMDB' ? 'tmdb' : 'imdb'
            if (!value?.movie.title || !value.movie.uniqueIds?.some(item => item.type === idType && item.value === evidence.ids[idType]))
              return { outcome: primary }
            const uniqueIds = [...value.movie.uniqueIds]
            for (const [type, value] of Object.entries({ ...evidence.ids, wikidata: evidence.entity })) {
              if (!uniqueIds.some(item => item.type === type))
                uniqueIds.push({ type, value })
            }
            return { outcome: { status: 'matched', result: { ...value, movie: { ...value.movie, uniqueIds } }, matchedSource: id } }
          })
        })
      }
      catch {
        callerSignal.throwIfAborted()
        return { ...primary, elapsedMs: Math.max(primary.elapsedMs, now() - startedAt) }
      }
    }
    return deferTitleIdentity ? { ...primary, completeTitleIdentity } : completeTitleIdentity(signal)
  }

  function getSourceHealth(): SourceHealthSnapshot[] {
    return circuitBreaker.getAllHealth(DEFAULT_MOVIE_SOURCE_ORDER)
  }

  function dispose() {
    titleIdentity?.dispose()
    for (const entry of inFlight.values())
      entry.controller.abort(new DOMException('ScraperEngine disposed', 'AbortError'))
    inFlight.clear()
    if (ownsRateLimiter)
      rateLimiter.dispose()
  }

  return {
    scrapeOne,
    getSourceHealth,
    parseNfo: localNfoHelpers.parseNfo,
    refreshTitleIndexes: () => titleIdentity?.refreshIndexes() ?? Promise.resolve(),
    dispose,
  }
}
