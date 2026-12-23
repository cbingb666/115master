import type { MediaContextOptions } from './mediaIdentity.ts'
import { getAvNumber } from '../code/index.ts'
import { normalizeFilenameStem, parseMediaIdentity } from './mediaIdentity.ts'

export type TmdbQuery
  = | { id: number, mediaType?: 'movie' | 'tv' }
    | { title: string, englishTitle?: string, year?: string, mediaType?: 'movie' | 'tv', season?: number, episode?: number }

const TMDB_MARKER = /(?<![a-z\d])tmdb(?:id)?[\s:=_-]+(\d+)(?![a-z\d])/gi
export const EPISODE_PATTERN = /(?:^|[^a-z\d])(?:s\d+(?:[ ._-]*e\d+)?|ep?\d+|\d{1,2}x\d{1,3})(?![a-z\d])|第\s*\d+\s*[季集话話]/iu

export function withoutTmdbId(filename: string): string {
  return filename.replace(TMDB_MARKER, '')
}

export function extractTmdbIds(filename: string, nfoIds: readonly string[] = []): string[] {
  const ids = new Set([...filename.matchAll(TMDB_MARKER)].map(match => match[1]))
  for (const nfoId of nfoIds) {
    const trimmed = nfoId.trim()
    if (trimmed)
      ids.add(trimmed)
  }
  return [...ids]
}

export function isEpisodicFilename(filename: string): boolean {
  return EPISODE_PATTERN.test(filename)
}

export function tmdbQuery(
  filename: string,
  nfoIds: readonly string[] = [],
  context?: Pick<MediaContextOptions, 'parentDirName' | 'parentDirNames'>,
): TmdbQuery | undefined {
  if (!filename || /[/\\\p{Cc}]/u.test(filename))
    return undefined
  const normalizedStem = normalizeFilenameStem(filename)
  if (/@/.test(normalizedStem))
    return undefined
  const ids = new Set([...filename.matchAll(TMDB_MARKER)].map(match => match[1]))
  for (const nfoId of nfoIds) {
    const trimmed = nfoId.trim()
    if (trimmed)
      ids.add(trimmed)
  }
  if (ids.size) {
    const [id] = ids
    if (ids.size === 1 && /^[1-9]\d{0,9}$/.test(id)) {
      const episodic = isEpisodicFilename(withoutTmdbId(normalizedStem))
      return episodic ? { id: Number(id), mediaType: 'tv' } : { id: Number(id) }
    }
    return undefined
  }
  if (getAvNumber(normalizedStem))
    return undefined

  /** 统一交由四分类识别器解析剧集/动画与无意义拍摄名，避免 IMG_20250101_123456 等漏网及 [ANi] xxx - 01 误当电影 */
  const parsed = parseMediaIdentity(filename, {
    nfoTmdbIds: nfoIds,
    parentDirName: context?.parentDirName,
    parentDirNames: context?.parentDirNames,
  })
  if (parsed.category === 'unknown' || parsed.category === 'jav_code')
    return undefined

  if (parsed.category === 'tv_episode' || parsed.category === 'anime') {
    if (!parsed.title)
      return undefined
    const result: Extract<TmdbQuery, { title: string }> = {
      title: parsed.title,
      mediaType: 'tv',
    }
    if (parsed.altTitle && (parsed.year !== undefined || /^[a-z]/i.test(parsed.altTitle)))
      result.englishTitle = parsed.altTitle
    if (parsed.year !== undefined)
      result.year = String(parsed.year)
    if (parsed.season !== undefined)
      result.season = parsed.season
    if (parsed.episode !== undefined)
      result.episode = parsed.episode
    return result
  }

  if (isEpisodicFilename(normalizedStem) || !parsed.title)
    return undefined
  const result: Extract<TmdbQuery, { title: string }> = { title: parsed.title }
  if (parsed.altTitle && /\p{Script=Latin}/u.test(parsed.altTitle))
    result.englishTitle = parsed.altTitle
  if (parsed.year !== undefined)
    result.year = String(parsed.year)
  return result
}
