import type { ArtworkHandle, MovieSourceArtwork, MovieSourceId, MovieSourceResult, TmdbQuery } from '../model/types.ts'
import type { MediaLookupQuery } from '../providers/types.ts'
import type { CategorySourceOrders, ScrapableMediaCategory } from '../registry/index.ts'
import type { SourceCircuitBreaker } from './circuitBreaker.ts'
import type { HedgedCandidateRunMeta } from './hedged.ts'
import type { ScrapePriority, SourceRateLimiterPool } from './sourcePool.ts'
import { identifyMedia } from '@115master/movie-code'
import { identifyStrictMovieCode } from '../identify/index.ts'
import { isScraperError } from '../model/errors.ts'
import { DEFAULT_PORTRAIT_LIMIT, getMovieTmdbIds } from '../model/nfo.ts'
import { filterAllowedAssetUrl, filterTrustedImageOriginUrl, normalizeArtworkId } from '../providers/shared.ts'
import {
  getMovieSourceMeta,
  isSourceSupportedForCategory,
  normalizeCategorySourceOrder,
  shouldSkipSourceForTitle,
} from '../registry/index.ts'
import { DEFAULT_HARD_DEADLINE_MS, DEFAULT_HEDGE_DELAY_MS, runHedgedCandidates } from './hedged.ts'
import { mergeNfoMovie } from './merge.ts'

export { DEFAULT_PORTRAIT_LIMIT }
export const DEFAULT_LOCAL_NFO_WINDOW_MS = 600

export type BatchMergeQuery = string | TmdbQuery | MediaLookupQuery

export interface OnlineArtworkExtractorOptions<Ctx> {
  source: MovieSourceId
  origin: string
  allowedImageOrigins: readonly string[]
  portraitLimit?: number
  createHandle: (
    role: 'poster' | 'fanart' | 'actor',
    id: string,
    url: string,
    actor?: string,
    referer?: string,
  ) => ArtworkHandle<Ctx>
}

/** 从统一 MovieSourceResult 提取受图床白名单约束的按需懒加载配图句柄（供长廊与影库批量消费）。 */
export function extractOnlineArtworkHandles<Ctx>(
  result: MovieSourceResult,
  options: OnlineArtworkExtractorOptions<Ctx>,
): MovieSourceArtwork<Ctx> {
  const { source, origin, allowedImageOrigins, portraitLimit = DEFAULT_PORTRAIT_LIMIT, createHandle } = options
  const isJavSite = source === 'JavBus' || source === 'JavDB'
  const defaultReferer = getMovieSourceMeta(source).imageReferer
  const filterUrl = (raw: string | undefined, portrait = false) => isJavSite
    ? filterAllowedAssetUrl(raw, origin, allowedImageOrigins, portrait)
    : filterTrustedImageOriginUrl(raw, allowedImageOrigins)

  const posterImage = isJavSite
    ? result.movie.art?.landscape
    : result.movie.art?.poster
  const posterUrl = filterUrl(posterImage?.url, false)
  const posterReferer = posterImage?.referer ?? defaultReferer
  const poster = posterUrl ? createHandle('poster', posterUrl, posterUrl, undefined, posterReferer) : undefined

  const stillsMap = new Map<string, { url: string, referer?: string }>()
  const posterNormId = posterUrl ? (isJavSite ? normalizeArtworkId(posterUrl) : posterUrl) : undefined
  for (const item of result.movie.art?.fanart ?? []) {
    const url = filterUrl(item.url, false) ?? (isJavSite ? filterUrl(item.preview, false) : undefined)
    if (!url)
      continue
    const dedupId = isJavSite ? normalizeArtworkId(url) : url
    if (!stillsMap.has(dedupId) && (!posterNormId || posterNormId !== dedupId))
      stillsMap.set(dedupId, { url, referer: item.referer ?? defaultReferer })
  }

  const portraits: ArtworkHandle<Ctx>[] = []
  const actors = result.movie.actors ?? []
  for (let index = 0; index < actors.length && index < portraitLimit; index++) {
    const actor = actors[index]!
    const thumbUrl = filterUrl(actor.thumb, true)
    if (thumbUrl)
      portraits.push(createHandle('actor', thumbUrl, thumbUrl, actor.name, defaultReferer))
  }

  return {
    poster,
    stills: [...stillsMap.entries()].map(([id, { url, referer }]) => createHandle('fanart', id, url, undefined, referer)),
    portraits,
  }
}

