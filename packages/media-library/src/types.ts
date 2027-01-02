import type { FileIndexReader, FileUid, IndexedEntry, LeaderGuardPort, SourceId } from '@115master/file-index'
import type { MediaCategory, ParsedMediaIdentity } from '@115master/movie-code'
import type {
  LibreDmmWorkReference,
  MovieCollection,
  MovieSourceEntry,
  ScrapableMediaCategory,
  ScrapePolicy,
  ScrapePriority,
  ScraperEngine,
  SourceHealthSnapshot,
} from '@115master/movie-source'

export const MEDIA_LIBRARY_SCHEMA_VERSION = 2

export const DEFAULT_MISSING_GRACE_MS = 7 * 24 * 60 * 60 * 1000
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000
export const DEFAULT_GC_INTERVAL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_FILE_BACKOFF_SCHEDULE_MS: readonly number[] = Object.freeze([
  5 * 60 * 1000,
  30 * 60 * 1000,
  2 * 60 * 60 * 1000,
  12 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
])
export const DEFAULT_MAX_AUTO_RETRIES = DEFAULT_FILE_BACKOFF_SCHEDULE_MS.length

export type MediaKey = string & { readonly __brand: 'MediaKey' }

export function createMediaKey(raw: string): MediaKey {
  const trimmed = raw.trim()
  if (!trimmed)
    throw new Error('MediaKey must not be empty.')
  return trimmed as MediaKey
}

export type MatchStatus = 'pending' | 'matched' | 'unmatched' | 'failed'
export type PresenceStatus = 'present' | 'missing'
export type MediaRecordType = 'movie' | 'tv' | 'anime' | 'jav'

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
  libreDmm?: LibreDmmWorkReference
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

export interface MediaStreamInfo {
  durationSec?: number
  width?: number
  height?: number
  videoCodec?: string
  audioCodec?: string
  bitrateBps?: number
  container?: string
}

export interface DerivedFileCache {
  oshash?: {
    value: string
    sizeBytes: number
    modifiedAtMs: number
  }
  stream?: {
    info: MediaStreamInfo
    sizeBytes: number
    modifiedAtMs: number
  }
}

/**
 * 独立于 bindings 的手工纠错单真相源，存于 manual_overrides 表。
 */
export type ManualOverride
  = | {
    mode: 'pinned_media'
    mediaKey: MediaKey
    lockedAtMs: number
    note?: string
  }
  | {
    mode: 'custom_query'
    externalIds?: Partial<MediaExternalIds>
    customTitle?: string
    customYear?: number
    lockedAtMs: number
    note?: string
  }
  | {
    mode: 'ignored'
    lockedAtMs: number
    note?: string
  }

export interface ManualOverrideRow {
  fileUid: FileUid
  sourceId: SourceId
  override: ManualOverride
}

export type BindingFileSnapshot = Pick<
  IndexedEntry,
  'name' | 'parentNativeId' | 'path' | 'sizeBytes' | 'modifiedAtMs' | 'contentHash'
>

/** 表 1：bindings（按 fileUid 的媒体绑定、识别结果、匹配状态与派生缓存） */
export interface MediaBinding {
  fileUid: FileUid
  sourceId: SourceId
  fileSnapshot: BindingFileSnapshot
  presence: PresenceStatus
  missingAtMs?: number
  parsedIdentity: ParsedMediaIdentity
  qualityTags: string[]
  season?: number
  episode?: number
  edition?: string
  partIndex?: number
  status: MatchStatus
  mediaKey?: MediaKey
  dedupeQueryKey?: string
  matchedSource?: string
  elapsedMs?: number
  contentChangedWarning?: boolean
  derived?: DerivedFileCache
  policyVersion: number
  pendingRetry?: boolean
  retryCount: number
  matchCandidates?: MediaRecordRow[]
  waitingForSource?: boolean
  sourceWaitAttempts?: number
  retryNotBeforeMs?: number
  failureReason?: string
  scrapedAtMs?: number
  updatedAtMs: number
}

