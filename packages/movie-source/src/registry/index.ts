import type { MediaCategory } from '@115master/movie-code'
import type { MovieSourceAuthType, MovieSourceCapability, MovieSourceId } from '../model/types.ts'

export type JavSourceId = 'JavBus' | 'JavDB'
export type JavOrigins = Record<JavSourceId, string>

export const DEFAULT_JAV_ORIGINS: Readonly<JavOrigins> = Object.freeze({
  JavDB: 'https://javdb.com',
  JavBus: 'https://www.javbus.com',
})

export const AVBASE_ORIGIN = 'https://www.avbase.net'
export const LIBREDMM_ORIGIN = 'https://www.libredmm.com'
export const LIBREDMM_IMAGE_ORIGINS = Object.freeze(['https://pics.dmm.co.jp', 'https://awsimgsrc.dmm.co.jp'] as const)
export const AVBASE_IMAGE_ORIGINS = Object.freeze([
  'https://pics.dmm.co.jp',
  'https://awsimgsrc.dmm.co.jp',
  'https://image.mgstage.com',
  'https://pic.duga.jp',
])

export const DEFAULT_STASHDB_ORIGIN = 'https://stashdb.org'
export const DEFAULT_STASHDB_ENDPOINT = 'https://stashdb.org/graphql'
export const STASHDB_CDN_ORIGIN = 'https://cdn.stashdb.org'

export const THE_PORN_DB_API_ORIGIN = 'https://api.theporndb.net'
export const THE_PORN_DB_WEB_ORIGIN = 'https://theporndb.net'
export const THE_PORN_DB_IMAGE_ORIGINS = Object.freeze([
  THE_PORN_DB_WEB_ORIGIN,
  'https://cdn.theporndb.net',
  'https://thumb.theporndb.net',
] as const)

export const TMDB_API_ORIGIN = 'https://api.themoviedb.org'
export const TMDB_IMAGE_ORIGIN = 'https://image.tmdb.org'
export const TMDB_WEB_ORIGIN = 'https://www.themoviedb.org'

export const DOUBAN_WEB_ORIGIN = 'https://movie.douban.com'
export const DOUBAN_REXXAR_ORIGIN = 'https://m.douban.com'
export const DOUBAN_IMAGE_REFERER = 'https://m.douban.com/'
export const DOUBAN_IMAGE_ORIGINS = Object.freeze([
  'https://img1.doubanio.com',
  'https://img2.doubanio.com',
  'https://img3.doubanio.com',
  'https://img9.doubanio.com',
] as const)

export const JUSTWATCH_API_ORIGIN = 'https://apis.justwatch.com'
export const JUSTWATCH_WEB_ORIGIN = 'https://www.justwatch.com'
export const JUSTWATCH_IMAGE_ORIGIN = 'https://images.justwatch.com'

export const CINEMETA_API_ORIGIN = 'https://v3-cinemeta.strem.io'
export const CINEMETA_WEB_ORIGIN = 'https://www.stremio.com'
export const CINEMETA_IMAGE_ORIGIN = 'https://live.metahub.space'

export const IMDB_SUGGEST_ORIGIN = 'https://v3.sg.media-imdb.com'
export const IMDB_WEB_ORIGIN = 'https://www.imdb.com'
export const IMDB_IMAGE_ORIGINS = Object.freeze([
  'https://m.media-amazon.com',
  'https://images-na.ssl-images-amazon.com',
] as const)

export const TVMAZE_API_ORIGIN = 'https://api.tvmaze.com'
export const TVMAZE_WEB_ORIGIN = 'https://www.tvmaze.com'
export const TVMAZE_IMAGE_ORIGIN = 'https://static.tvmaze.com'

export const BANGUMI_API_ORIGIN = 'https://api.bgm.tv'
export const BANGUMI_WEB_ORIGIN = 'https://bgm.tv'
export const BANGUMI_IMAGE_ORIGIN = 'https://lain.bgm.tv'

export const ANILIST_API_ORIGIN = 'https://graphql.anilist.co'
export const ANILIST_WEB_ORIGIN = 'https://anilist.co'
export const ANILIST_IMAGE_ORIGIN = 'https://s4.anilist.co'

