import type { MediaCategory, ParsedMediaIdentity } from '@115master/movie-code'
import type {
  CategorySourceOrders,
  MovieSourceId,
  MovieSourceResult,
  ScrapableMediaCategory,
  ScrapePriority,
  SourceHealthSnapshot,
} from '@115master/movie-source'

export type LibraryPriority = 'P0' | 'P1' | 'P2' | 'P3'

export function toNumericScrapePriority(priority: LibraryPriority): ScrapePriority {
  if (priority === 'P0')
    return 0
  if (priority === 'P1')
    return 1
  if (priority === 'P2')
    return 2
  return 3
}

export const MEDIA_LIBRARY_DB_PREFIX = '115master_media_library_'
export const MEDIA_LIBRARY_DB_VERSION = 1
export const MEDIA_LIBRARY_SCHEMA_VERSION = 1

export const STORE_FILES = 'files'
export const STORE_MEDIA_RECORDS = 'media_records'
export const STORE_SYNC_STATE = 'sync_state'
export const STORE_SETTINGS = 'settings'

export type LibraryFileStatus = 'pending' | 'matched' | 'unmatched' | 'failed'
export type MediaRecordType = 'movie' | 'tv' | 'anime' | 'jav'
export type LibraryScopeMode = 'all' | 'folders'
export type LibraryIndexPhase = 'idle' | 'scanning_full' | 'syncing_incremental' | 'error'
export type LibraryErrorKind = 'network' | 'auth' | 'folder_unavailable' | 'unknown'

export interface LibraryScopeFolder {
  cid: string
  name: string
  /** 可选上级路径展示文本，用于区分同名目录 */
  path?: string
}

export interface LibraryScope {
  mode: LibraryScopeMode
  folders: LibraryScopeFolder[]
}

/** 表 1：files（115 视频清单 + 识别审计表） */
export interface LibraryFileRow {
  fid: string
  parentId: string
  pickCode: string
  fileName: string
  sizeBytes: number
  sha1?: string
  videoDurationSec?: number
  vdi?: number
  updatedAt: number
  qualityTags: string[]
  parsedIdentity: ParsedMediaIdentity
  mediaKey?: string
  dedupeQueryKey?: string
  season?: number
  episode?: number
  status: LibraryFileStatus
  matchedSource?: string
  elapsedMs?: number
  failureReason?: string
  scrapedAt?: number
  policyVersion?: number
  /** 运行中动态调序/重排标记：重试期间仍保留旧结果计数，队列收尾前百分比最高 99% */
  pendingRetry?: boolean
  scanEpoch: number
}

export interface MediaExternalIds {
  douban?: string
  imdb?: string
  tmdb?: string
  bangumi?: string
  javCode?: string
  stashdb?: string
  theporndb?: string
}

export interface MediaRecordRating {
  source: string
  score: number
  max: number
  votes?: number
}

export interface MediaRecordPerson {
  name: string
  url?: string
  avatarUrl?: string
}

export interface MediaRecordActor {
  name: string
  role?: string
  avatarUrl?: string
  url?: string
  order: number
  sex?: 0 | 1
}

export interface MediaRecordArtwork {
  url: string
  referer?: string
  source: string
}

export interface MediaRecordStill {
  url: string
  previewUrl?: string
  referer?: string
  source: string
}

/** 表 2：media_records（厚实、长期演进的影片实体表） */
export interface MediaRecordRow {
  mediaKey: string
  mediaType: MediaRecordType
  title: string
  originalTitle?: string
  aliases: string[]
  year?: number
  releaseDate?: string
  totalSeasons?: number
  totalEpisodes?: number
  ids: MediaExternalIds
  seriesKey?: string
  seriesName?: string
  genres: string[]
  tags: string[]
  countries: string[]
  languages: string[]
  contentRating?: string
  durationSec?: number
  ratings: MediaRecordRating[]
  primaryRating?: number
  studio?: string
  publisher?: string
  directors: MediaRecordPerson[]
  actors: MediaRecordActor[]
  actorNames: string[]
  poster?: MediaRecordArtwork
  backdrop?: MediaRecordArtwork
  stills: MediaRecordStill[]
  plot?: string
  sources: string[]
  detailUrl?: string
  schemaVersion: number
  scrapedAt: number
  updatedAt: number
  dedupeQueryKey?: string
}

/** 表 3：sync_state（增量水位线表） */
export interface SyncStateRow {
  scopeKey: string
  lastMaxTime: number
  lastFullScanAt?: number
  lastIncrementalAt?: number
  currentEpoch: number
  totalVideoCount: number
}

/** 表 4：settings（影库轻量配置表） */
export interface LibrarySettingRow {
  key: 'config'
  enabled: boolean
  backgroundPaused: boolean
  scopeMode: LibraryScopeMode
  folders: LibraryScopeFolder[]
  updatedAt: number
}