// 题材和标签重刮时按值去重，逐项记录才能在下一次合并时移除已被替换的贡献。
export type MediaRecordField = 'title' | 'originalTitle' | 'year' | 'releaseDate' | 'durationSec'
  | 'plot' | 'directors' | 'actors' | 'studio' | 'publisher' | 'seriesName' | 'primaryRating' | 'javCode'
  | 'poster' | 'backdrop' | 'stills' | `genres:${number}` | `tags:${number}`

export interface MediaRecordSource extends MovieSourceEntry {
  fields: MediaRecordField[]
}

/** 表 3：records（按 mediaKey 聚合的影片元数据实体，支持两阶段孤儿 GC） */
export interface MediaRecordRow {
  mediaKey: MediaKey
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
  collection?: MovieCollection
  genres: string[]
  tags: string[]
  countries: string[]
  languages: string[]
  contentRating?: string
  durationSec?: number
  ratings: MediaRecordRating[]
  libreDmm?: LibreDmmWorkReference
  primaryRating?: number
  /** 主评分的具名评分站点，可能与提供影片资料的站点不同。 */
  primaryRatingSource?: string
  /** 当前解析器已读取过 JavDB 详情，避免没有评分的作品反复补查。 */
  javDbRatingChecked?: boolean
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
  fieldSources?: MediaRecordSource[]
  detailUrl?: string
  schemaVersion: number
  scrapedAtMs: number
  /** 最新一次主动取数完成的时间，用于拦住此前启动的自动刮削。 */
  refreshedAtMs?: number
  updatedAtMs: number
  dedupeQueryKey?: string
  /** 两阶段孤儿 GC 打标时间；重新被引用时清零，超过孤儿宽限期后物理删除 */
  unreferencedSinceMs?: number
}

/** 表 4：cursors（按 sourceId 记录索引消费水位线与 storeIncarnation） */
export interface IndexCursorRow {
  sourceId: SourceId
  storeIncarnation: string
  lastSeq: number
  updatedAtMs?: number
}

/** 表 5：settings（影库运行态轻量配置） */
export interface MediaLibrarySettingsRow {
  key: 'config'
  enabled: boolean
  backgroundPaused: boolean
  policyVersion: number
  updatedAtMs: number
  /** 上次自动/手动 GC 完成时间；用于主标签页节流调用 runGc */
  lastGcAtMs?: number
  /** 上次 GC 的结果摘要，供界面展示清理结果 */
  lastGcResult?: GcResult
}

/** 按来源注入的可选扩展能力端口（侧车读取、OSHASH、媒体流探测） */
export interface FileCapabilitiesPort {
  sidecar?: {
    readBytes: (entry: IndexedEntry, maxBytes: number, signal: AbortSignal) => Promise<Uint8Array | null>
  }
  oshash?: {
    computeOshash: (entry: IndexedEntry, signal: AbortSignal) => Promise<string | null>
  }
  probe?: {
    probe: (entry: IndexedEntry, signal: AbortSignal) => Promise<MediaStreamInfo | null>
  }
}