export interface BatchMergeSite<Ctx> {
  id: MovieSourceId
  resolve: (query: BatchMergeQuery, ctx: Ctx) => Promise<BatchMergeSitePayload<Ctx> | undefined>
}

export interface BatchMergeSitePayload<Ctx> {
  result?: MovieSourceResult<Ctx>
  poster?: ArtworkHandle<Ctx>
  stills: ArtworkHandle<Ctx>[]
  portraits: ArtworkHandle<Ctx>[]
}

export interface BatchMergeState<Ctx> {
  stage: string
  /** 最近一次识别出的媒体分类（供动态调序精准筛选受影响分类） */
  category?: ScrapableMediaCategory
  local?: BatchMergeSitePayload<Ctx>
  online: Map<MovieSourceId, BatchMergeSitePayload<Ctx>>
}

export interface BatchMergeOptions<Ctx> {
  filename: string
  parentDirName?: string
  parentDirNames?: readonly string[]
  enableNfo: boolean
  enableOnline: boolean
  sites: readonly BatchMergeSite<Ctx>[]
  /** 四分类独立顺位表（传入时调度严格按识别分类的独立顺序执行） */
  categoryOrders?: Readonly<CategorySourceOrders>
  signal: AbortSignal
  bad?: ReadonlySet<string>
  state: BatchMergeState<Ctx>
  loadLocal: () => Promise<BatchMergeSitePayload<Ctx>>
  /** 目录快照是否已完整（为 true 时本地 NFO 0ms 同步匹配；为 false 时启用本地/在线并行 600ms 窗口） */
  isLocalFast?: boolean
  /** 非快速目录场景下本地 NFO 优先等待窗口（毫秒，默认 600；传 0 表示强制同步等待本地） */
  localNfoWindowMs?: number
  /** 分源独立限流桶 */
  rateLimiter?: SourceRateLimiterPool
  /** 源级半开熔断器 */
  circuitBreaker?: SourceCircuitBreaker
  /** 单条在线刮削硬超时上限（毫秒，默认 5000） */
  hardDeadlineMs?: number
  /** 阶梯对冲延迟（毫秒，默认 1000；传 0 关闭对冲） */
  hedgeDelayMs?: number
  /** 任务优先级（默认 P0=0） */
  priority?: ScrapePriority
  /** 暂停感知时钟（用于暂停时冻结单条硬超时与单源超时计时） */
  clock?: { now: () => number, within: <T>(deadline: number, signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>) => Promise<T> }
  /** 构造子任务上下文（用于为每个候选源传入独立的超时/取消 AbortSignal 与 HTTP 级节拍元数据） */
  withSignal?: (ctx: Ctx, signal: AbortSignal, meta?: HedgedCandidateRunMeta) => Ctx
}

export function filterAvailablePayload<Ctx>(
  payload: BatchMergeSitePayload<Ctx>,
  bad?: ReadonlySet<string>,
): BatchMergeSitePayload<Ctx> {
  if (!bad?.size)
    return payload
  return {
    result: payload.result,
    poster: payload.poster && !bad.has(payload.poster.id) ? payload.poster : undefined,
    stills: payload.stills.filter(image => !bad.has(image.id)),
    portraits: payload.portraits.filter(image => !bad.has(image.id)),
  }
}

function combinePayloads<Ctx>(
  local: BatchMergeSitePayload<Ctx>,
  remote: BatchMergeSitePayload<Ctx>,
): BatchMergeSitePayload<Ctx> {
  const mergedMovie = mergeNfoMovie(local.result?.movie, remote.result?.movie)
  const mergedSources = local.result && remote.result
    ? [...new Set([...local.result.sources, ...remote.result.sources])]
    : (local.result?.sources ?? remote.result?.sources ?? [])
  const mergedPortraits = local.result?.movie.actors?.length ? local.portraits : remote.portraits
  const combinedResult: MovieSourceResult<Ctx> | undefined = mergedMovie
    ? {
        movie: mergedMovie,
        provider: local.result?.provider ?? remote.result!.provider,
        sources: mergedSources,
        extra: local.result?.extra ?? remote.result?.extra,
        artwork: {
          poster: local.poster ?? remote.poster,
          stills: local.stills.length ? local.stills : remote.stills,
          portraits: mergedPortraits,
        },
      }
    : undefined

  return {
    result: combinedResult,
    poster: local.poster ?? remote.poster,
    stills: local.stills.length ? local.stills : remote.stills,
    portraits: mergedPortraits,
  }
}