export interface LibraryCounts {
  totalFiles: number
  matched: number
  unmatched: number
  failed: number
  pending: number
  /** 已完成终态（matched + unmatched + failed）数量 */
  processed: number
  /** 动态调序待重试文件数（存在时进度保持构建中且整数百分比最多 99%） */
  pendingRetry: number
}

export interface LibraryErrorInfo {
  kind: LibraryErrorKind
  message: string
  /** 仅当 folder_unavailable 时携带不可用的目录 ID */
  unavailableFolderIds?: string[]
}

export interface MediaLibrarySnapshot {
  uid: string
  enabled: boolean
  backgroundPaused: boolean
  scope: LibraryScope
  indexPhase: LibraryIndexPhase
  /** 首轮目录总数是否已确定（false 时侧栏显示「扫描中」不猜百分比） */
  totalKnown: boolean
  counts: LibraryCounts
  /** 是否仍有待推进的后台匹配或调序重试任务 */
  hasPendingWork: boolean
  activeSources: SourceHealthSnapshot[]
  lastSyncAt?: number
  error?: LibraryErrorInfo
  policyVersion: number
  isLeader: boolean
}

export interface AuditQuery {
  status?: 'all' | LibraryFileStatus
  mediaType?: MediaCategory
  keyword?: string
  offset: number
  limit: number
}

export interface AuditRow {
  fid: string
  parentId: string
  fileName: string
  parsedIdentity: ParsedMediaIdentity
  status: LibraryFileStatus
  matchedTitle?: string
  matchedYear?: number
  matchedSource?: string
  ids?: MediaExternalIds
  elapsedMs?: number
  failureReason?: string
  scrapedAt?: number
  mediaKey?: string
}

export interface AuditQueryResult {
  rows: AuditRow[]
  total: number
  counts: LibraryCounts
}

export interface RecentMatchedItem {
  fid: string
  mediaKey: string
  title: string
  mediaType: MediaRecordType
  year?: number
  poster?: MediaRecordArtwork
  scrapedAt: number
}

export interface OfflineCompletedNotice {
  dirId: string
  taskHash?: string
}

/** 115 视频文件条目（由宿主 drive115 适配注入，零 SDK 耦合） */
export interface DriveVideoEntry {
  fid: string
  parentId: string
  pickCode: string
  fileName: string
  sizeBytes: number
  sha1?: string
  videoDurationSec?: number
  vdi?: number
  /** 115 文件时间 max(t, tu)，秒级时间戳 */
  updatedAt: number
}

export interface DriveVideoPage {
  items: DriveVideoEntry[]
  /** 115 接口返回的列表总数（若已知） */
  totalCount?: number
  /** 若服务端明确返回目录不存在等异常，直接抛错或标记 */
  hasMore?: boolean
}

export interface DriveListVideosRequest {
  cid: string
  offset: number
  limit: number
  order?: 'user_ptime' | 'user_utime' | 'file_name'
  asc?: 0 | 1
  /** 0 = 递归全范围/子树；1 = 仅当前目录 */
  cur?: 0 | 1
  signal: AbortSignal
}

export interface DriveDirectoryEntry {
  cid: string
  parentId: string
  name: string
}

export interface LibraryDrivePort {
  /** 拉取视频文件页（全盘 cid='0', cur=0, type=4, show_dir=0, limit=1150） */
  listVideos: (req: DriveListVideosRequest) => Promise<DriveVideoPage>
  /** 拉取指定目录下的直接子目录列表（用于选定目录递归兜底或目录校验） */
  listSubfolders?: (cid: string, signal: AbortSignal) => Promise<DriveDirectoryEntry[]>
  /** 查询目录名称与祖先路径（仅对无剧名剧集按 parentId 聚合轻量补查，及校验所选目录可用性） */
  getFolderInfo?: (cid: string, signal: AbortSignal) => Promise<{
    cid: string
    name: string
    parentId?: string
    parentNames?: string[]
    available: boolean
  } | undefined>
}

export interface LibrarySourcePolicy {
  version: number
  nfoEnabled: boolean
  enabledSources: readonly MovieSourceId[]
  categoryOrders: Readonly<CategorySourceOrders>
}

export interface LibraryScrapeRequest {
  file: LibraryFileRow
  priority: LibraryPriority
  policy: LibrarySourcePolicy
  parentDirNames?: readonly string[]
  /** 是否允许后台保守限流（P3 豆瓣并发=1、最小间隔 ≥ 1.5s） */
  backgroundConservative: boolean
  signal: AbortSignal
}

export type LibraryScrapeOutcome
  = | {
    status: 'matched'
    result: MovieSourceResult
    mediaKey?: string
    matchedSource: string
    elapsedMs: number
  }
  | {
    status: 'unmatched'
    matchedSource?: string
    failureReason?: string
    elapsedMs: number
  }
  | {
    status: 'failed'
    matchedSource?: string
    failureReason: string
    retryAt?: number
    /** 所有候选源均处于熔断冷却态（后台 P2/P3 自动休眠至 retryAt，不空转也不误标失败） */
    allSourcesCooldown?: boolean
    elapsedMs: number
  }

