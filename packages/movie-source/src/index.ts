export { createMemoryKeyValueCache } from './cache/memory.ts'
export { lookupMovieCacheEntry } from './cache/middleware.ts'
export type { MovieCacheLookupStatus } from './cache/middleware.ts'
export {
  EPISODE_PATTERN,
  extractEpisodeInfo,
  extractExplicitIds,
  extractQualityTags,
  extractTmdbIds,
  identifyMedia,
  identifyStrictMovieCode,
  isEpisodicFilename,
  matchMovieCode,
  parseMediaIdentity,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
  withFallbackJavId,
  withoutTmdbId,
} from './identify/index.ts'
export type {
  EpisodeParseResult,
  ExplicitMediaIds,
  IdentifyMediaInput,
  IdentifyMediaOptions,
  MediaCategory,
  MediaConfidence,
  MediaContextOptions,
  MovieCodeCandidate,
  ParsedMediaIdentity,
  ParseMediaIdentityOptions,
} from './identify/index.ts'

export type { MovieComment, MovieCommentPage } from './model/comments.ts'
export { isScraperError, ScraperError } from './model/errors.ts'
export type { ScraperErrorCode, ScraperErrorKind, ScraperErrorOptions } from './model/errors.ts'
export { movieFieldSource, movieSourceEntry } from './model/fieldSource.ts'
export type { MovieSourceEntry, MovieSourceField } from './model/fieldSource.ts'
export {
  getMovieAvNumber,
  getMovieTmdbIds,
  getPrimaryRating,
  isValidNamedRating,
  parseActorSex,
  parseNamedRating,
  parseProductionDate,
} from './model/nfo.ts'
export type {
  Actor,
  ImageInfo,
  MovieCollection,
  NamedItem,
  NfoDocument,
  NfoImageRole,
  NfoMovie,
  NfoStream,
  Rating,
  UniqueId,
} from './model/nfo.ts'
export type { LibreDmmWorkReference } from './model/nfo.ts'

export type {
  ArtworkHandle,
  HtmlDocumentParser,
  HttpRequestOptions,
  HttpTransport,
  KeyValueCache,
  KeyValueCacheEntry,
  KeyValueCacheFetchOptions,
  KeyValueCacheGetEntryOptions,
  KeyValueCacheSetOptions,
  MediaIdentity,
  MemoryKeyValueCacheOptions,
  MovieSourceArtwork,
  MovieSourceAuthType,
  MovieSourceCapability,
  MovieSourceExtra,
  MovieSourceId,
  MovieSourceProviderMeta,
  MovieSourceResult,
  MovieTransport,
  TmdbQuery,
  XmlDocumentParser,
} from './model/types.ts'
export {
  decodeNfoCp437,
  decodeNfoDocument,
  detectXmlDeclaredEncoding,
  fileStem,
  findStrictVideoNfo,
  findVideoNfoWithPort,
  getNfoDetails,
  isImageExtension,
  isNfoFilename,
  isVideoDirectoryFile,
  loadNfoWithPort,
  loadStrictLocalNfo,
  localArtworkName,
  matchNfoArtwork,
  matchStrictNfoArtwork,
  MAX_NFO_BYTES,
  NFO_IMAGE_EXTENSIONS,
  NFO_SIZE_ERROR,
  parseNfo,
  parseStrictNfoBytes,
} from './nfo/index.ts'