export interface LibraryClockPort {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

export interface LibraryCounts {
  totalFiles: number
  presentFiles: number
  missingFiles: number
  matched: number
  unmatched: number
  failed: number
  pending: number
  /** 已完成终态（matched + unmatched + failed）的在库文件数量 */
  processed: number
  /** 动态重排或侧车触发的待重刮文件数 */
  pendingRetry: number
  /** 已排程自动重试（退避失败或全源冷却）的在库文件数，不含 pendingRetry */
  retrying: number
  /** 已排队的失败重试，与退避中的 retrying 互斥。 */
  queuedFailed?: number
  /** 未匹配中已手动忽略的数量。 */
  ignored?: number
}

export interface LibraryErrorInfo {
  message: string
}

export interface MediaLibrarySnapshot {
  enabled: boolean
  backgroundPaused: boolean
  syncing: boolean
  totalKnown: boolean
  /** 一轮完整索引对齐后冻结的匹配进度分母；缺省回退 counts.presentFiles */
  progressTotal?: number
  counts: LibraryCounts
  hasPendingWork: boolean
  activeSources: SourceHealthSnapshot[]
  lastSyncAtMs?: number
  error?: LibraryErrorInfo
  policyVersion: number
  isLeader: boolean
  /** 上次 GC 完成时间与结果摘要 */
  lastGcAtMs?: number
  lastGcResult?: GcResult
}

export interface AuditQuery {
  sourceId?: SourceId
  status?: 'all' | MatchStatus
  queue?: 'issues' | 'manual' | 'automatic'
  presence?: 'all' | PresenceStatus
  mediaType?: MediaCategory
  keyword?: string
  contentChangedOnly?: boolean
  offset: number
  limit: number
}

export interface AuditRow {
  fileUid: FileUid
  sourceId: SourceId
  parentNativeId: string | null
  fileName: string
  path?: string
  presence: PresenceStatus
  parsedIdentity: ParsedMediaIdentity
  status: MatchStatus
  matchedTitle?: string
  matchedYear?: number
  matchedSource?: string
  ids?: MediaExternalIds
  elapsedMs?: number
  failureReason?: string
  scrapedAtMs?: number
  mediaKey?: MediaKey
  edition?: string
  partIndex?: number
  contentChangedWarning?: boolean
  overrideMode?: ManualOverride['mode']
  retryCount: number
  waitingForSource?: boolean
  sourceWaitAttempts?: number
  retryNotBeforeMs?: number
  /** 已进入失败重试队列（等待重新匹配） */
  pendingRetry?: boolean
}

export interface AuditQueryResult {
  /** 当前查询所有页中可手动重试的失败数。 */
  retryableFailed?: number
  rows: AuditRow[]
  total: number
  counts: LibraryCounts
}

export interface RecentMatchedItem {
  fileUid: FileUid
  sourceId: SourceId
  mediaKey: MediaKey
  title: string
  mediaType: MediaRecordType
  year?: number
  poster?: MediaRecordArtwork
  scrapedAtMs: number
}

export interface MediaVersionItem {
  fileUid: FileUid
  sourceId: SourceId
  fileName: string
  path?: string
  sizeBytes: number
  presence: PresenceStatus
  qualityTags: string[]
  season?: number
  episode?: number
  edition?: string
  partIndex?: number
  matchedSource?: string
  contentChangedWarning?: boolean
}

export interface MediaVersionGroup {
  mediaKey: MediaKey
  record?: MediaRecordRow
  versions: MediaVersionItem[]
  totalCount: number
  presentCount: number
}

export interface GcResult {
  purgedBindings: number
  purgedOverrides: number
  markedOrphans: number
  purgedRecords: number
}

export type ReconcileReason = 'no_cursor' | 'incarnation_changed' | 'compaction_gap' | 'cursor_ahead'

export interface SyncFromIndexResult {
  sourceId: SourceId
  mode: 'incremental' | 'reconcile'
  reason?: ReconcileReason
  processedEvents: number
  added: number
  updated: number
  renamed: number
  moved: number
  replaced: number
  markedMissing: number
  restored: number
  sidecarRequeued: number
  headSeq: number
  storeIncarnation: string
}

export interface ForegroundLookupResult {
  hit: 'local' | 'scraped' | 'unmatched' | 'failed'
  binding?: MediaBinding
  record?: MediaRecordRow
  elapsedMs: number
  failureReason?: string
  allSourcesCooldown?: boolean
  retryAfterMs?: number
  onlineCompleted?: boolean
}

export interface MediaLibraryStore {
  getBinding: (fileUid: FileUid) => Promise<MediaBinding | undefined>
  getBindings: (fileUids: readonly FileUid[]) => Promise<MediaBinding[]>
  upsertBindings: (bindings: readonly MediaBinding[]) => Promise<void>
  deleteBindings: (fileUids: readonly FileUid[]) => Promise<void>
  listBindingUidsBySource: (sourceId: SourceId) => Promise<FileUid[]>
  listBindingsBySource: (sourceId: SourceId) => Promise<MediaBinding[]>
  listBindingsByMediaKey: (mediaKey: MediaKey) => Promise<MediaBinding[]>
  listAllBindings: () => Promise<MediaBinding[]>
  /** 仅返回在库且状态为 failed 的绑定 uid（重试全部失败项时避免反序列化整张表）。 */
  listFailedBindingUids?: () => Promise<FileUid[]>
  listPendingBindings: () => Promise<MediaBinding[]>
  /** 轻量读取已落盘的来源 ID 列表（用于引擎初始化，不反序列化整张 bindings 表）。 */
  listBindingSourceIds?: () => Promise<SourceId[]>

