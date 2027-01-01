import type { IdentifyMediaInput, IdentifyMediaOptions, MediaIdentity } from '@115master/movie-code'
import type { WithMovieCacheOptions } from '../cache/middleware.ts'
import type { MovieCommentPage } from '../model/comments.ts'
import type { NfoDocument } from '../model/nfo.ts'
import type { HtmlDocumentParser, MovieSourceId, MovieSourceResult, TmdbQuery, XmlDocumentParser } from '../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderConnectionStatus } from '../providers/types.ts'
import type { CategorySourceEnabled, CategorySourceOrders, ScrapableMediaCategory } from '../registry/index.ts'
import type {
  BatchSessionContext,
  BatchSessionItem,
  MovieBatchSession,
  MovieBatchSessionOptions,
} from './batchSession.ts'
import type { MovieSourceClientConfigMap, MovieSourceClientFactory, MovieSourceClientMap } from './clientFactory.ts'
import type {
  MovieOshashPort,
  MovieOshashTarget,
  MovieSourceConfigPort,
  MovieSourceConfigSnapshot,
  MovieTransportFactory,
} from './config.ts'
import { identifyMedia } from '@115master/movie-code'
import { parseNfo } from '../nfo/parse.ts'
import { createOriginChallengeGuard, createOriginVerificationState } from '../orchestrator/challengeGuard.ts'
import { getMemberFlowPolicy } from '../orchestrator/flowPolicy.ts'
import { lookupByCodeOrOshash, lookupWithCacheFallback } from '../orchestrator/single.ts'
import { DEFAULT_BANGUMI_USER_AGENT } from '../providers/bangumi/client.ts'
import { isLibreDmmCompatibleFile } from '../providers/libredmm/client.ts'
import {
  ANILIST_API_ORIGIN,
  BANGUMI_API_ORIGIN,
  CINEMETA_API_ORIGIN,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  DOUBAN_WEB_ORIGIN,
  getMovieSourceMeta,
  IMDB_SUGGEST_ORIGIN,
  isSourceSupportedForCategory,
  JUSTWATCH_API_ORIGIN,
  normalizeCategorySourceOrder,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  TMDB_API_ORIGIN,
  TVMAZE_API_ORIGIN,
} from '../registry/index.ts'
import { createMovieBatchSession } from './batchSession.ts'
import { createMovieSourceClient } from './clientFactory.ts'

export const DEFAULT_OSHASH_PREPARE_TIMEOUT_MS = 1000

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<MovieCommentPage>

export interface FileOshashController {
  readonly target: Readonly<MovieOshashTarget>
  load: () => Promise<string>
  cancel: () => void
  prepare: (ready: Promise<unknown>, isActive: () => boolean, timeoutMs?: number) => Promise<void>
}

export interface PrimarySourceSelectionItem {
  id: Exclude<MovieSourceResult['provider']['id'], 'NFO'>
  lazy?: boolean
  failed?: boolean
  empty?: boolean
}

export interface PrimarySourceSelectionOptions {
  sources: readonly PrimarySourceSelectionItem[]
  hasNfo?: boolean
  selected?: string
}

export interface SingleLookupFile {
  /** 宿主提供的通用文件标识（仅用于本地 OSHASH 回调，与具体存储平台解耦） */
  fileKey?: string
  size?: number
  filename?: string
  parentDirName?: string
  parentDirNames?: readonly string[]
  duration?: number
  identity?: MediaIdentity
}

export interface SingleLookupOptions {
  sourceOrder?: readonly MovieSourceId[]
  categoryOrders?: Readonly<CategorySourceOrders>
  /** 当前已启用的在线源集合（用于免 Key 常规/剧集/动画源与播放页开关同步） */
  enabledSources?: readonly MovieSourceId[] | ReadonlySet<MovieSourceId>
  /** 按分类独立保存的启用来源；提供时优先于 enabledSources 并过滤全部分类来源 */
  categoryEnabled?: Readonly<CategorySourceEnabled>
  configSnapshot?: MovieSourceConfigSnapshot
  tmdbConfigId?: string
  oshashController?: FileOshashController
  allowTmdb?: boolean
  includeSources?: readonly MovieSourceId[]
}

