/**
 * @115master/movie-source
 *
 * 统一影片识别、NFO 解析引擎、在线刮削数据源与编排器。
 * 全部数据源统一输出标准 NFO 字段模型（NfoMovie）。
 */

export {
  EPISODE_PATTERN,
  extractTmdbIds,
  identifyMedia,
  identifyStrictMovieCode,
  isEpisodicFilename,
  matchMovieCode,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
  withFallbackJavId,
  withoutTmdbId,
} from './identify/index.ts'
export type { IdentifyMediaInput, IdentifyMediaOptions, MovieCodeCandidate } from './identify/index.ts'

export type { MovieComment, MovieCommentPage } from './model/comments.ts'
export { isScraperError, ScraperError } from './model/errors.ts'
export type { ScraperErrorCode, ScraperErrorKind, ScraperErrorOptions } from './model/errors.ts'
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
  NamedItem,
  NfoDocument,
  NfoImageRole,
  NfoMovie,
  NfoStream,
  Rating,
  UniqueId,
} from './model/nfo.ts'
export type {
  ArtworkHandle,
  HtmlDocumentParser,
  MediaIdentity,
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
  parseStrictNfoFacts,
  STRICT_NFO_PARSER_REV,
  verifyStrictNfoFactsForVideo,
} from './nfo/index.ts'
export type {
  NfoArtworkMatch,
  NfoDetailsData,
  NfoDirectoryFile,
  NfoDirectoryPort,
  NfoDirectorySnapshot,
  StrictDirectoryArtwork,
  StrictLocalNfoPort,
  StrictNfoFacts,
  VideoNfoLookupPort,
  VideoNfoLookupResult,
  VideoNfoLookupTarget,
} from './nfo/index.ts'

export {
  DEFAULT_PORTRAIT_LIMIT,
  extractOnlineArtworkHandles,
  filterAvailablePayload,
  resolveBatchMerge,
} from './orchestrator/batchMerge.ts'
export type {
  BatchMergeOptions,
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
export { mergeMovieSourceResults, mergeNfoMovie } from './orchestrator/merge.ts'
export { lookupByCodeOrOshash, lookupWithCacheFallback } from './orchestrator/single.ts'
export type { CodeOrOshashLookupOptions, FallbackLookupOptions } from './orchestrator/single.ts'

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
export type {
  MovieSourceProvider,
  ProviderConnectionStatus,
  ProviderLookupOptions,
  ProviderLookupQuery,
} from './providers/types.ts'

export {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  DEFAULT_STASHDB_ENDPOINT,
  DEFAULT_STASHDB_ORIGIN,
  getMovieSourceMeta,
  isMovieSourceId,
  JAVDB_AVATAR_ORIGIN,
  MOVIE_SOURCE_REGISTRY,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  resolveSourceImageOrigins,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_API_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  THE_PORN_DB_WEB_ORIGIN,
  TMDB_API_ORIGIN,
  TMDB_IMAGE_ORIGIN,
  TMDB_WEB_ORIGIN,
} from './registry/index.ts'
export type { JavOrigins, JavSourceId, MovieSourceRegistryEntry } from './registry/index.ts'