  getOverride: (fileUid: FileUid) => Promise<ManualOverride | undefined>
  /** 批量读取手工纠错记录；可选实现用于批量调度/愈合场景。 */
  getOverrides?: (fileUids: readonly FileUid[]) => Promise<Map<FileUid, ManualOverride>>
  listOverridesBySource: (sourceId: SourceId) => Promise<ManualOverrideRow[]>
  listAllOverrides: () => Promise<ManualOverrideRow[]>
  upsertOverride: (fileUid: FileUid, sourceId: SourceId, override: ManualOverride) => Promise<void>
  deleteOverride: (fileUid: FileUid) => Promise<void>
  migrateOverrideUid: (previousUid: FileUid, nextUid: FileUid, sourceId: SourceId) => Promise<boolean>

  getRecord: (mediaKey: MediaKey) => Promise<MediaRecordRow | undefined>
  findRecordByDedupeKey: (dedupeQueryKey: string) => Promise<MediaRecordRow | undefined>
  upsertRecord: (record: MediaRecordRow) => Promise<void>
  /** 单事务原子提交影片实体与关联绑定 */
  commitMatch: (record: MediaRecordRow, bindings: readonly MediaBinding[], scrapeStartedAtMs?: number) => Promise<MediaRecordRow | void>
  listAllRecords: () => Promise<MediaRecordRow[]>
  /** 按 dedupeQueryKey 前缀范围查找记录，替代缺年份兜底时扫全表 records。 */
  listRecordsByDedupeKeyPrefix?: (prefix: string) => Promise<MediaRecordRow[]>

  getCounts: (sourceId?: SourceId) => Promise<LibraryCounts>
  queryAudit: (query: AuditQuery) => Promise<AuditQueryResult>
  getRecentMatched: (limit?: number, sourceId?: SourceId) => Promise<RecentMatchedItem[]>

  gcMissingAndOrphans: (
    nowMs: number,
    missingGraceMs: number,
    orphanGraceMs: number,
  ) => Promise<GcResult>

  getCursor: (sourceId: SourceId) => Promise<IndexCursorRow | undefined>
  saveCursor: (cursor: IndexCursorRow) => Promise<void>
  deleteCursor: (sourceId: SourceId) => Promise<void>

  getSettings: () => Promise<MediaLibrarySettingsRow | undefined>
  saveSettings: (settings: MediaLibrarySettingsRow) => Promise<void>