const JAVBUS_SAMPLE_IMAGE_ORIGIN = 'https://pics.dmm.co.jp'
export const JAVDB_AVATAR_ORIGIN = 'https://c0.jdbstatic.com'
export const JAVDB_IMAGE_ORIGINS = Object.freeze([
  'https://c0.jdbstatic.com',
  'https://c1.jdbstatic.com',
  'https://c2.jdbstatic.com',
  'https://tp.jdbstatic.com',
] as const)

export type ScrapableMediaCategory = Exclude<MediaCategory, 'unknown'>
export type CategorySourceOrders = Record<ScrapableMediaCategory, MovieSourceId[]>
/** 四分类独立启用的在线来源；顺序始终与该分类的完整顺位（CategorySourceOrders）保持一致。 */
export type CategorySourceEnabled = Record<ScrapableMediaCategory, MovieSourceId[]>
export type CategorySourceEnablement = ReadonlySet<MovieSourceId> | Readonly<Partial<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>>

export const SCRAPABLE_MEDIA_CATEGORIES: readonly ScrapableMediaCategory[] = Object.freeze([
  'movie',
  'tv_episode',
  'anime',
  'jav_code',
] as const)

export const MEDIA_CATEGORY_LABELS: Readonly<Record<ScrapableMediaCategory, string>> = Object.freeze({
  movie: '电影',
  tv_episode: '剧集',
  anime: '动画',
  jav_code: '番号',
})

/**
 * 四分类默认完整顺位表（严格对齐设计规范第 6 节）：
 * 每组包含该分类适用的全部来源（含默认关闭的需密钥源），顺位即实际调度执行契约。
 */
