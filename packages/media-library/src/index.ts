/**
 * @115master/media-library
 *
 * 无 UI 4 表本地影库核心包（files / media_records / sync_state / settings）、
 * 解耦全速索引引擎、双机制轻量增量、P0–P3 抢占调度器与多标签页轻协调。
 */

export {
  createDefaultBroadcastPort,
  createDefaultLockPort,
  createLibraryCoordinator,
  getMediaLibraryChannelName,
  getMediaLibraryLockName,
} from './coordination.ts'
export type { LibraryCoordinator } from './coordination.ts'
export {
  createMediaLibraryEngine,
  DEFAULT_IDLE_SYNC_INTERVAL_MS,
  DEFAULT_OPEN_SYNC_MIN_INTERVAL_MS,
} from './engine.ts'
export {
  buildLibraryFileRow,
  createIndexEngine,
  DEFAULT_FULL_RESCAN_INTERVAL_MS,
  FULL_SCAN_PAGE_LIMIT,
  INCREMENTAL_WATERMARK_OVERLAP_SEC,
  LibraryIndexError,
} from './indexEngine.ts'
export type { IndexEngine, IndexEngineOptions, IndexScanCallbacks } from './indexEngine.ts'
export {
  computeMediaLibraryPercent,
  deriveMediaLibraryDisplayState,
} from './progress.ts'
export type { MediaLibraryDisplayState } from './progress.ts'
export {
  buildDedupeQueryKey,
  buildMediaKey,
  buildMediaRecordFromResult,
  extractExternalIds,
  isPersistableImageUrl,
  mediaRecordToNfoMovie,
  normalizeDedupeText,
  resolveMediaRecordType,
} from './recordBuilder.ts'
export {
  createScrapeScheduler,
  DEFAULT_BACKGROUND_DOUBAN_MIN_INTERVAL_MS,
  DEFAULT_BACKGROUND_TICK_DELAY_MS,
  DEFAULT_FOREGROUND_TIMEOUT_MS,
} from './scrapeScheduler.ts'
export type { ScrapeScheduler, ScrapeSchedulerOptions } from './scrapeScheduler.ts'
export {
  computeCountsFromFiles,
  createDefaultSettings,
  createLibraryStore,
  getMediaLibraryDbName,
  isSameScope,
  mergeIncomingFileRow,
  normalizeLibraryScope,
} from './store.ts'
export type { LibraryStore } from './store.ts'
export {
  MEDIA_LIBRARY_DB_PREFIX,
  MEDIA_LIBRARY_DB_VERSION,
  MEDIA_LIBRARY_SCHEMA_VERSION,
  STORE_FILES,
  STORE_MEDIA_RECORDS,
  STORE_SETTINGS,
  STORE_SYNC_STATE,
  toNumericScrapePriority,
} from './types.ts'
export type {
  AuditQuery,
  AuditQueryResult,
  AuditRow,
  DriveDirectoryEntry,
  DriveListVideosRequest,
  DriveVideoEntry,
  DriveVideoPage,
  ForegroundLookupResult,
  LibraryBroadcastMessage,
  LibraryBroadcastPort,
  LibraryClockPort,
  LibraryCounts,
  LibraryDrivePort,
  LibraryErrorInfo,
  LibraryErrorKind,
  LibraryFileRow,
  LibraryFileStatus,
  LibraryIndexedDBPort,
  LibraryIndexPhase,
  LibraryLockPort,
  LibraryPriority,
  LibraryScope,
  LibraryScopeFolder,
  LibraryScopeMode,
  LibraryScrapeOutcome,
  LibraryScrapePort,
  LibraryScrapeRequest,
  LibrarySettingRow,
  LibrarySourcePolicy,
  MediaExternalIds,
  MediaLibraryEngine,
  MediaLibraryEngineOptions,
  MediaLibrarySnapshot,
  MediaRecordActor,
  MediaRecordArtwork,
  MediaRecordPerson,
  MediaRecordRating,
  MediaRecordRow,
  MediaRecordStill,
  MediaRecordType,
  OfflineCompletedNotice,
  RecentMatchedItem,
  SyncStateRow,
} from './types.ts'
