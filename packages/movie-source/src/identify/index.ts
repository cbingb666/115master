import type { MediaIdentity } from '../model/types.ts'
import { movieCode } from '@115master/utils'
import { ScraperError } from '../model/errors.ts'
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

/** 严格模式提取唯一番号，遇到多番号、剧集特征或无法归一化编码时抛出 ambiguous 错误。 */
export function identifyStrictMovieCode(filename: string): string | undefined {
  const cleaned = withoutTmdbId(filename)
  const stem = cleaned.replace(/\.[^.]+$/, '')
  const codes = new Set(movieCode.findAvNumbers(stem).map(match => match.avNumber))
  if (codes.size > 1 || isEpisodicFilename(cleaned))
    throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
  const code = movieCode.getAvNumber(cleaned)
  if (!code && !codes.size)
    return undefined
  if (!code || !codes.has(code) || !parseMovieCode(code) || !/^[\w-]+$/.test(code))
    throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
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
      if (error instanceof ScraperError && error.code === 'ambiguous')
        codeAmbiguous = true
      else
        throw error
    }
  }
  else {
    code = movieCode.getAvNumber(cleanFilename) ?? undefined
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

export { matchMovieCode, parseMovieCode, requireMovieCode, withFallbackJavId } from './movieCode.ts'
export type { MovieCodeCandidate } from './movieCode.ts'
export { extractTmdbIds, isEpisodicFilename, tmdbQuery, withoutTmdbId } from './tmdbQuery.ts'