export type {
  NfoArtworkMatch,
  NfoDetailsData,
  NfoDirectoryFile,
  NfoDirectoryPort,
  NfoDirectorySnapshot,
  StrictDirectoryArtwork,
  StrictLocalNfoPort,
  VideoNfoLookupPort,
  VideoNfoLookupResult,
  VideoNfoLookupTarget,
} from './nfo/index.ts'
export { r18Adapter, resolveR18 } from './offline/r18.ts'
export {
  DEFAULT_LOCAL_NFO_WINDOW_MS,
  DEFAULT_PORTRAIT_LIMIT,
  extractOnlineArtworkHandles,
  filterAvailablePayload,
  resolveBatchMerge,
} from './orchestrator/batchMerge.ts'
export type {
  BatchMergeOptions,
  BatchMergeQuery,
  BatchMergeSite,
  BatchMergeSitePayload,
  BatchMergeState,
  OnlineArtworkExtractorOptions,
} from './orchestrator/batchMerge.ts'
export {
  createOriginChallengeGuard,
  createOriginVerificationState,
  untilAbort,
  VERIFICATION_COOLDOWN_MS,
  VERIFICATION_REASON,
} from './orchestrator/challengeGuard.ts'
export type { OriginChallengeGuard, OriginVerificationState } from './orchestrator/challengeGuard.ts'
export { createSourceCircuitBreaker } from './orchestrator/circuitBreaker.ts'
export type {
  CircuitState,
  SourceCircuitBreaker,
  SourceCircuitBreakerOptions,
  SourceHealthSnapshot,
  SourceHealthStatus,
} from './orchestrator/circuitBreaker.ts'
export {
  createFlowPolicyRegistry,
  DEFAULT_MEMBER_FLOW_POLICIES,
  DRIVE115_CHANNEL_IDS,
  FLOW_MEMBER_IDS,
  getMemberFlowPolicy,
  isDrive115ChannelId,
  isFlowMemberId,
  mergeMemberFlowPolicy,
} from './orchestrator/flowPolicy.ts'
export type {
  Drive115ChannelId,
  FlowIsolationGroup,
  FlowMemberId,
  FlowMemberKind,
  FlowPolicyRegistry,
  MemberFlowAdaptivePacing,
  MemberFlowPolicy,
  MemberFlowPolicyOverride,
} from './orchestrator/flowPolicy.ts'
export {
  DEFAULT_HARD_DEADLINE_MS,
  DEFAULT_HEDGE_DELAY_MS,
  MIN_HEDGE_REMAINING_MS,
  runHedgedCandidates,
} from './orchestrator/hedged.ts'
export type {
  HedgedCandidate,
  HedgedCandidateCacheResult,
  HedgedCandidateRunMeta,
  HedgedRunOptions,
  HedgedRunResult,
} from './orchestrator/hedged.ts'
export { mergeMovieSourceResults, mergeNfoMovie } from './orchestrator/merge.ts'
export { lookupByCodeOrOshash, lookupWithCacheFallback } from './orchestrator/single.ts'
export type { CodeOrOshashLookupOptions, FallbackLookupOptions } from './orchestrator/single.ts'

export {
  createSourceRateLimiterPool,
  getSourceRateLimitPolicy,
  SOURCE_RATE_LIMIT_POLICIES,
} from './orchestrator/sourcePool.ts'
export type {
  AdaptivePacingSignal,
  RecordOutcomeOptions,
  ScheduledTaskContext,
  ScrapePriority,
  SourceRateLimiterPool,
  SourceRateLimiterPoolOptions,
  SourceRateLimitPolicy,
} from './orchestrator/sourcePool.ts'
export { createAniListClient, findAniListAnime } from './providers/anilist/client.ts'
export type { AniListClientOptions, AniListRateLimitInfo } from './providers/anilist/client.ts'
export { createAVBaseClient } from './providers/avbase/client.ts'
export type { AVBaseClientOptions } from './providers/avbase/client.ts'
export { createBangumiClient, DEFAULT_BANGUMI_USER_AGENT, findBangumiMedia } from './providers/bangumi/client.ts'
export type { BangumiClientOptions } from './providers/bangumi/client.ts'
export { createCinemetaClient, findCinemetaMedia } from './providers/cinemeta/client.ts'
export type { CinemetaClientOptions } from './providers/cinemeta/client.ts'
export {
  createDoubanClient,
  createDoubanFallbackCooldownState,
  DOUBAN_WEIXIN_FALLBACK_COOLDOWN_MS,
  findDoubanMedia,
} from './providers/douban/client.ts'
export type { DoubanClientOptions, DoubanFallbackCooldownState } from './providers/douban/client.ts'
export { createImdbClient, findImdbMedia } from './providers/imdb/client.ts'
export type { ImdbClientOptions } from './providers/imdb/client.ts'
export {
  createJavBusClient,
  getJavBusDetailUrl,
  getJavBusSearchUrl,
} from './providers/javbus/client.ts'
export type { JavBusClientOptions } from './providers/javbus/client.ts'

export { parseJavBusHtml } from './providers/javbus/parser.ts'
export type { ParseJavBusOptions } from './providers/javbus/parser.ts'
export {
  createJavDBClient,
  getJavDBSearchUrl,
} from './providers/javdb/client.ts'
export type { JavDBClientOptions } from './providers/javdb/client.ts'

export { parseJavDBHtml, parseJavDBSearchDetailUrl } from './providers/javdb/parser.ts'
export type { ParseJavDBDetailOptions, ParseJavDBSearchOptions } from './providers/javdb/parser.ts'
export { createJustWatchClient, findJustWatchMedia } from './providers/justwatch/client.ts'
export type { JustWatchClientOptions } from './providers/justwatch/client.ts'

