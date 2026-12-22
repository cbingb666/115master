import type { MediaContextOptions } from './mediaIdentity.ts'
import { getAvNumber } from '../code/index.ts'
import { parseMediaIdentity } from './mediaIdentity.ts'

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
  if (!filename || /[/\\@\p{Cc}]/u.test(filename))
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
      const episodic = isEpisodicFilename(withoutTmdbId(filename))
      return episodic ? { id: Number(id), mediaType: 'tv' } : { id: Number(id) }
    }
    return undefined
  }
  if (getAvNumber(filename))
    return undefined

  /** 剧集与动画模式：解除 EPISODE_PATTERN 阻断，通过统一四分类识别器提取剧名/季集/年份 */
  const episodic = isEpisodicFilename(filename)
  if (episodic || context?.parentDirName || context?.parentDirNames?.length) {
    const parsed = parseMediaIdentity(filename, {
      nfoTmdbIds: nfoIds,
      parentDirName: context?.parentDirName,
      parentDirNames: context?.parentDirNames,
    })
    if ((parsed.category === 'tv_episode' || parsed.category === 'anime') && parsed.title) {
      const result: Extract<TmdbQuery, { title: string }> = {
        title: parsed.title,
        mediaType: 'tv',
      }
      if (parsed.altTitle && parsed.year)
        result.englishTitle = parsed.altTitle
      else if (parsed.altTitle && /^[a-z]/i.test(parsed.altTitle))
        result.englishTitle = parsed.altTitle
      if (parsed.year !== undefined)
        result.year = String(parsed.year)
      if (parsed.season !== undefined)
        result.season = parsed.season
      if (parsed.episode !== undefined)
        result.episode = parsed.episode
      return result
    }
    if (episodic)
      return undefined
  }

  const stem = filename.replace(/\.[a-z][a-z\d]{1,4}$/i, '').normalize('NFKC')
  const year = stem.match(/(?:^|[\s.,_([-])((?:19|20)\d{2})(?=$|[\s.,_)\]-])/)
  const prefix = stem.slice(0, year?.index)
  const release = prefix.match(/(?:^|[\s.,_-])(?:2160p|1080[pi]|720p|4k|uhd|web[- .]?dl|blu-?ray|b[dr]rip|remux|x26[45]|hevc|hdr)\b/i)
  const commaSeparated = year?.[0].startsWith(',') || release?.[0].startsWith(',')
  const title = prefix.slice(0, release?.index)
    .replace(/\[[^\]]*\]|【[^】]*】/g, ' ')
    .replace(commaSeparated ? /[.,_]+/g : /[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title || title.length > 100 || /^(?:\d+|(?:img|dsc|vid|pxl)[ -]?\d+|[a-z]{2,8}-\d+)$/i.test(title))
    return undefined
  const [, chineseTitle, englishTitle] = title.match(/^(\p{Script=Han}[\p{Script=Han}\d]*) ([a-z].*)$/iu) ?? []
  if (year && chineseTitle && englishTitle)
    return { title: chineseTitle, englishTitle, year: year[1] }
  return year ? { title, year: year[1] } : { title }
}
