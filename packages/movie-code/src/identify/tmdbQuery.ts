import { getAvNumber } from '../code/index.ts'

export type TmdbQuery
  = | { id: number }
    | { title: string, englishTitle?: string, year?: string }

const TMDB_MARKER = /(?<![a-z\d])tmdb(?:id)?[\s:=_-]+(\d+)(?![a-z\d])/gi
export const EPISODE_PATTERN = /(?:^|[^a-z\d])(?:s\d+(?:[ ._-]*e\d+)?|ep?\d+|\d{1,2}x\d{1,3})(?![a-z\d])|第\s*\d+\s*[季集]/iu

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

export function tmdbQuery(filename: string, nfoIds: readonly string[] = []): TmdbQuery | undefined {
  if (!filename || /[/\\@\p{Cc}]/u.test(filename) || EPISODE_PATTERN.test(filename))
    return undefined
  const ids = new Set([...filename.matchAll(TMDB_MARKER)].map(match => match[1]))
  for (const nfoId of nfoIds)
    ids.add(nfoId.trim())
  if (ids.size) {
    const [id] = ids
    if (ids.size === 1 && /^[1-9]\d{0,9}$/.test(id))
      return { id: Number(id) }
    return undefined
  }
  if (getAvNumber(filename))
    return undefined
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
  return { title, year: year?.[1] }
}
