import { movieCode } from '@115master/utils'

const marker = /(?<![a-z\d])tmdb(?:id)?[\s:=_-]+(\d+)(?![a-z\d])/gi

export type TmdbQuery = { id: number } | { title: string, year?: string }

export function withoutTmdbId(filename: string) {
  return filename.replace(marker, '')
}

export function tmdbQuery(filename: string, nfoIds: string[] = []): TmdbQuery | undefined {
  if (!filename || /[/\\@\p{Cc}]|(?:^|[^a-z\d])(?:s\d+(?:[ ._-]*e\d+)?|ep?\d+|\d{1,2}x\d{1,3})(?![a-z\d])|第\s*\d+\s*[季集]/iu.test(filename))
    return
  const ids = new Set([...filename.matchAll(marker)].map(match => match[1]))
  for (const nfoId of nfoIds)
    ids.add(nfoId.trim())
  if (ids.size) {
    const [id] = ids
    if (ids.size === 1 && /^[1-9]\d{0,9}$/.test(id))
      return { id: Number(id) }
    return
  }
  if (movieCode.getAvNumber(filename))
    return
  const stem = filename.replace(/\.[a-z][a-z\d]{1,4}$/i, '').normalize('NFKC')
  const year = stem.match(/(?:^|[\s._([\-])((?:19|20)\d{2})(?=$|[\s._)\]\-])/)
  const title = stem.slice(0, year?.index)
    .replace(/(?:^|[\s._-])(?:2160p|1080[pi]|720p|4k|uhd|web[- .]?dl|bluray|b[dr]rip|remux|x26[45]|hevc|hdr)\b.*$/i, '')
    .replace(/\[[^\]]*\]|【[^】]*】/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title || title.length > 100 || /^(?:\d+|(?:img|dsc|vid|pxl)[ -]?\d+|[a-z]{2,8}-\d+)$/i.test(title))
    return
  return { title, year: year?.[1] }
}
