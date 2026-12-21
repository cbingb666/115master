import type { TmdbQuery } from './tmdbQuery.ts'
import { findMovieCodesInText, getAvNumber } from '../code/index.ts'
import { MovieCodeAmbiguousError } from './errors.ts'
import { parseMovieCode } from './movieCode.ts'
import { extractTmdbIds, isEpisodicFilename, tmdbQuery, withoutTmdbId } from './tmdbQuery.ts'

export interface IdentifyMediaInput {
  filename: string
  nfoTmdbIds?: readonly string[]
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
  duration?: number
  oshash?: string
}

/** 严格模式提取唯一番号，遇到多番号、剧集特征或无法归一化编码时抛出 MovieCodeAmbiguousError。 */
export function identifyStrictMovieCode(filename: string): string | undefined {
  const cleaned = withoutTmdbId(filename)
  const stem = cleaned.replace(/\.[^.]+$/, '')
  const codes = [...new Set(findMovieCodesInText(stem).map(match => match.avNumber))]
  if (codes.length > 1 || isEpisodicFilename(cleaned))
    throw new MovieCodeAmbiguousError('无法确认唯一匹配的影片编号', codes)
  const code = getAvNumber(cleaned)
  if (!code && !codes.length)
    return undefined
  if (!code || !codes.includes(code) || !parseMovieCode(code) || !/^[\w-]+$/.test(code)) {
    const candidates = code && !codes.includes(code) ? [...codes, code] : codes
    throw new MovieCodeAmbiguousError('无法确认唯一匹配的影片编号', candidates)
  }
  return code
}

/** 统一媒体识别入口：支持播放页/旧列表的宽松模式与长廊的严格消歧模式。 */
export function identifyMedia(input: IdentifyMediaInput, options: IdentifyMediaOptions = {}): MediaIdentity {
  const mode = options.mode ?? 'lenient'
  const filename = input.filename
  const cleanFilename = withoutTmdbId(filename)
  const isEpisodic = isEpisodicFilename(cleanFilename)
  const tmdbIds = extractTmdbIds(filename, input.nfoTmdbIds)
  const tmdb = tmdbQuery(filename, input.nfoTmdbIds)

  let code: string | undefined
  let codeAmbiguous = false
  if (mode === 'strict') {
    try {
      code = identifyStrictMovieCode(filename)
    }
    catch (error) {
      if (error instanceof MovieCodeAmbiguousError)
        codeAmbiguous = true
      else
        throw error
    }
  }
  else {
    code = getAvNumber(cleanFilename) ?? undefined
  }

  return {
    filename,
    cleanFilename,
    code,
    codeAmbiguous,
    isEpisodic,
    tmdb,
    tmdbIds,
    duration: input.duration,
    oshash: input.oshash,
  }
}

export { MovieCodeAmbiguousError } from './errors.ts'
export { matchMovieCode, parseMovieCode, requireMovieCode } from './movieCode.ts'
export type { MovieCodeCandidate } from './movieCode.ts'
export { EPISODE_PATTERN, extractTmdbIds, isEpisodicFilename, tmdbQuery, withoutTmdbId } from './tmdbQuery.ts'
export type { TmdbQuery } from './tmdbQuery.ts'
