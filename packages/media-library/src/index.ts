/**
 * @115master/media-library
 *
 * 存储无关、来源无关、宿主无关的独立影库编排引擎。
 * 内置 MemoryMediaLibraryStore，另通过 ./idb 与 ./sqlite 子路径提供持久化存储适配器。
 */

export { createMediaLibraryEngine } from './engine.ts'
export { createMemoryMediaLibraryStore, MemoryMediaLibraryStore } from './memoryStore.ts'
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
export type { MediaRecordBuildInput } from './recordBuilder.ts'
export {
  createMediaScrapeScheduler,
  DEFAULT_BACKGROUND_TICK_DELAY_MS,
  DEFAULT_FOREGROUND_TIMEOUT_MS,
  findMatchingSidecarNfo,
} from './scheduler.ts'
export type { MediaScrapeScheduler, MediaScrapeSchedulerOptions } from './scheduler.ts'
export {
  createMediaKey,
  DEFAULT_FILE_BACKOFF_SCHEDULE_MS,
  DEFAULT_MAX_AUTO_RETRIES,
  DEFAULT_MISSING_GRACE_MS,
  DEFAULT_ORPHAN_GRACE_MS,
  MEDIA_LIBRARY_SCHEMA_VERSION,
} from './types.ts'
export type {
  AuditQuery,
  AuditQueryResult,
  AuditRow,
  BindingFileSnapshot,
  DerivedFileCache,
  FileCapabilitiesPort,
  ForegroundLookupResult,
  GcResult,
  IndexCursorRow,
  LibraryClockPort,
  LibraryCounts,
  LibraryErrorInfo,
  ManualOverride,
  ManualOverrideRow,
  MatchStatus,
  MediaBinding,
  MediaExternalIds,
  MediaKey,
  MediaLibraryEngine,
  MediaLibraryEngineOptions,
  MediaLibrarySettingsRow,
  MediaLibrarySnapshot,
  MediaLibraryStore,
  MediaRecordActor,
  MediaRecordArtwork,
  MediaRecordPerson,
  MediaRecordRating,
  MediaRecordRow,
  MediaRecordStill,
  MediaRecordType,
  MediaStreamInfo,
  MediaVersionGroup,
  MediaVersionItem,
  PresenceStatus,
  RecentMatchedItem,
  ReconcileReason,
  SyncFromIndexResult,
} from './types.ts'
export {
  buildMediaBindingFromEntry,
  buildMediaVersionGroup,
  canScheduleAutoRetry,
  computeCountsFromBindings,
  extractEdition,
  extractPartIndex,
  isAutoRetryScheduled,
  isBareEpisodeFilename,
  isContentReplaced,
  isSameCoreIdentity,
} from './utils.ts'