export interface LibraryScrapePort {
  scrape: (req: LibraryScrapeRequest) => Promise<LibraryScrapeOutcome>
  getSourceHealth?: () => SourceHealthSnapshot[]
}

export interface LibraryClockPort {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

export interface LibraryLockPort {
  /**
   * 尝试获取同一账号的后台单写锁。
   * 拿到锁后执行 `task(releaseSignal)`，并在失去锁或返回时释放。
   * 若无原生 navigator.locks 环境则默认直通执行。
   */
  acquireLeader?: (
    name: string,
    signal: AbortSignal,
    onGranted: (leaderSignal: AbortSignal) => Promise<void> | void,
  ) => () => void
}

export interface LibraryBroadcastMessage {
  type: 'record-updated' | 'state-changed' | 'policy-updated' | 'cleared'
  uid: string
  senderId: string
  fid?: string
  mediaKey?: string
  policyVersion?: number
}

export interface LibraryBroadcastPort {
  postMessage: (message: LibraryBroadcastMessage) => void
  subscribe: (listener: (message: LibraryBroadcastMessage) => void) => () => void
  close: () => void
}

export interface LibraryIndexedDBPort {
  indexedDB: IDBFactory
  IDBKeyRange?: typeof IDBKeyRange
}

export interface MediaLibraryEngineOptions {
  uid: string
  drive: LibraryDrivePort
  scraper: LibraryScrapePort
  initialPolicy: LibrarySourcePolicy
  storage?: LibraryIndexedDBPort
  clock?: LibraryClockPort
  locks?: LibraryLockPort
  broadcast?: LibraryBroadcastPort
  /** 后台 P3 豆瓣最小请求间隔（默认 1500ms） */
  backgroundDoubanMinIntervalMs?: number
  /** 后台 P2/P3 通用最小调度间隔（默认 150ms） */
  backgroundTickDelayMs?: number
  /** 前台 P0/P1 硬超时上限（默认 5000ms） */
  foregroundTimeoutMs?: number
  /** 24 小时全量巡检间隔（默认 24 * 60 * 60 * 1000） */
  fullRescanIntervalMs?: number
  /** 打开 Space 自动增量最小间隔（默认 2 * 60 * 1000） */
  openSyncMinIntervalMs?: number
  /** 页面前台空闲周期增量间隔（默认 20 * 60 * 1000） */
  idleSyncIntervalMs?: number
}

export interface ForegroundLookupResult {
  hit: 'local' | 'scraped' | 'unmatched' | 'failed'
  file?: LibraryFileRow
  record?: MediaRecordRow
  elapsedMs: number
  failureReason?: string
}

export interface MediaLibraryEngine {
  readonly uid: string
  init: () => Promise<MediaLibrarySnapshot>
  getSnapshot: () => MediaLibrarySnapshot
  subscribe: (listener: (snapshot: MediaLibrarySnapshot) => void) => () => void
  /** 订阅单条媒体记录更新（含跨标签页 record-updated 广播） */
  onRecordUpdated: (listener: (event: { fid?: string, mediaKey?: string }) => void) => () => void

  /** 标准面板动作 */
  enable: (scope?: LibraryScope) => Promise<void>
  disable: () => Promise<void>
  updateScope: (scope: LibraryScope) => Promise<void>
  pauseBackground: () => Promise<void>
  resumeBackground: () => Promise<void>
  triggerIncrementalSync: (options?: { force?: boolean, reason?: 'open' | 'idle' | 'manual' }) => Promise<void>
  retryItems: (fids: readonly string[]) => Promise<void>
  retryAllFailed: () => Promise<void>
  clearLibraryData: () => Promise<void>

  /** 增量与动态策略 */
  notifyOfflineCompleted: (notice: OfflineCompletedNotice) => Promise<number>
  updateSourcePolicy: (policy: LibrarySourcePolicy, affectedCategories?: readonly ScrapableMediaCategory[]) => Promise<void>

  /** 消费端查询与前台抢占（Space 长廊 / 播放页） */
  getLocalRecordForFile: (fid: string) => Promise<{ file?: LibraryFileRow, record?: MediaRecordRow }>
  requestForeground: (
    entry: DriveVideoEntry,
    priority?: Extract<LibraryPriority, 'P0' | 'P1'>,
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ) => Promise<ForegroundLookupResult>

  /** 错漏查看与最近匹配 */
  queryAudit: (query: AuditQuery) => Promise<AuditQueryResult>
  getRecentMatched: (limit?: number) => Promise<RecentMatchedItem[]>

  /** 生命周期与切号隔离 */
  dispose: () => void
}