export interface SingleLookupPlanEntry {
  readonly id: MovieSourceId
  readonly label: MovieSourceId
  readonly lazy: boolean
  /** 决定来源实例是否需要重建的稳定标识（不含排序，用于重排时复用已加载状态） */
  readonly revisionKey: string
  /** 图片防盗链 Referer（如豆瓣要求 https://m.douban.com/），供播放器按需经 GM_xmlhttpRequest 加载 */
  readonly imageReferer?: string
  load: (signal: AbortSignal) => Promise<MovieSourceResult | undefined>
  getSearchUrl?: (code: string) => string
  getCommentLoader?: (result: MovieSourceResult) => LoadMovieComments | undefined
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

export interface SingleLookupPlan {
  readonly identity: MediaIdentity
  readonly sources: SingleLookupPlanEntry[]
  readonly hasOshashSources: boolean
  readonly oshash?: FileOshashController
  selectPrimarySource: (options: Omit<PrimarySourceSelectionOptions, 'sources'> & {
    sources?: readonly PrimarySourceSelectionItem[]
  }) => MovieSourceResult['provider']['id'] | undefined
}

export interface FallbackLookupInput {
  avNumber?: string
  filename?: string
  sourceIds?: readonly MovieSourceId[]
  sourceOrder?: readonly MovieSourceId[]
  isCancelled?: () => boolean
}

export interface ConnectionTestDraftMap {
  JavBus: { origin: string }
  JavDB: { origin: string }
  AVBase: Record<string, never>
  LibreDMM: Record<string, never>
  Douban: Record<string, never>
  JustWatch: Record<string, never>
  Cinemeta: Record<string, never>
  IMDb: Record<string, never>
  TVmaze: Record<string, never>
  Bangumi: Record<string, never>
  AniList: Record<string, never>
  StashDB: { endpoint: string, apiKey: string }
  ThePornDB: { apiKey: string }
  TMDB: { token: string }
}

export interface MovieScraperServiceDeps {
  config: MovieSourceConfigPort
  transports: MovieTransportFactory
  cache?: WithMovieCacheOptions
  oshash?: MovieOshashPort
  createClient?: MovieSourceClientFactory
  parseHtml?: HtmlDocumentParser
  parseXml?: XmlDocumentParser
  userAgent?: string
}

export interface MovieScraperService {
  identify: (input: IdentifyMediaInput, options?: IdentifyMediaOptions) => MediaIdentity
  parseNfo: (raw: string) => NfoDocument
  createFileOshash: (target: MovieOshashTarget) => FileOshashController | undefined
  planSingleLookup: (file: SingleLookupFile, options?: SingleLookupOptions) => SingleLookupPlan
  lookupFallback: (input: FallbackLookupInput, signal?: AbortSignal) => Promise<MovieSourceResult | undefined>
  createBatchSession: <
    Ctx extends BatchSessionContext,
    TItem extends BatchSessionItem = BatchSessionItem,
  >(options: MovieBatchSessionOptions<Ctx, TItem>,
  ) => MovieBatchSession<Ctx, TItem>
  testConnection: <Id extends MovieSourceId>(
    sourceId: Id,
    draft: ConnectionTestDraftMap[Id],
    signal: AbortSignal,
  ) => Promise<ProviderConnectionStatus>
}

function serializeTmdbQuery(query: TmdbQuery | undefined): string {
  if (!query)
    return ''
  return 'id' in query
    ? `id:${query.mediaType ?? 'movie'}:${query.id}`
    : `title:${query.mediaType ?? 'movie'}:${query.title}\0${query.englishTitle ?? ''}\0${query.year ?? ''}`
}

async function runWithTimeout(task: () => Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      task(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
  }
  finally {
    clearTimeout(timer)
  }
}

/**
 * 带超时窗口的 OSHASH 预热辅助函数：等待文件元信息就绪后再按需读取最新控制器计算指纹，
 * 超时后立即放行播放且不再触发晚到的指纹计算。
 */
export async function prepareFileOshash(
  ready: Promise<unknown>,
  getController: () => FileOshashController | undefined,
  isActive: () => boolean,
  timeoutMs: number = DEFAULT_OSHASH_PREPARE_TIMEOUT_MS,
): Promise<void> {
  if (!isActive())
    return
  let waiting = true
  try {
    await runWithTimeout(async () => {
      await ready
      if (waiting && isActive())
        await getController()?.load()
    }, timeoutMs)
  }
  finally {
    waiting = false
  }
}

/**
 * 创建单文件 OSHASH 指纹控制器：
 * - 同一文件内并发请求共享同一在途计算，成功后缓存结果供多库复用
 * - 失败后清除在途态，允许后续显式打开资料库时重试
 * - 支持带超时的预热窗口（默认 1000ms），避免阻塞首帧播放
 */
export function createFileOshashController(
  target: MovieOshashTarget,
  oshashPort: MovieOshashPort,
): FileOshashController {
  let hash: string | undefined
  let pending: { controller: AbortController, result: Promise<string> } | undefined

  function load(): Promise<string> {
    if (hash !== undefined)
      return Promise.resolve(hash)
    if (pending)
      return pending.result

    const controller = new AbortController()
    const result = oshashPort.compute(target, controller.signal)
      .then((value) => {
        controller.signal.throwIfAborted()
        hash = value
        return value
      })
      .finally(() => {
        if (pending?.controller === controller)
          pending = undefined
      })
    pending = { controller, result }
    return result
  }

  function cancel() {
    const request = pending
    pending = undefined
    request?.controller.abort()
  }

  const controller: FileOshashController = {
    target: Object.freeze({ ...target }),
    load,
    cancel,
    prepare: (ready, isActive, timeoutMs) => prepareFileOshash(ready, () => controller, isActive, timeoutMs),
  }
  return controller
}

/**
 * 播放页 / 详情页默认主信息源选择策略：
 * 1. 用户已显式选择且仍可用时优先保留；
 * 2. 有本地 NFO 时默认优先展示 NFO；
 * 3. 有番号时排在前面的 OSHASH 资料库仍需手动选择，避免仅因排序外发指纹；
 * 4. 排在首位的 TMDB 失败或未命中时自动回退至首个 eager 源或下一可用源。
 */
export function selectPrimaryMovieSource(
  options: PrimarySourceSelectionOptions,
): MovieSourceResult['provider']['id'] | undefined {
  const { sources, hasNfo = false, selected } = options
  if (selected) {
    if (selected === 'NFO' && hasNfo)
      return 'NFO'
    const matched = sources.find(source => source.id === selected)
    if (matched)
      return matched.id
  }

  if (hasNfo)
    return 'NFO'

  const eager = sources.find(source => !source.lazy)
  const first = eager ? sources.find(source => !source.lazy || source.id === 'TMDB') : sources[0]
  if (first?.lazy && (first.failed || first.empty)) {
    const nextViable = sources.find(source => source !== first && !source.failed && !source.empty && (!eager || !source.lazy))
      ?? sources.find(source => source !== first && !source.failed && !source.empty)
    if (nextViable)
      return nextViable.id
    if (first.id === 'TMDB')
      return (eager ?? sources[1] ?? first).id
  }
  return first?.id
}

function normalizeConnectionStatus(result: boolean | ProviderConnectionStatus): ProviderConnectionStatus {
  if (typeof result === 'boolean')
    return result ? 'connected' : 'unreachable'
  return result
}

const KEY_FREE_MEDIA_SOURCE_IDS: readonly MovieSourceId[] = [
  'Douban',
  'JustWatch',
  'Cinemeta',
  'IMDb',
  'TVmaze',
  'Bangumi',
  'AniList',
]

function serializeMediaLookupQuery(query: MediaLookupQuery): string {
  return JSON.stringify([
    query.category,
    query.title,
    query.altTitle ?? '',
    query.year ?? '',
    query.season ?? '',
    query.episode ?? '',
    query.explicitIds ?? null,
  ])
}

/**
 * 统一影片刮削应用服务门面（零 UI、零 GM_*、零 localStorage）：
 * 供播放页、Space 长廊、官方旧列表、偏好设置连接测试及未来影库 / Node / MCP 共享。
 */
export function createMovieScraperService(deps: MovieScraperServiceDeps): MovieScraperService {
  const clientFactory = deps.createClient ?? createMovieSourceClient
  const singleVerification = createOriginVerificationState()
  const singleChallengeGuard = createOriginChallengeGuard(singleVerification, 15 * 60_000)

  function instantiateClient<Id extends MovieSourceId>(
    sourceId: Id,
    config: MovieSourceClientConfigMap[Id],
    useCache = true,
  ): MovieSourceClientMap[Id] {
    const transport = sourceId === 'TMDB' || sourceId === 'LibreDMM'
      ? deps.transports.bounded
      : sourceId === 'StashDB' || sourceId === 'ThePornDB'
        ? deps.transports.credential
        : deps.transports.anonymous
    return clientFactory(sourceId, config, transport, useCache ? deps.cache : undefined)
  }

  function createFileOshash(target: MovieOshashTarget): FileOshashController | undefined {
    if (!deps.oshash)
      return undefined
    return createFileOshashController(target, deps.oshash)
  }

  function planSingleLookup(file: SingleLookupFile, options: SingleLookupOptions = {}): SingleLookupPlan {
    const snapshot = options.configSnapshot ?? deps.config.getSnapshot()
    const identity = file.identity ?? identifyMedia({
      filename: file.filename ?? '',
      parentDirName: file.parentDirName,
      parentDirNames: file.parentDirNames,
    })
    const avNumber = identity.code
    const duration = file.duration
    const allowedSet = options.includeSources ? new Set<MovieSourceId>(options.includeSources) : undefined
    const enabledSet = options.enabledSources
      ? (options.enabledSources instanceof Set ? options.enabledSources : new Set<MovieSourceId>(options.enabledSources))
      : undefined
    const parsed = identity.parsed
    const effectiveCategory: ScrapableMediaCategory | undefined = avNumber || parsed.category === 'jav_code'
      ? 'jav_code'
      : (parsed.category === 'movie' || parsed.category === 'tv_episode' || parsed.category === 'anime')
          ? parsed.category
          : undefined
    const categoryEnabledSet = options.categoryEnabled && effectiveCategory
      ? new Set(options.categoryEnabled[effectiveCategory])
      : undefined
    const explicitTmdbForJav = effectiveCategory === 'jav_code'
      && Boolean(identity.parsed.explicitIds?.tmdb)
      && Boolean(options.categoryEnabled)
      && (options.categoryEnabled!.movie.includes('TMDB') || options.categoryEnabled!.tv_episode.includes('TMDB') || options.categoryEnabled!.anime.includes('TMDB'))
    const allowSource = (id: MovieSourceId) => (!allowedSet || allowedSet.has(id))
      && (!categoryEnabledSet || categoryEnabledSet.has(id) || (id === 'TMDB' && explicitTmdbForJav))
    const allowKeyFreeMediaSource = (id: MovieSourceId) => allowSource(id) && (!enabledSet || enabledSet.has(id))

    const oshash = options.oshashController
      ?? (deps.oshash && file.fileKey !== undefined && file.size !== undefined
        ? createFileOshashController({ fileKey: file.fileKey, size: file.size }, deps.oshash)
        : undefined)

    const entries: SingleLookupPlanEntry[] = []

    if (avNumber) {
      if (allowSource('JavDB')) {
        const baseUrl = snapshot.javOrigins.JavDB
        let client: MovieSourceClientMap['JavDB'] | undefined
        const ensureClient = () => {
          client ??= instantiateClient('JavDB', {
            baseUrl,
            allowRedirect: getMemberFlowPolicy('JavDB').errorSignals.allowRedirect ?? false,
            parseHtml: deps.parseHtml,
          })
          return client
        }
        entries.push({
          id: 'JavDB',
          label: 'JavDB',
          lazy: false,
          revisionKey: `JavDB:${baseUrl}:${avNumber}`,
          load: signal => ensureClient().getInfo
            ? ensureClient().getInfo(avNumber, signal)
            : ensureClient().lookup({ code: avNumber }, { signal, strict: false }),
          getSearchUrl: code => ensureClient().getSearchUrl(code),
          getCommentLoader(result) {
            const detailUrl = result.provider.detailUrl
            const instance = ensureClient()
            const movieId = detailUrl && instance.getMovieId ? instance.getMovieId(detailUrl) : undefined
            if (movieId && instance.getReviews)
              return (page, signal) => instance.getReviews(movieId, page, signal)
            return undefined
          },
          confirmMissingAvatar: (url, status, signal) => ensureClient().confirmMissingAvatar(url, status, signal),
        })
      }

      if (allowSource('JavBus')) {
        const baseUrl = snapshot.javOrigins.JavBus
        let client: MovieSourceClientMap['JavBus'] | undefined
        const ensureClient = () => {
          client ??= instantiateClient('JavBus', {
            baseUrl,
            allowRedirect: false,
            challengeGuard: singleChallengeGuard,
            parseHtml: deps.parseHtml,
          })
          return client
        }
        entries.push({
          id: 'JavBus',
          label: 'JavBus',
          lazy: false,
          revisionKey: `JavBus:${baseUrl}:${avNumber}`,
          load: signal => ensureClient().getInfo
            ? ensureClient().getInfo(avNumber, signal)
            : ensureClient().lookup({ code: avNumber }, { signal, strict: false }),
        })
      }

      if ((categoryEnabledSet?.has('LibreDMM') || enabledSet?.has('LibreDMM') || allowedSet?.has('LibreDMM'))
        && allowKeyFreeMediaSource('LibreDMM') && isLibreDmmCompatibleFile(file.filename)) {
        const client = instantiateClient('LibreDMM', {})
        entries.push({
          id: 'LibreDMM',
          label: 'LibreDMM',
          lazy: true,
          revisionKey: `LibreDMM:${avNumber}`,
          load: signal => client.lookup({ code: avNumber }, { signal, strict: true }),
        })
      }
      if (allowKeyFreeMediaSource('AVBase')) {
        const client = instantiateClient('AVBase', { parseHtml: deps.parseHtml })
        entries.push({
          id: 'AVBase',
          label: 'AVBase',
          lazy: true,
          revisionKey: `AVBase:${avNumber}`,
          load: signal => client.lookup({ code: avNumber }, { signal, strict: true }),
          getSearchUrl: client.getSearchUrl,
        })
      }
    }

    if (!avNumber && effectiveCategory && effectiveCategory !== 'jav_code' && (parsed.title || parsed.explicitIds)) {
      const mediaQuery: MediaLookupQuery = {
        category: effectiveCategory,
        title: parsed.title ?? '',
        ...(parsed.altTitle ? { altTitle: parsed.altTitle } : {}),
        ...(parsed.year !== undefined ? { year: parsed.year } : {}),
        ...(parsed.season !== undefined ? { season: parsed.season } : {}),
        ...(parsed.episode !== undefined ? { episode: parsed.episode } : {}),
        ...(parsed.explicitIds ? { explicitIds: parsed.explicitIds } : {}),
      }
      const mediaQueryKey = serializeMediaLookupQuery(mediaQuery)

      for (const sourceId of KEY_FREE_MEDIA_SOURCE_IDS) {
        if (!isSourceSupportedForCategory(sourceId, effectiveCategory) || !allowKeyFreeMediaSource(sourceId))
          continue
        const meta = getMovieSourceMeta(sourceId)
        let client: MovieSourceProvider | undefined
        const ensureClient = () => {
          if (!client) {
            client = sourceId === 'Bangumi'
              ? instantiateClient('Bangumi', { userAgent: deps.userAgent })
              : instantiateClient(sourceId, {} as never)
          }
          return client
        }
        entries.push({
          id: sourceId,
          label: sourceId,
          lazy: true,
          revisionKey: `${sourceId}:${mediaQueryKey}`,
          ...(meta.imageReferer ? { imageReferer: meta.imageReferer } : {}),
          load: signal => ensureClient().lookup({ media: mediaQuery }, { signal, strict: false }),
        })
      }
    }

    function createOshashDatabaseEntry(
      id: 'StashDB' | 'ThePornDB',
      revisionKey: string,
      create: () => MovieSourceClientMap['StashDB'] | MovieSourceClientMap['ThePornDB'],
    ): SingleLookupPlanEntry {
      return {
        id,
        label: id,
        lazy: true,
        revisionKey,
        load: async (signal) => {
          let client: MovieSourceClientMap['StashDB'] | MovieSourceClientMap['ThePornDB'] | undefined
          const ensureClient = () => {
            client ??= create()
            return client
          }
          return lookupByCodeOrOshash({
            avNumber,
            duration,
            signal,
            findByCode: (code, active, length) => ensureClient().findMovieByCode(code, active, length),
            findByOshash: (hash, active) => ensureClient().findMovieByOshash(hash, active),
            loadOshash: () => oshash!.load(),
          })
        },
      }
    }

    const hasStashDB = Boolean(snapshot.stashDB.apiKey && allowSource('StashDB'))
    if (hasStashDB && oshash) {
      const stashConfig = snapshot.stashDB
      entries.push(createOshashDatabaseEntry(
        'StashDB',
        `StashDB:${stashConfig.endpoint}:${stashConfig.apiKey}:${oshash.target.fileKey}:${oshash.target.size}:${avNumber ?? ''}:${duration ?? ''}`,
        () => instantiateClient('StashDB', stashConfig),
      ))
    }

    const hasThePornDB = Boolean(snapshot.thePornDB.apiKey && allowSource('ThePornDB'))
    if (hasThePornDB && oshash) {
      const thePornDBConfig = snapshot.thePornDB
      entries.push(createOshashDatabaseEntry(
        'ThePornDB',
        `ThePornDB:${thePornDBConfig.apiKey}:${oshash.target.fileKey}:${oshash.target.size}:${avNumber ?? ''}:${duration ?? ''}`,
        () => instantiateClient('ThePornDB', thePornDBConfig),
      ))
    }

    const tmdbConfigId = 'tmdbConfigId' in options
      ? options.tmdbConfigId
      : (deps.config.getAuthorizedConfigId?.('TMDB') ?? snapshot.tmdb?.configId)
    const tmdbQuery = options.allowTmdb === false ? undefined : identity.tmdb
    const tmdbQueryKey = serializeTmdbQuery(tmdbQuery)
    if (allowSource('TMDB') && tmdbConfigId && tmdbQuery && tmdbQueryKey) {
      let client: MovieSourceClientMap['TMDB'] | undefined
      const ensureClient = () => {
        client ??= instantiateClient('TMDB', {
          configId: tmdbConfigId,
          getToken: () => deps.config.getSnapshot().tmdb?.getToken(tmdbConfigId),
        })
        return client
      }
      entries.push({
        id: 'TMDB',
        label: 'TMDB',
        lazy: true,
        revisionKey: `TMDB:${tmdbConfigId}:${tmdbQueryKey}`,
        load: signal => ensureClient().findMovie
          ? ensureClient().findMovie(tmdbQuery, signal)
          : ensureClient().lookup({ tmdb: tmdbQuery }, { signal, strict: false }),
      })
    }

    const categoryOrders = options.categoryOrders ?? snapshot.categoryOrders
    const explicitFlatOrder = options.sourceOrder ?? snapshot.sourceOrder
    const order = effectiveCategory && categoryOrders
      ? normalizeMovieSourceOrder(normalizeCategorySourceOrder(effectiveCategory, categoryOrders[effectiveCategory]))
      : explicitFlatOrder
        ? normalizeMovieSourceOrder(explicitFlatOrder)
        : effectiveCategory
          ? normalizeMovieSourceOrder(DEFAULT_CATEGORY_SOURCE_ORDERS[effectiveCategory])
          : normalizeMovieSourceOrder(DEFAULT_MOVIE_SOURCE_ORDER)
    entries.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))