  resetDerivedState: (options: { keepManualOverrides: boolean }) => Promise<void>
  close: () => Promise<void> | void
}

export interface MediaLibraryEngineOptions {
  indexReader: FileIndexReader
  store: MediaLibraryStore
  scraper: ScraperEngine
  initialPolicy: ScrapePolicy
  capabilitiesFor?: (sourceId: SourceId) => FileCapabilitiesPort | undefined
  resolveParentDirNames?: (
    sourceId: SourceId,
    parentNativeId: string,
    signal: AbortSignal,
  ) => Promise<readonly string[] | undefined>
  leaderGuard?: LeaderGuardPort
  leaderLockKey?: string
  clock?: LibraryClockPort
  /** 后台每条调度最小间隔（毫秒），默认 50 */
  backgroundTickDelayMs?: number
  /** 后台最大有界并发槽位数，默认 4 */
  maxBackgroundConcurrency?: number
  /** 前台 P0/P1 超时上限（毫秒），默认 5000 */
  foregroundTimeoutMs?: number
  /** 单文件瞬态失败阶梯退避表（毫秒），默认 [5m, 30m, 2h, 12h, 24h] */
  fileBackoffScheduleMs?: readonly number[]
  /** 单文件自动重试上限次数，默认 5 */
  getRetryLimit?: () => number
  canResumeSource?: () => boolean
  maxAutoRetries?: number
  /** 软删除保留宽限期（毫秒），默认 7 天 */
  missingGraceMs?: number
  /** 无引用影片记录保留宽限期（毫秒），默认 24 小时 */
  orphanGraceMs?: number
  /** 主标签页自动 GC 的最小间隔（毫秒），默认 24 小时 */
  gcIntervalMs?: number
  /** 每次增量读取事件页大小，默认 500 */
  syncBatchSize?: number
  /** 是否自动订阅 indexReader.onChanges 增量推送，默认 true */
  autoSyncOnChanges?: boolean
  /** dispose 时是否顺带关闭传入 store，默认 false */
  closeStoreOnDispose?: boolean
}

export interface MediaLibraryEngine {
  init: () => Promise<MediaLibrarySnapshot>
  getSnapshot: () => MediaLibrarySnapshot
  subscribe: (listener: (snapshot: MediaLibrarySnapshot) => void) => () => void
  onRecordUpdated: (listener: (event: { fileUid?: FileUid, mediaKey?: MediaKey }) => void) => () => void

  enable: () => Promise<void>
  disable: () => Promise<void>
  pauseBackground: () => Promise<void>
  resumeBackground: () => Promise<void>

  /** 从只读文件索引消费增量或自动集合对账，先幂等落盘绑定最后提交游标 */
  syncFromIndex: (sourceId: SourceId, options?: { signal?: AbortSignal, batchSize?: number }) => Promise<SyncFromIndexResult>
  /** 执行两阶段软删除与孤儿记录 GC */
  runGc: (nowMs?: number) => Promise<GcResult>
  /** 仅主标签页且距上次 GC 超过节流间隔时执行 GC */
  runGcIfDue: () => Promise<GcResult | undefined>
  /** 逻辑重建派生状态，默认保留 manual_overrides 与其锁定的 records 并零重扫重建绑定 */
  resetDerivedState: (options?: {
    keepManualOverrides?: boolean
    resyncSources?: readonly SourceId[]
    /** 是否在清空后立即按来源从文件索引重建；清空影库数据时传 false 只保留空库 */
    resync?: boolean
  }) => Promise<void>

  /** 手工纠错（独立 manual_overrides 表单真相源） */
  setManualOverride: (
    fileUid: FileUid,
    override: ManualOverride,
    options?: { record?: MediaRecordRow },
  ) => Promise<void>
  clearManualOverride: (fileUid: FileUid) => Promise<void>
  getManualOverride: (fileUid: FileUid) => Promise<ManualOverride | undefined>

  /** 重试与策略热更新 */
  retryItems: (fileUids: readonly FileUid[]) => Promise<number>
  retryAllFailed: () => Promise<number>
  updateSourcePolicy: (policy: ScrapePolicy, affectedCategories?: readonly ScrapableMediaCategory[]) => Promise<number>

  /** 前台查询与抢占（供长廊、播放页、桌面端媒体墙消费） */
  getLocalRecordForFile: (fileUid: FileUid) => Promise<{ binding?: MediaBinding, record?: MediaRecordRow }>
  requestForeground: (
    target: FileUid | IndexedEntry,
    priority?: Extract<ScrapePriority, 0 | 1>,
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ) => Promise<ForegroundLookupResult>

  /** 审计分页、最近匹配与多版本/分卷聚合视图 */
  queryAudit: (query: AuditQuery) => Promise<AuditQueryResult>
  getRecentMatched: (limit?: number, sourceId?: SourceId) => Promise<RecentMatchedItem[]>
  getMediaVersions: (mediaKey: MediaKey) => Promise<MediaVersionGroup>
  listVersionGroups: (options?: { sourceId?: SourceId, includeMissing?: boolean }) => Promise<MediaVersionGroup[]>
  dispose: () => void
}