function resolveSiteQuery(
  siteId: MovieSourceId,
  identity: ReturnType<typeof identifyMedia>,
  strictCode: string | undefined,
): BatchMergeQuery | undefined {
  const { parsed } = identity

  // 未知/无意义文件名（如 IMG_20250101_123456.mp4 等）除非携带显式 TMDB ID，否则一律 0 网络请求
  if (parsed.category === 'unknown' && !strictCode) {
    if (siteId === 'TMDB' && parsed.explicitIds?.tmdb && identity.tmdb)
      return identity.tmdb
    return undefined
  }

  // TMDB 显式 ID 优先（兼容如 ABC-123 [tmdb-42].mp4 场景）
  if (siteId === 'TMDB') {
    if (identity.tmdb)
      return identity.tmdb
    return undefined
  }

  // 番号类仅打番号源，绝不打豆瓣/JustWatch/Bangumi/TVmaze
  if (strictCode || parsed.category === 'jav_code') {
    if (!isSourceSupportedForCategory(siteId, 'jav_code'))
      return undefined
    return strictCode ?? parsed.javCode
  }

  // 常规电影/剧集/动画按内容类型精准路由
  if (parsed.category === 'unknown' || !isSourceSupportedForCategory(siteId, parsed.category))
    return undefined

  if (!parsed.title && !parsed.explicitIds)
    return undefined

  if (shouldSkipSourceForTitle(siteId, parsed.title, parsed.altTitle))
    return undefined

  return {
    category: parsed.category,
    title: parsed.title ?? '',
    ...(parsed.altTitle ? { altTitle: parsed.altTitle } : {}),
    ...(parsed.year !== undefined ? { year: parsed.year } : {}),
    ...(parsed.season !== undefined ? { season: parsed.season } : {}),
    ...(parsed.episode !== undefined ? { episode: parsed.episode } : {}),
    ...(parsed.explicitIds ? { explicitIds: parsed.explicitIds } : {}),
  }
}

function resolveEffectiveCategory(
  identity: ReturnType<typeof identifyMedia>,
  strictCode: string | undefined,
): ScrapableMediaCategory | undefined {
  if (strictCode || identity.parsed.category === 'jav_code')
    return 'jav_code'
  if (identity.parsed.category === 'movie' || identity.parsed.category === 'tv_episode' || identity.parsed.category === 'anime')
    return identity.parsed.category
  return undefined
}

function isAcceptedRemotePayload<Ctx>(
  siteId: MovieSourceId,
  payload: BatchMergeSitePayload<Ctx> | undefined,
  bad?: ReadonlySet<string>,
): boolean {
  if (!payload)
    return false
  const art = filterAvailablePayload(payload, bad)
  return Boolean(art.stills.length || (art.result && (siteId !== 'JavDB' || !bad?.size)))
}

/**
 * 批量合并编排器（供 Space 长廊与未来影库）：
 * - 本地 NFO 优先：快照已完整时 0ms 匹配；大目录未查全时通过 600ms 优先窗口与在线查询并行解耦
 * - 四分类内容精准路由（jav_code / movie / tv_episode / anime / unknown），unknown 0 网络请求
 * - 独立分源限流桶 + 源级半开熔断（冷却期 0ms 跳过）+ 阶梯对冲 + 5 秒硬超时
 * - 遇超时/5xx/429/403/418/302 自动切源，不再阻断整条链
 * - 本地 NFO 与线上源字段级合并，完整保留标准 NfoMovie
 */