export const DEFAULT_CATEGORY_SOURCE_ORDERS: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>> = Object.freeze({
  movie: Object.freeze(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'] as const),
  tv_episode: Object.freeze(['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'] as const),
  anime: Object.freeze(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'] as const),
  jav_code: Object.freeze(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'] as const),
})

/** 各分类默认首选来源（供默认顺序与兼容迁移参考）。 */
export const DEFAULT_CATEGORY_PRIMARY_SOURCE: Readonly<Record<ScrapableMediaCategory, MovieSourceId>> = Object.freeze({
  movie: 'Douban',
  tv_episode: 'Douban',
  anime: 'Bangumi',
  jav_code: 'JavDB',
})

export interface MovieSourceRegistryEntry {
  readonly id: MovieSourceId
  readonly name: string
  readonly description: string
  readonly recommended: boolean
  readonly categories: readonly MediaCategory[]
  readonly defaultOrigin: string
  readonly defaultEndpoint?: string
  readonly capabilities: readonly MovieSourceCapability[]
  readonly authType: MovieSourceAuthType
  readonly eagerInPlayer: boolean
  readonly defaultEnabledInGallery: boolean
  readonly imageReferer?: string
  /** 后台低优先级（P2/P3）最小请求间隔（毫秒）；未设置时复用前台最小间隔 */
  readonly backgroundMinIntervalMs?: number
  /** 命中后立即触发源级半开熔断的 HTTP 状态码 */
  readonly tripOnHttpStatuses: readonly number[]
  /** 跳过仅含纯中文且无英文/罗马音副标题的查询 */
  readonly skipPureCjkTitle?: boolean
}

const DEFAULT_TRIP_HTTP_STATUSES = Object.freeze([418, 429] as const)
const STRICT_TRIP_HTTP_STATUSES = Object.freeze([403, 418, 429] as const)
const REDIRECT_TRIP_HTTP_STATUSES = Object.freeze([403, 418, 429, 302] as const)

/**
 * 统一数据源注册表（默认顺位严格对齐设计规范：免 Key 源全前置默认开启，需 Key 源排后默认关闭）。
 */
export const MOVIE_SOURCE_REGISTRY: readonly MovieSourceRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: 'JavDB',
    name: 'JavDB',
    description: '番号主力，支持详情与评论',
    recommended: true,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavDB,
    capabilities: Object.freeze(['code', 'comments'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
    backgroundMinIntervalMs: 1_500,
    tripOnHttpStatuses: STRICT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'JavBus',
    name: 'JavBus',
    description: '番号备选，支持自定义主站',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_JAV_ORIGINS.JavBus,
    capabilities: Object.freeze(['code'] as const),
    authType: 'none',
    eagerInPlayer: true,
    defaultEnabledInGallery: true,
    backgroundMinIntervalMs: 1_200,
    tripOnHttpStatuses: REDIRECT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'AVBase',
    name: 'AVBase',
    description: '按番号查找作品，补充其他来源未收录的影片',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: AVBASE_ORIGIN,
    capabilities: Object.freeze(['code'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    backgroundMinIntervalMs: 1_500,
    tripOnHttpStatuses: STRICT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'LibreDMM',
    name: 'LibreDMM',
    description: '按番号获取 FANZA 数字版资料，按需查询',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: LIBREDMM_ORIGIN,
    capabilities: Object.freeze(['code'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
    tripOnHttpStatuses: STRICT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'Douban',
    name: '豆瓣',
    description: '常规电影、剧集与动画主力',
    recommended: true,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: DOUBAN_REXXAR_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    imageReferer: DOUBAN_IMAGE_REFERER,
    backgroundMinIntervalMs: 800,
    tripOnHttpStatuses: REDIRECT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'JustWatch',
    name: 'JustWatch',
    description: '常规电影、剧集极速主力，含双评分与背景图',
    recommended: true,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: JUSTWATCH_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    tripOnHttpStatuses: STRICT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'Cinemeta',
    name: 'Cinemeta',
    description: '欧美电影与剧集免密钥主力，含简介、评分与分集',
    recommended: true,
    categories: Object.freeze(['movie', 'tv_episode'] as const),
    defaultOrigin: CINEMETA_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    backgroundMinIntervalMs: 25,
    tripOnHttpStatuses: STRICT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'IMDb',
    name: 'IMDb',
    description: '常规电影、剧集轻量兜底',
    recommended: false,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: IMDB_SUGGEST_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'titleYear', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'TVmaze',
    name: 'TVmaze',
    description: '欧美剧集免密钥补充',
    recommended: false,
    categories: Object.freeze(['tv_episode'] as const),
    defaultOrigin: TVMAZE_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'Bangumi',
    name: 'Bangumi',
    description: '动画优先，兼作影视中文兜底',
    recommended: true,
    categories: Object.freeze(['anime', 'movie', 'tv_episode'] as const),
    defaultOrigin: BANGUMI_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'anime', 'tv'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'AniList',
    name: 'AniList',
    description: '英文与罗马音动画补充',
    recommended: false,
    categories: Object.freeze(['anime'] as const),
    defaultOrigin: ANILIST_API_ORIGIN,
    capabilities: Object.freeze(['mediaQuery', 'anime'] as const),
    authType: 'none',
    eagerInPlayer: false,
    defaultEnabledInGallery: true,
    backgroundMinIntervalMs: 700,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
    skipPureCjkTitle: true,
  }),
  Object.freeze({
    id: 'TMDB',
    name: 'TMDB',
    description: '电影与剧集（需自配 Token）',
    recommended: false,
    categories: Object.freeze(['movie', 'tv_episode', 'anime'] as const),
    defaultOrigin: TMDB_API_ORIGIN,
    capabilities: Object.freeze(['tmdbId', 'titleYear', 'mediaQuery', 'tv'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'StashDB',
    name: 'StashDB',
    description: '番号与指纹查询（需自配 API Key）',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: DEFAULT_STASHDB_ORIGIN,
    defaultEndpoint: DEFAULT_STASHDB_ENDPOINT,
    capabilities: Object.freeze(['code', 'oshash'] as const),
    authType: 'apiKey',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
  Object.freeze({
    id: 'ThePornDB',
    name: 'ThePornDB',
    description: '番号与指纹查询（需自配 Token）',
    recommended: false,
    categories: Object.freeze(['jav_code'] as const),
    defaultOrigin: THE_PORN_DB_API_ORIGIN,
    capabilities: Object.freeze(['code', 'oshash'] as const),
    authType: 'bearerToken',
    eagerInPlayer: false,
    defaultEnabledInGallery: false,
    tripOnHttpStatuses: DEFAULT_TRIP_HTTP_STATUSES,
  }),
])

export const DEFAULT_MOVIE_SOURCE_ORDER: readonly MovieSourceId[] = Object.freeze(
  MOVIE_SOURCE_REGISTRY.map(entry => entry.id),
)

export const DEFAULT_KEY_FREE_MOVIE_SOURCES: readonly MovieSourceId[] = Object.freeze(
  MOVIE_SOURCE_REGISTRY.filter(entry => entry.authType === 'none' && entry.defaultEnabledInGallery).map(entry => entry.id),
)

const REGISTRY_MAP = new Map<MovieSourceId, MovieSourceRegistryEntry>(
  MOVIE_SOURCE_REGISTRY.map(entry => [entry.id, entry]),
)

export function isMovieSourceId(value: unknown): value is MovieSourceId {
  return typeof value === 'string' && REGISTRY_MAP.has(value as MovieSourceId)
}

const PURE_CJK_TITLE_RE = /^[\u4E00-\u9FFF\s\d·：:《》\-—–_()（）[\]【】]+$/

export function getMovieSourceMeta(id: MovieSourceId): MovieSourceRegistryEntry {
  return REGISTRY_MAP.get(id)!
}

/** 依据注册表声明的过滤策略判断该数据源是否应跳过当前标题查询（如纯中文无副标题跳过 AniList）。 */
export function shouldSkipSourceForTitle(
  id: MovieSourceId,
  title?: string,
  altTitle?: string,
): boolean {
  if (!getMovieSourceMeta(id).skipPureCjkTitle)
    return false
  const trimmedTitle = title?.trim()
  if (!trimmedTitle)
    return false
  const trimmedAlt = altTitle?.trim()
  if (trimmedAlt && !PURE_CJK_TITLE_RE.test(trimmedAlt))
    return false
  return PURE_CJK_TITLE_RE.test(trimmedTitle)
}

export function isSourceSupportedForCategory(id: MovieSourceId, category: MediaCategory): boolean {
  if (category === 'unknown')
    return false
  return getMovieSourceMeta(id).categories.includes(category)
}

export function filterSourcesForCategory(ids: readonly MovieSourceId[], category: MediaCategory): MovieSourceId[] {
  if (category === 'unknown')
    return []
  return ids.filter(id => isSourceSupportedForCategory(id, category))
}

export function normalizeMovieSourceOrder(order: readonly unknown[]): MovieSourceId[] {
  const valid = order.filter(isMovieSourceId)
  return [...new Set([...valid, ...DEFAULT_MOVIE_SOURCE_ORDER])]
}

export function createDefaultCategorySourceOrders(): CategorySourceOrders {
  return {
    movie: [...DEFAULT_CATEGORY_SOURCE_ORDERS.movie],
    tv_episode: [...DEFAULT_CATEGORY_SOURCE_ORDERS.tv_episode],
    anime: [...DEFAULT_CATEGORY_SOURCE_ORDERS.anime],
    jav_code: [...DEFAULT_CATEGORY_SOURCE_ORDERS.jav_code],
  }
}

export function normalizeCategorySourceOrder(
  category: ScrapableMediaCategory,
  order: readonly unknown[] | undefined,
): MovieSourceId[] {
  const allowed = DEFAULT_CATEGORY_SOURCE_ORDERS[category]
  const allowedSet = new Set<MovieSourceId>(allowed)
  const valid = (order ?? []).filter((item): item is MovieSourceId => isMovieSourceId(item) && allowedSet.has(item))
  return [...new Set([...valid, ...allowed])]
}

export function normalizeCategorySourceOrders(
  input?: Partial<Record<ScrapableMediaCategory, readonly unknown[]>>,
): CategorySourceOrders {
  return {
    movie: normalizeCategorySourceOrder('movie', input?.movie),
    tv_episode: normalizeCategorySourceOrder('tv_episode', input?.tv_episode),
    anime: normalizeCategorySourceOrder('anime', input?.anime),
    jav_code: normalizeCategorySourceOrder('jav_code', input?.jav_code),
  }
}

/**
 * 归一化四分类启用来源：只保留该分类适用的合法来源、去重，并按该分类完整顺位排序。
 * 传入 orders 时允许来源以自定义顺序出现在启用列表中；最终仍按 orders 规范化。
 */
export function normalizeCategorySourceEnabled(
  input?: Partial<Record<ScrapableMediaCategory, readonly unknown[]>>,
  orders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>> = DEFAULT_CATEGORY_SOURCE_ORDERS,
): CategorySourceEnabled {
  return {
    movie: normalizeCategoryEnabledFor('movie', input?.movie, orders.movie),
    tv_episode: normalizeCategoryEnabledFor('tv_episode', input?.tv_episode, orders.tv_episode),
    anime: normalizeCategoryEnabledFor('anime', input?.anime, orders.anime),
    jav_code: normalizeCategoryEnabledFor('jav_code', input?.jav_code, orders.jav_code),
  }
}

function normalizeCategoryEnabledFor(
  category: ScrapableMediaCategory,
  input: readonly unknown[] | undefined,
  order: readonly MovieSourceId[],
): MovieSourceId[] {
  const allowed = new Set<MovieSourceId>(DEFAULT_CATEGORY_SOURCE_ORDERS[category])
  const requested = new Set<MovieSourceId>(
    (input ?? []).filter((item): item is MovieSourceId => isMovieSourceId(item) && allowed.has(item)),
  )
  const normalizedOrder = normalizeCategorySourceOrder(category, order)
  return normalizedOrder.filter(id => requested.has(id))
}

/** 由全局启用来源集合派生四分类独立启用列表（用于旧数据迁移与旧调用兼容）。 */
export function createCategorySourceEnabledFromIds(
  orders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>,
  enabledIds: Iterable<MovieSourceId>,
): CategorySourceEnabled {
  const ids = [...enabledIds]
  return normalizeCategorySourceEnabled(
    {
      movie: ids,
      tv_episode: ids,
      anime: ids,
      jav_code: ids,
    },
    orders,
  )
}

export function areCategorySourceOrdersDefault(
  orders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>,
): boolean {
  return SCRAPABLE_MEDIA_CATEGORIES.every((category) => {
    const current = orders[category]
    const fallback = DEFAULT_CATEGORY_SOURCE_ORDERS[category]
    return current.length === fallback.length && current.every((id, index) => id === fallback[index])
  })
}

const LEGACY_V1_DEFAULT_PREFIXES: readonly (readonly MovieSourceId[])[] = [
  ['JavBus', 'JavDB', 'StashDB', 'ThePornDB', 'TMDB'],
  ['JavBus', 'JavDB', 'TMDB', 'StashDB', 'ThePornDB'],
  ['JavDB', 'JavBus', 'StashDB', 'ThePornDB', 'TMDB'],
  ['JavDB', 'JavBus', 'TMDB', 'StashDB', 'ThePornDB'],
]

const LEGACY_M1_APPENDED_TAIL: readonly MovieSourceId[] = ['Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']

function isKnownHistoricalDefaultOrder(order: readonly MovieSourceId[]): boolean {
  if (!order.length)
    return true
  if (order.length === DEFAULT_MOVIE_SOURCE_ORDER.length && order.every((id, i) => id === DEFAULT_MOVIE_SOURCE_ORDER[i]))
    return true
  for (const prefix of LEGACY_V1_DEFAULT_PREFIXES) {
    if (order.length === prefix.length && order.every((id, i) => id === prefix[i]))
      return true
    const combined = [...prefix, ...LEGACY_M1_APPENDED_TAIL]
    if (order.length === combined.length && order.every((id, i) => id === combined[i]))
      return true
  }
  return false
}

/**
 * 将历史全局单数组顺位迁移为四分类独立顺序：
 * - 可识别的历史默认序列或旧版升级自动追加序列，直接采用新版四分类默认顺序；
 * - 显式自定义顺序按各组适用集合投影，缺项按该组默认位置插入，不颠倒已有自定义项的相对次序。
 */
export function migrateLegacySourceOrderToCategoryOrders(
  legacyOrder: readonly unknown[] | undefined,
  options: { preserveExplicit?: boolean } = {},
): CategorySourceOrders {
  const cleaned = [...new Set((legacyOrder ?? []).filter(isMovieSourceId))]
  if (!cleaned.length || (!options.preserveExplicit && isKnownHistoricalDefaultOrder(cleaned)))
    return createDefaultCategorySourceOrders()

  const result = createDefaultCategorySourceOrders()
  for (const category of SCRAPABLE_MEDIA_CATEGORIES) {
    const defaults = DEFAULT_CATEGORY_SOURCE_ORDERS[category]
    const allowedSet = new Set<MovieSourceId>(defaults)
    const present = cleaned.filter(id => allowedSet.has(id))
    if (!present.length) {
      result[category] = [...defaults]
      continue
    }
    const presentSet = new Set<MovieSourceId>(present)
    if (present.length === 1 && cleaned[0] === present[0]) {
      result[category] = normalizeCategorySourceOrder(category, [...present, ...defaults])
      continue
    }
    const merged: MovieSourceId[] = []
    let presentCursor = 0
    for (const id of defaults) {
      if (presentSet.has(id)) {
        merged.push(present[presentCursor++]!)
      }
      else {
        merged.push(id)
      }
    }
    result[category] = normalizeCategorySourceOrder(category, merged)
  }
  return result
}

/** 将四分类顺序派生为扁平顺序（仅用于向后兼容旧只读调用方）。 */
export function flattenCategorySourceOrders(
  orders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>,
): MovieSourceId[] {
  return normalizeMovieSourceOrder([
    ...orders.jav_code,
    ...orders.movie,
    ...orders.tv_episode,
    ...orders.anime,
  ])
}

/**
 * 重排指定分类中的启用项顺序，同时保留未启用项的记忆位置：
 * 例如电影组完整顺位为 [Douban, JustWatch(关), IMDb, Bangumi, TMDB(关)]，
 * 把 IMDb 移到首位后，启用项变为 [IMDb, Douban, Bangumi]，
 * 完整顺位中 JustWatch 仍记忆在第 2 位，重开即插回得到 [IMDb, JustWatch, Douban, Bangumi]。
 */
export function reorderCategoryEnabledSources(
  fullOrder: readonly MovieSourceId[],
  enabledIds: ReadonlySet<MovieSourceId>,
  nextEnabledOrder: readonly MovieSourceId[],
): MovieSourceId[] {
  const queue = [...nextEnabledOrder]
  const result: MovieSourceId[] = []
  for (const id of fullOrder) {
    if (enabledIds.has(id)) {
      const next = queue.shift()
      if (next)
        result.push(next)
    }
    else {
      result.push(id)
    }
  }
  for (const rest of queue) {
    if (!result.includes(rest))
      result.push(rest)
  }
  return result
}

export function getEffectiveCategorySources(
  category: ScrapableMediaCategory,
  orders: Readonly<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>,
  enabled: CategorySourceEnablement,
): MovieSourceId[] {
  const enabledIds = enabled instanceof Set
    ? enabled
    : new Set<MovieSourceId>((enabled as Readonly<Partial<Record<ScrapableMediaCategory, readonly MovieSourceId[]>>>)[category] ?? [])
  return normalizeCategorySourceOrder(category, orders[category]).filter(id => enabledIds.has(id))
}

export function normalizeOrigin(input: unknown): string | undefined {
  if (typeof input !== 'string')
    return undefined

  const origin = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s\p{Cc}]+\/?$/iu.test(origin))
    return undefined

  try {
    return new URL(origin).origin
  }
  catch {
    return undefined
  }
}

export function normalizeStashDBEndpoint(input: string): string | undefined {
  const endpoint = input.trim()
  if (!/^https?:\/\/[^/?#\s\\]/i.test(endpoint))
    return undefined

  try {
    const url = new URL(endpoint)
    if (!url.username && !url.password)
      return url.href
  }
  catch {}
  return undefined
}

export function resolveSourceImageOrigins(id: MovieSourceId, origin: string): string[] {
  switch (id) {
    case 'JavBus':
      return [...new Set([origin, JAVBUS_SAMPLE_IMAGE_ORIGIN])]
    case 'JavDB':
      return [origin, ...JAVDB_IMAGE_ORIGINS]
    case 'AVBase':
      return [...AVBASE_IMAGE_ORIGINS]
    case 'LibreDMM':
      return [...LIBREDMM_IMAGE_ORIGINS]
    case 'Douban':
      return [...DOUBAN_IMAGE_ORIGINS]
    case 'JustWatch':
      return [JUSTWATCH_IMAGE_ORIGIN]
    case 'Cinemeta':
      return [CINEMETA_IMAGE_ORIGIN]
    case 'IMDb':
      return [...IMDB_IMAGE_ORIGINS]
    case 'TVmaze':
      return [TVMAZE_IMAGE_ORIGIN]
    case 'Bangumi':
      return [BANGUMI_IMAGE_ORIGIN]
    case 'AniList':
      return [ANILIST_IMAGE_ORIGIN]
    case 'StashDB':
      return origin === DEFAULT_STASHDB_ORIGIN ? [origin, STASHDB_CDN_ORIGIN] : [origin]
    case 'ThePornDB':
      return [...THE_PORN_DB_IMAGE_ORIGINS]
    case 'TMDB':
      return [TMDB_IMAGE_ORIGIN]
    default: {
      const _exhaustive: never = id
      return _exhaustive
    }
  }
}
