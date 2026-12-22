import type { NfoMovie } from '../model/nfo.ts'
import {
  identifyStrictMovieCode as identifyStrictMovieCodeBase,
  MovieCodeAmbiguousError,
} from '@115master/movie-code'
import { ScraperError } from '../model/errors.ts'

/** 严格模式提取唯一番号，将底层 MovieCodeAmbiguousError 转译为 ScraperError('ambiguous') 保持错误边界稳定。 */
export function identifyStrictMovieCode(filename: string): string | undefined {
  try {
    return identifyStrictMovieCodeBase(filename)
  }
  catch (error) {
    if (error instanceof MovieCodeAmbiguousError)
      throw new ScraperError('ambiguous', error.message, { cause: error })
    throw error
  }
}

export function withFallbackJavId<T extends NfoMovie>(movie: T, code: string): T {
  if (movie.code)
    return movie
  return { ...movie, uniqueIds: [...(movie.uniqueIds ?? []), { type: 'jav', value: code }] }
}

export {
  EPISODE_PATTERN,
  extractEpisodeInfo,
  extractExplicitIds,
  extractQualityTags,
  extractTmdbIds,
  identifyMedia,
  isEpisodicFilename,
  matchMovieCode,
  parseMediaIdentity,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
  withoutTmdbId,
} from '@115master/movie-code'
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
} from '@115master/movie-code'
