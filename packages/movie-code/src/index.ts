/**
 * @115master/movie-code
 *
 * 零依赖影片代码识别、TMDB 查询提取与 OSHASH 指纹算法包。
 */

export { areMovieCodesEquivalent, findMovieCodesInText, getAvNumber, getSeries, normalizeMovieCodeKey } from './code/index.ts'
export type { MovieCodeMatch, MovieCodeSeries } from './code/index.ts'

export {
  EPISODE_PATTERN,
  extractEpisodeInfo,
  extractExplicitIds,
  extractPathParentNames,
  extractQualityTags,
  extractTmdbIds,
  identifyMedia,
  identifyStrictMovieCode,
  isEpisodicFilename,
  matchMovieCode,
  MovieCodeAmbiguousError,
  needsSiblingIdentityContext,
  parseMediaIdentity,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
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
  MediaIdentity,
  MovieCodeCandidate,
  ParsedMediaIdentity,
  ParseMediaIdentityOptions,
  TmdbQuery,
} from './identify/index.ts'

export { calculateOshash, computeHttpRangeOshash } from './oshash/index.ts'
export type { HttpRangeOshashRequest, HttpRangeOshashTransport } from './oshash/index.ts'