    return {
      identity,
      sources: entries,
      hasOshashSources: hasStashDB || hasThePornDB,
      oshash,
      selectPrimarySource: selectOptions => selectPrimaryMovieSource({
        ...selectOptions,
        sources: selectOptions.sources ?? entries,
      }),
    }
  }

  async function lookupFallback(
    input: FallbackLookupInput,
    signal?: AbortSignal,
  ): Promise<MovieSourceResult | undefined> {
    const avNumber = input.avNumber?.trim() || (input.filename ? identifyMedia({ filename: input.filename }).code : undefined)
    if (!avNumber)
      return undefined

    const snapshot = deps.config.getSnapshot()
    const requestedIds = input.sourceIds?.length ? input.sourceIds : (['JavDB', 'JavBus'] as const)
    const providers: MovieSourceProvider[] = []

    for (const id of requestedIds) {
      if (id === 'JavDB') {
        providers.push(instantiateClient('JavDB', {
          baseUrl: snapshot.javOrigins.JavDB,
          allowRedirect: getMemberFlowPolicy('JavDB').errorSignals.allowRedirect ?? false,
          parseHtml: deps.parseHtml,
        }))
      }
      else if (id === 'JavBus') {
        providers.push(instantiateClient('JavBus', { baseUrl: snapshot.javOrigins.JavBus, parseHtml: deps.parseHtml }))
      }
      else if (id === 'LibreDMM' && isLibreDmmCompatibleFile(input.filename)) {
        providers.push(instantiateClient('LibreDMM', {}))
      }
      else if (id === 'AVBase') {
        providers.push(instantiateClient('AVBase', { parseHtml: deps.parseHtml }))
      }
      else if (id === 'StashDB' && snapshot.stashDB.apiKey) {
        providers.push(instantiateClient('StashDB', snapshot.stashDB))
      }
      else if (id === 'ThePornDB' && snapshot.thePornDB.apiKey) {
        providers.push(instantiateClient('ThePornDB', snapshot.thePornDB))
      }
    }

    if (!providers.length)
      return undefined

    const rawOrder = input.sourceOrder
      ?? (deps.config.getSourceOrder ? await deps.config.getSourceOrder() : undefined)
      ?? snapshot.sourceOrder
      ?? DEFAULT_MOVIE_SOURCE_ORDER
    if (signal?.aborted || input.isCancelled?.())
      return undefined

    const order = normalizeMovieSourceOrder(rawOrder)
    providers.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))

    return lookupWithCacheFallback(providers, {
      avNumber,
      signal,
      isCancelled: input.isCancelled,
    })
  }

  function createBatchSession<
    Ctx extends BatchSessionContext,
    TItem extends BatchSessionItem = BatchSessionItem,
  >(options: MovieBatchSessionOptions<Ctx, TItem>): MovieBatchSession<Ctx, TItem> {
    return createMovieBatchSession(
      {
        config: deps.config,
        transports: deps.transports,
        createClient: deps.createClient,
        parseHtml: deps.parseHtml,
        parseXml: deps.parseXml,
        userAgent: deps.userAgent,
      },
      options,
    )
  }

  async function testConnection<Id extends MovieSourceId>(
    sourceId: Id,
    draft: ConnectionTestDraftMap[Id],
    signal: AbortSignal,
  ): Promise<ProviderConnectionStatus> {
    if (signal.aborted)
      return 'unreachable'

    switch (sourceId) {
      case 'JavBus': {
        const origin = normalizeOrigin((draft as ConnectionTestDraftMap['JavBus']).origin)
        if (!origin)
          return 'invalid'
        const client = instantiateClient('JavBus', { baseUrl: origin, parseHtml: deps.parseHtml }, false)
        return normalizeConnectionStatus(await client.testConnection(signal))
      }
      case 'JavDB': {
        const origin = normalizeOrigin((draft as ConnectionTestDraftMap['JavDB']).origin)
        if (!origin)
          return 'invalid'
        const client = instantiateClient('JavDB', { baseUrl: origin, parseHtml: deps.parseHtml }, false)
        return normalizeConnectionStatus(await client.testConnection(signal))
      }
      case 'LibreDMM': {
        return normalizeConnectionStatus(await instantiateClient('LibreDMM', {}, false).testConnection(signal))
      }
      case 'AVBase': {
        const client = instantiateClient('AVBase', { parseHtml: deps.parseHtml }, false)
        return normalizeConnectionStatus(await client.testConnection(signal))
      }
      case 'StashDB': {
        const input = draft as ConnectionTestDraftMap['StashDB']
        const endpoint = normalizeStashDBEndpoint(input.endpoint)
        const apiKey = input.apiKey.trim()
        if (!endpoint || !apiKey)
          return 'invalid'
        const client = instantiateClient('StashDB', { endpoint, apiKey }, false)
        return normalizeConnectionStatus(await client.testConnection(signal))
      }
      case 'ThePornDB': {
        const apiKey = (draft as ConnectionTestDraftMap['ThePornDB']).apiKey.trim()
        if (!apiKey)
          return 'invalid'
        const client = instantiateClient('ThePornDB', { apiKey }, false)
        return normalizeConnectionStatus(await client.testConnection(signal))
      }
      case 'Douban': {
        try {
          const response = await deps.transports.anonymous(`${DOUBAN_WEB_ORIGIN}/j/subject_suggest?q=interstellar`, {
            method: 'GET',
            headers: { Referer: `${DOUBAN_WEB_ORIGIN}/`, Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'manual',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || response.status >= 300 || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return Array.isArray(payload) ? 'connected' : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'JustWatch': {
        try {
          const response = await deps.transports.anonymous(`${JUSTWATCH_API_ORIGIN}/graphql`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ query: '{ __typename }' }),
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && 'data' in payload ? 'connected' : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'Bangumi': {
        try {
          const response = await deps.transports.anonymous(`${BANGUMI_API_ORIGIN}/v0/search/subjects?limit=1`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'User-Agent': deps.userAgent ?? DEFAULT_BANGUMI_USER_AGENT,
            },
            body: JSON.stringify({ keyword: 'frieren', filter: { type: [2] } }),
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
            ? 'connected'
            : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'Cinemeta': {
        try {
          const response = await deps.transports.anonymous(`${CINEMETA_API_ORIGIN}/catalog/movie/top/search=interstellar.json`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && Array.isArray((payload as { metas?: unknown }).metas)
            ? 'connected'
            : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'IMDb': {
        try {
          const response = await deps.transports.anonymous(`${IMDB_SUGGEST_ORIGIN}/suggestion/i/interstellar.json`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && Array.isArray((payload as { d?: unknown }).d)
            ? 'connected'
            : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'TVmaze': {
        try {
          const response = await deps.transports.anonymous(`${TVMAZE_API_ORIGIN}/search/shows?q=breaking+bad`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return Array.isArray(payload) ? 'connected' : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'AniList': {
        try {
          const response = await deps.transports.anonymous(ANILIST_API_ORIGIN, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ query: '{ __typename }' }),
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || !response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && 'data' in payload ? 'connected' : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      case 'TMDB': {
        const token = (draft as ConnectionTestDraftMap['TMDB']).token.trim()
        if (!token)
          return 'invalid'
        try {
          const response = await deps.transports.bounded(`${TMDB_API_ORIGIN}/3/authentication`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-cache',
            signal,
          })
          if (signal.aborted || response.redirected)
            return 'unreachable'
          if (response.status === 401 || response.status === 403)
            return 'unauthorized'
          if (!response.ok)
            return 'unreachable'
          const payload = await response.json().catch(() => null)
          return payload && typeof payload === 'object' && 'success' in payload && payload.success === true
            ? 'connected'
            : 'invalid'
        }
        catch {
          return 'unreachable'
        }
      }
      default: {
        const _exhaustive: never = sourceId
        return _exhaustive
      }
    }
  }

  return {
    identify: identifyMedia,
    parseNfo: raw => parseNfo(raw, deps.parseXml),
    createFileOshash,
    planSingleLookup,
    lookupFallback,
    createBatchSession,
    testConnection,
  }
}