export async function resolveBatchMerge<Ctx>(
  options: BatchMergeOptions<Ctx>,
  ctx: Ctx,
): Promise<BatchMergeSitePayload<Ctx>> {
  const {
    filename,
    parentDirName,
    parentDirNames,
    enableNfo,
    enableOnline,
    sites,
    categoryOrders,
    signal,
    bad,
    state,
    loadLocal,
    isLocalFast = true,
    localNfoWindowMs = 0,
    rateLimiter,
    circuitBreaker,
    hardDeadlineMs = DEFAULT_HARD_DEADLINE_MS,
    hedgeDelayMs = DEFAULT_HEDGE_DELAY_MS,
    priority = 0,
    clock,
    withSignal,
  } = options

  const emptyLocal: BatchMergeSitePayload<Ctx> = { stills: [], portraits: [] }
  const useParallelLocalWindow = Boolean(enableNfo && !state.local && enableOnline && !isLocalFast && localNfoWindowMs > 0)

  let pendingLocal: Promise<{ ok: true, payload: BatchMergeSitePayload<Ctx> } | { ok: false, error: unknown }> | undefined

  if (enableNfo && !state.local) {
    state.stage = 'NFO'
    if (!useParallelLocalWindow) {
      state.local = await loadLocal()
      signal.throwIfAborted()
    }
    else {
      // 大目录未查全场景：并行启动本地 NFO 探查，避免 10s 分页列举卡死在线刮削
      pendingLocal = loadLocal().then(
        (payload) => {
          state.local = payload
          return { ok: true as const, payload }
        },
        (error) => {
          return { ok: false as const, error }
        },
      )
    }
  }

  const getLocal = () => filterAvailablePayload(state.local ?? emptyLocal, bad)

  if (!useParallelLocalWindow) {
    const local = getLocal()
    if (local.stills.length || !enableOnline)
      return local
  }

  state.stage = '文件名'
  let strictCode: string | undefined
  let codeFailure: unknown
  try {
    strictCode = identifyStrictMovieCode(filename)
  }
  catch (error) {
    codeFailure = error
  }

  const localTmdbIds = state.local?.result ? getMovieTmdbIds(state.local.result.movie) : []
  const identity = identifyMedia({
    filename,
    parentDirName,
    parentDirNames,
    nfoTmdbIds: localTmdbIds,
  }, { mode: 'strict' })

  const effectiveCategory = resolveEffectiveCategory(identity, strictCode)
  state.category = effectiveCategory

  /** 若传入四分类独立顺位，则严格按该分类的顺位排列可用站点（如动画优先 Bangumi → AniList → 豆瓣）；若文件名显式带 [tmdb-ID]，TMDB 优先于番号回退 */
  const orderedSites = (() => {
    if (!categoryOrders || !effectiveCategory)
      return sites
    const categoryOrder = normalizeCategorySourceOrder(effectiveCategory, categoryOrders[effectiveCategory])
    const rank = new Map(categoryOrder.map((id, index) => [id, index]))
    const explicitTmdbFirst = Boolean(identity.parsed.explicitIds?.tmdb && !rank.has('TMDB'))
    return [...sites].sort((a, b) => {
      const rankA = a.id === 'TMDB' && explicitTmdbFirst ? -1 : (rank.get(a.id) ?? categoryOrder.length)
      const rankB = b.id === 'TMDB' && explicitTmdbFirst ? -1 : (rank.get(b.id) ?? categoryOrder.length)
      return rankA - rankB
    })
  })()

  /** 构建经内容类型路由筛选的候选源列表：已缓存的源 0ms 复用，未缓存的源才进限流/对冲编排 */
  let cachedFallback: { sourceId: MovieSourceId, payload: BatchMergeSitePayload<Ctx> } | undefined
  const candidateEntries: Array<{ site: BatchMergeSite<Ctx>, query: BatchMergeQuery }> = []
  for (const site of orderedSites) {
    const query = resolveSiteQuery(site.id, identity, strictCode)
    if (!query)
      continue
    const cached = state.online.get(site.id)
    if (cached) {
      if (isAcceptedRemotePayload(site.id, cached, bad)) {
        state.stage = site.id
        return combinePayloads(getLocal(), filterAvailablePayload(cached, bad))
      }
      const filteredCached = filterAvailablePayload(cached, bad)
      if (!cachedFallback && (filteredCached.result || filteredCached.poster || filteredCached.stills.length))
        cachedFallback = { sourceId: site.id, payload: filteredCached }
      continue
    }
    candidateEntries.push({ site, query })
  }

  if (!candidateEntries.length) {
    if (pendingLocal) {
      const localOutcome = await pendingLocal
      signal.throwIfAborted()
      if (!localOutcome.ok)
        throw localOutcome.error
      const local = getLocal()
      if (local.result || local.stills.length || local.poster)
        return local
    }
    if (cachedFallback) {
      state.stage = cachedFallback.sourceId
      return combinePayloads(getLocal(), cachedFallback.payload)
    }
    if (codeFailure)
      throw codeFailure
    return getLocal()
  }

  /** 若本地 NFO 正在并行运行，先启动在线编排，并设置 600ms 本地优先窗口 */
  const onlineController = new AbortController()
  const onlineSignal = AbortSignal.any([signal, onlineController.signal])

  const hedgedPromise = runHedgedCandidates<BatchMergeSitePayload<Ctx>>({
    candidates: candidateEntries.map(({ site, query }) => ({
      id: site.id,
      run: async (attemptSignal, meta) => {
        attemptSignal.throwIfAborted()
        state.stage = site.id
        const attemptCtx = withSignal ? withSignal(ctx, attemptSignal, meta) : ctx
        const resolved = (await site.resolve(query, attemptCtx)) ?? { stills: [], portraits: [] }
        attemptSignal.throwIfAborted()
        state.online.set(site.id, resolved)
        return resolved
      },
    })),
    signal: onlineSignal,
    hardDeadlineMs,
    hedgeDelayMs,
    priority,
    rateLimiter,
    circuitBreaker,
    clock,
    isAccepted: (payload, sourceId) => isAcceptedRemotePayload(sourceId, payload, bad),
  })
  /** 防止在等待本地窗口期间外部 signal 提前取消导致未捕获拒绝 */
  void hedgedPromise.catch(() => {})

  /** 若存在并行本地 NFO：给本地 600ms 优先窗口；窗口内命中且自带剧照直接短路，否则与在线合并或立即吐出在线结果 */
  let localFailure: unknown
  if (pendingLocal) {
    let windowTimer: ReturnType<typeof setTimeout> | undefined
    const windowRace = await Promise.race([
      pendingLocal.then(result => ({ tag: 'local' as const, result })),
      new Promise<{ tag: 'timeout' }>((resolve) => {
        windowTimer = setTimeout(() => resolve({ tag: 'timeout' }), localNfoWindowMs)
      }),
      new Promise<{ tag: 'aborted' }>((resolve) => {
        if (signal.aborted)
          resolve({ tag: 'aborted' })
        else
          signal.addEventListener('abort', () => resolve({ tag: 'aborted' }), { once: true })
      }),
    ])
    if (windowTimer !== undefined)
      clearTimeout(windowTimer)
    if (signal.aborted) {
      onlineController.abort()
      signal.throwIfAborted()
    }

    if (windowRace.tag === 'local') {
      if (windowRace.result.ok) {
        const local = getLocal()
        if (local.stills.length) {
          onlineController.abort()
          void hedgedPromise.catch(() => {})
          return local
        }
      }
      else {
        localFailure = windowRace.result.error
      }
    }
  }

  const onlineResult = await hedgedPromise
  signal.throwIfAborted()

  const local = getLocal()
  const winningPayload = onlineResult.value ?? onlineResult.fallback?.value
  const winningSourceId = onlineResult.sourceId ?? onlineResult.fallback?.sourceId

  if (winningPayload && winningSourceId) {
    state.stage = winningSourceId
    const filteredRemote = filterAvailablePayload(winningPayload, bad)
    if (filteredRemote.result || filteredRemote.stills.length || filteredRemote.poster)
      return combinePayloads(local, filteredRemote)
  }

  // 若在途候选出错但有之前缓存的降级结果：有错误时仍优先暴露错误（如坏图切源遭遇 429），无错误时返回缓存降级
  if (onlineResult.firstError) {
    state.stage = onlineResult.firstError.sourceId
    throw onlineResult.firstError.error
  }

  if (cachedFallback) {
    state.stage = cachedFallback.sourceId
    return combinePayloads(local, cachedFallback.payload)
  }

  // 在线未命中且本地 NFO 存在有效结果时返回本地
  if (local.result || local.stills.length || local.poster)
    return local

  if (onlineResult.timedOut) {
    state.stage = candidateEntries[0]!.site.id
    throw new DOMException('请求超时', 'TimeoutError')
  }

  if (localFailure && !isScraperError(localFailure, 'not_found')) {
    state.stage = 'NFO'
    throw localFailure
  }

  if (codeFailure)
    throw codeFailure

  return local
}