export { createLibreDmmClient, isLibreDmmCompatibleFile, libreDmmCode, parseLibreDmmMovie } from './providers/libredmm/client.ts'
export {
  filterAllowedAssetUrl,
  filterTrustedImageOriginUrl,
  getJavDBMovieId,
  javIds,
  normalizeArtworkId,
  parseFanart,
  parseMicrodata,
  parseNamedItems,
  parsePremiered,
  parseRuntime,
  parseUrl,
} from './providers/shared.ts'
export { createStashDBClient } from './providers/stashdb/client.ts'
export type { StashDBClientConfig } from './providers/stashdb/client.ts'
export {
  parseStashDBMovie,
  parseStashDBMovieByCode,
  STASH_DB_CODE_QUERY,
  STASH_DB_MOVIE_QUERY,
} from './providers/stashdb/parser.ts'
export { createThePornDBClient, ThePornDBError } from './providers/theporndb/client.ts'
export {
  parseThePornDBMovie,
  parseThePornDBMovieByCode,
  THE_PORN_DB_CATEGORIES,
  unwrapThePornDBData,
} from './providers/theporndb/parser.ts'
export type { ThePornDBCategory } from './providers/theporndb/parser.ts'
export { createTmdbClient, findTmdbMovie } from './providers/tmdb/client.ts'
export type { TmdbClientOptions } from './providers/tmdb/client.ts'

export { createTvMazeClient, findTvMazeShow } from './providers/tvmaze/client.ts'
export type { TvMazeClientOptions } from './providers/tvmaze/client.ts'
export type {
  MediaLookupQuery,
  MovieSourceProvider,
  ProviderConnectionStatus,
  ProviderLookupOptions,
  ProviderLookupQuery,
} from './providers/types.ts'
export {
  ANILIST_API_ORIGIN,
  ANILIST_IMAGE_ORIGIN,
  ANILIST_WEB_ORIGIN,
  areCategorySourceOrdersDefault,
  AVBASE_IMAGE_ORIGINS,
  AVBASE_ORIGIN,
  BANGUMI_API_ORIGIN,
  BANGUMI_IMAGE_ORIGIN,
  BANGUMI_WEB_ORIGIN,
  CINEMETA_API_ORIGIN,
  CINEMETA_IMAGE_ORIGIN,
  CINEMETA_WEB_ORIGIN,
  createCategorySourceEnabledFromIds,
  createDefaultCategorySourceOrders,
  DEFAULT_CATEGORY_PRIMARY_SOURCE,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  DEFAULT_MOVIE_SOURCE_ORDER,
  DEFAULT_STASHDB_ENDPOINT,
  DEFAULT_STASHDB_ORIGIN,
  DOUBAN_IMAGE_ORIGINS,
  DOUBAN_IMAGE_REFERER,
  DOUBAN_REXXAR_ORIGIN,
  DOUBAN_WEB_ORIGIN,
  filterSourcesForCategory,
  flattenCategorySourceOrders,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  IMDB_IMAGE_ORIGINS,
  IMDB_SUGGEST_ORIGIN,
  IMDB_WEB_ORIGIN,
  isMovieSourceId,
  isSourceSupportedForCategory,
  JAVDB_AVATAR_ORIGIN,
  JAVDB_IMAGE_ORIGINS,
  JUSTWATCH_API_ORIGIN,
  JUSTWATCH_IMAGE_ORIGIN,
  JUSTWATCH_WEB_ORIGIN,
  MEDIA_CATEGORY_LABELS,
  migrateLegacySourceOrderToCategoryOrders,
  MOVIE_SOURCE_REGISTRY,
  normalizeCategorySourceEnabled,
  normalizeCategorySourceOrder,
  normalizeCategorySourceOrders,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  reorderCategoryEnabledSources,
  resolveSourceImageOrigins,
  SCRAPABLE_MEDIA_CATEGORIES,
  shouldSkipSourceForTitle,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_API_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  THE_PORN_DB_WEB_ORIGIN,
  TMDB_API_ORIGIN,
  TMDB_IMAGE_ORIGIN,
  TMDB_WEB_ORIGIN,
  TVMAZE_API_ORIGIN,
  TVMAZE_IMAGE_ORIGIN,
  TVMAZE_WEB_ORIGIN,
} from './registry/index.ts'
export type {
  CategorySourceEnabled,
  CategorySourceEnablement,
  CategorySourceOrders,
  JavOrigins,
  JavSourceId,
  MovieSourceRegistryEntry,
  ScrapableMediaCategory,
} from './registry/index.ts'
export { LIBREDMM_ORIGIN } from './registry/index.ts'
export { createScraperEngine } from './service/scraperEngine.ts'
export type {
  ScrapeInput,
  ScrapeLocalNfoHelpers,
  ScrapeOneRequest,
  ScrapeOutcome,
  ScrapePolicy,
  ScraperEngine,
  ScraperEngineOptions,
} from './service/scraperEngine.ts'
