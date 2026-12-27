import type { MediaContextOptions, ParsedMediaIdentity } from './mediaIdentity.ts'
import type { TmdbQuery } from './tmdbQuery.ts'
import { MovieCodeAmbiguousError } from './errors.ts'
import { resolveMediaIdentity, reviewMediaFilename } from './mediaIdentity.ts'
import { extractTmdbIds, isEpisodicFilename, tmdbQueryFromIdentity, withoutTmdbId } from './tmdbQuery.ts'

export interface IdentifyMediaInput extends MediaContextOptions {
  filename: string
  duration?: number
  oshash?: string
}

export interface IdentifyMediaOptions {
  mode?: 'lenient' | 'strict'
}

export interface MediaIdentity {
  filename: string
  cleanFilename: string
  code?: string
  codeAmbiguous: boolean
  isEpisodic: boolean
  tmdb?: TmdbQuery
  tmdbIds: string[]
  parsed: ParsedMediaIdentity
  duration?: number
  oshash?: string
}

/** 严格模式提取唯一番号，遇到多番号、番号与剧集特征冲突或无法归一化编码时抛出 MovieCodeAmbiguousError。 */
export function identifyStrictMovieCode(filename: string): string | undefined {
  const { code, ambiguousCodes } = reviewMediaFilename(filename).code
  if (ambiguousCodes.length)
    throw new MovieCodeAmbiguousError('无法确认唯一匹配的影片编号', ambiguousCodes)
  return code
}

/** 统一媒体识别入口。两种模式共用本地证据和弃判规则。 */
export function identifyMedia(input: IdentifyMediaInput, options: IdentifyMediaOptions = {}): MediaIdentity {
  const mode = options.mode ?? 'lenient'
  const filename = input.filename
  const cleanFilename = withoutTmdbId(filename)
  const isEpisodic = isEpisodicFilename(cleanFilename)
  const tmdbIds = extractTmdbIds(filename, input.nfoTmdbIds)
  const { parsed, ambiguousCodes } = resolveMediaIdentity(filename, {
    mode,
    nfoTmdbIds: input.nfoTmdbIds,
    path: input.path,
    parentDirName: input.parentDirName,
    parentDirNames: input.parentDirNames,
    siblingNames: input.siblingNames,
  })
  const tmdb = tmdbQueryFromIdentity(filename, tmdbIds, parsed)

  return {
    filename,
    cleanFilename,
    code: parsed.javCode,
    codeAmbiguous: ambiguousCodes.length > 0,
    isEpisodic: isEpisodic || parsed.episode !== undefined || parsed.season !== undefined,
    tmdb,
    tmdbIds,
    parsed,
    duration: input.duration,
    oshash: input.oshash,
  }
}

export { areMovieCodesEquivalent } from '../code/normalize.ts'
export { MovieCodeAmbiguousError } from './errors.ts'
export {
  extractEpisodeInfo,
  extractExplicitIds,
  extractPathParentNames,
  extractQualityTags,
  needsSiblingIdentityContext,
  parseMediaIdentity,
} from './mediaIdentity.ts'
export type {
  EpisodeParseResult,
  ExplicitMediaIds,
  MediaCategory,
  MediaConfidence,
  MediaContextOptions,
  ParsedMediaIdentity,
  ParseMediaIdentityOptions,
} from './mediaIdentity.ts'
export { matchMovieCode, parseMovieCode, requireMovieCode } from './movieCode.ts'
export type { MovieCodeCandidate } from './movieCode.ts'
export { EPISODE_PATTERN, extractTmdbIds, isEpisodicFilename, tmdbQuery, withoutTmdbId } from './tmdbQuery.ts'
export type { TmdbQuery } from './tmdbQuery.ts'
