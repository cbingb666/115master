export {
  createMovieBatchSession,
  DEFAULT_BATCH_MEMORY_CACHE_MAX_ENTRIES,
  DEFAULT_BATCH_MEMORY_CACHE_TTL_MS,
  DEFAULT_BATCH_MEMORY_NEGATIVE_TTL_MS,
  DEFAULT_BATCH_ROW_TIMEOUT_MS,
} from './batchSession.ts'
export type {
  BatchPreferencesUpdateResult,
  BatchSessionContext,
  BatchSessionDeps,
  BatchSessionItem,
  BatchSessionResult,
  MovieBatchSession,
  MovieBatchSessionOptions,
} from './batchSession.ts'
export { createMovieSourceClient } from './clientFactory.ts'
export type {
  AniListProviderConfig,
  BangumiProviderConfig,
  CinemetaProviderConfig,
  DoubanProviderConfig,
  ImdbProviderConfig,
  JavBusProviderConfig,
  JavDBProviderConfig,
  JustWatchProviderConfig,
  MovieSourceClientConfigMap,
  MovieSourceClientFactory,
  MovieSourceClientMap,
  TmdbProviderConfig,
  TvMazeProviderConfig,
} from './clientFactory.ts'
export { createPauseableClock } from './clock.ts'
export type { PauseableClock, PauseableClockOptions } from './clock.ts'
export {
  DEFAULT_STASHDB_CONFIG,
  DEFAULT_THEPORNDB_CONFIG,
  isSameConfiguredSource,
  isSupportedHttpsOrigin,
  normalizeAuthorizedSources,
  normalizeJavOriginsConfig,
  normalizeStashDBConfig,
  normalizeThePornDBConfig,
  resolveConfiguredSources,
} from './config.ts'
export type {
  ConfiguredMovieSource,
  MovieOshashPort,
  MovieOshashTarget,
  MoviePermissionPort,
  MoviePermissionPreferences,
  MovieSourceConfigPort,
  MovieSourceConfigSnapshot,
  MovieTransportFactory,
  StashDBConfig,
  ThePornDBConfig,
  TmdbConfig,
} from './config.ts'
export {
  DEFAULT_MOVIE_FAILURE_FALLBACK,
  formatMovieFailure,
  formatMovieFailureDetail,
  formatMovieFailureReason,
  MovieLookupError,
  normalizeMovieLookupError,
  parseRetryAfter,
} from './failure.ts'
export type {
  MovieLookupErrorKind,
  MovieLookupErrorOptions,
  MovieLookupFailureStatus,
  MovieLookupStatus,
} from './failure.ts'
export { retainAllowedMovieSnapshot } from './revoke.ts'
export type {
  RetainableMovieItem,
  RetainableMovieMeta,
  RetainableMovieSnapshot,
  RetainedMovieSnapshot,
} from './revoke.ts'
export { createScraperEngine } from './scraperEngine.ts'
export type {
  ScrapeInput,
  ScrapeLocalNfoHelpers,
  ScrapeOneRequest,
  ScrapeOutcome,
  ScrapePolicy,
  ScrapePriority,
  ScraperEngine,
  ScraperEngineOptions,
  SourceHealthSnapshot,
} from './scraperEngine.ts'
export {
  createFileOshashController,
  createMovieScraperService,
  DEFAULT_OSHASH_PREPARE_TIMEOUT_MS,
  prepareFileOshash,
  selectPrimaryMovieSource,
} from './service.ts'
export type {
  ConnectionTestDraftMap,
  FallbackLookupInput,
  FileOshashController,
  LoadMovieComments,
  MovieScraperService,
  MovieScraperServiceDeps,
  PrimarySourceSelectionItem,
  PrimarySourceSelectionOptions,
  SingleLookupFile,
  SingleLookupOptions,
  SingleLookupPlan,
  SingleLookupPlanEntry,
} from './service.ts'
