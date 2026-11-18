interface SubtitleCandidate {
  label: string
  source?: string
}

const videoTag = /(?:bd)?\d{3,4}[pi]|[48]k|[hx][ .-]?26[45]|hevc|avc|mpeg[ .-]?[24]|(?:8|10|12)[ .-]?bits?|blu[ .-]?ray|web[ .-]?(?:dl|rip)|bdrip/
const audioTag = /dts(?:[ .-]?(?:hd(?:[ .-]?ma)?|x))?|true[ .-]?hd|ddp?|e[ .-]?ac[ .-]?3|ac[ .-]?3|aac|flac|lpcm|pcm|atmos/
const channels = /[1257]\.[01](?:\.[24])?(?:[ .-]?ch(?:annels?)?)?/
const channelSuffix = new RegExp(`[ ._-]?(${channels.source})$`, 'u')
const releaseTag = new RegExp(
  `(?<![a-z\\d])(?:(?:${audioTag.source})(?:[ ._-]?${channels.source})?|${videoTag.source}|${channels.source})(?![a-z\\d])`,
  'gu',
)

const yearMarker = /(?<![a-z\d])(?:19\d{2}|20\d{2})(?![a-z\d])/gu
const seasonMarker = /(?<![a-z\d])(?:season[ ._-]*|s)(\d{1,2})(?=ep?\d|[^a-z\d]|$)/gu
const seasonRange = /(?<![a-z\d])(?:season[ ._-]*|s)\d{1,2}\s*[-–~至+&～]\s*(?:s\s*)?\d{1,2}(?![a-z\d])/u
const episodeMarker = /(?<![a-z\d])(?:episode[ ._-]*|ep?)(\d{1,3})(?![a-z\d])/gu
const episodeRange = /(?<![a-z\d])(?:episode[ ._-]*|ep?)\d{1,3}\s*(?:[-–~至+&～]\s*(?:ep?)?|e)\d{1,3}(?![a-z\d])/u

function uniqueValue<T>(values: Set<T>) {
  return values.size === 1 ? [...values][0] : undefined
}

function episodeInfo(title: string) {
  const notation = title
    .replace(/(?<![a-z\d])(\d{1,2})x(\d{1,3})(?![a-z\d])/gu, ' s$1 e$2')
    .replace(/第\s*(\d{1,2})\s*季/gu, ' s$1 ')
    .replace(/第\s*(\d{1,3})\s*[集话話]/gu, ' e$1 ')
  const seasons = new Set<number>()
  const withoutSeasons = notation.replace(seasonMarker, (_, digits: string) => {
    seasons.add(Number(digits))
    return ' '
  })
  /** 合集可能包含当前季集，只用明确的单季或单集判断冲突。 */
  const episodes = new Set(Array.from(withoutSeasons.matchAll(episodeMarker), match => Number(match[1])))
  return {
    season: seasonRange.test(notation) ? undefined : uniqueValue(seasons),
    episode: seasons.size > 1 || episodeRange.test(withoutSeasons) ? undefined : uniqueValue(episodes),
  }
}

function conflict<T>(left: T | undefined, right: T | undefined) {
  return left !== undefined && right !== undefined && left !== right
}

function parseTitle(name: string) {
  const title = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\.(?:mp4|mkv|avi|mov|wmv|m4v|webm|flv|ts|m2ts|srt|ass|ssa|vtt)$/u, '')
    .replace(/^(?:(?:[a-z\d-]+\.)+[a-z]{2,}@|\[(?:[a-z\d-]+\.)+[a-z]{2,}\]@?)/u, ' ')
  const release = new Set<string>()
  const content = title.replace(releaseTag, (tag) => {
    const codec = tag.replace(channelSuffix, (_, layout: string) => {
      release.add(layout)
      return ''
    }).replace(/[ ._-]/g, '')
    if (codec)
      release.add(codec)
    return ' '
  })
  const words: string[] = content
    .replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, ' $1 ')
    .match(/[\p{L}\p{M}]+|\p{N}+/gu) ?? []
  const year = words.length > 1 ? uniqueValue(new Set(content.match(yearMarker) ?? [])) : undefined
  return { words, release, year, ...episodeInfo(content) }
}

function features(words: string[]) {
  const terms = new Set(words)
  for (let i = 1; i < words.length; i++)
    terms.add(`${words[i - 1]} ${words[i]}`)
  return terms
}

/** 同名的多个字幕版本只计一次词频，避免重复结果改变其它标题的相关度。 */
export function rankSubtitles<T extends SubtitleCandidate>(subtitles: T[], filename: string, keyword = ''): T[] {
  const video = parseTitle(filename)
  const target = features(video.words)
  const hintWords = parseTitle(keyword).words
  const hint = hintWords.join(' ')
  /** 查询编号的四位数字可能落在发行年份范围内。 */
  const videoYear = video.year && hintWords.includes(video.year) ? undefined : video.year
  const byTitle = new Map<string, Set<string>>()
  const candidates = subtitles.map((subtitle) => {
    const candidate = parseTitle(subtitle.label)
    const { words, release } = candidate
    const title = words.join(' ')
    const terms = byTitle.get(title) ?? features(words)
    byTitle.set(title, terms)
    const matchesHint = !!hint && ` ${title} `.includes(` ${hint} `)
    const releaseMatches = [...release].filter(tag => video.release.has(tag)).length
    const conflicts = conflict(videoYear, candidate.year) || conflict(video.season, candidate.season) || conflict(video.episode, candidate.episode)
    return { subtitle, terms, matchesHint, releaseMatches, conflicts }
  })
  const counts = new Map<string, number>()
  for (const terms of byTitle.values()) {
    for (const term of terms)
      counts.set(term, (counts.get(term) ?? 0) + 1)
  }

  const weight = (term: string) => 1 + Math.log((1 + byTitle.size) / (1 + (counts.get(term) ?? 0)))
  const targetWeight = [...target].reduce((total, term) => total + weight(term), 0)
  const ranked = candidates.map((candidate) => {
    let overlap = 0
    let total = targetWeight
    for (const term of candidate.terms) {
      const value = weight(term)
      total += value
      if (target.has(term))
        overlap += value
    }
    /** 发行标签合计最多贡献一个普通词，标题毫无交集时不给分。 */
    const releaseBonus = candidate.releaseMatches / Math.max(1, video.release.size)
    const score = overlap ? 2 * (overlap + releaseBonus) / (total + 2 * releaseBonus) : 0
    return { ...candidate, score }
  })
  return ranked.sort((a, b) =>
    Number(a.conflicts) - Number(b.conflicts)
    || Number(b.subtitle.source === 'Built-in') - Number(a.subtitle.source === 'Built-in')
    || Number(b.matchesHint) - Number(a.matchesHint)
    || b.score - a.score
    || (a.score > 0 ? b.releaseMatches - a.releaseMatches : 0),
  ).map(candidate => candidate.subtitle)
}
