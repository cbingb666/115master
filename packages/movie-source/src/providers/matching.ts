import type { MovieSourceId } from '../model/types.ts'
import type { MediaLookupQuery } from './types.ts'
import { ScraperError } from '../model/errors.ts'
import { getMemberFlowPolicy } from '../orchestrator/flowPolicy.ts'
import { parseRetryAfter } from '../service/failure.ts'

const TRADITIONAL_TO_SIMPLIFIED_PAIRS = '際际啟启錄录間间諜谍進进擊击劇剧電电夢梦盜盗謎谜殺杀國国愛爱風风雲云龍龙無无雙双語语華华義义戰战場场滅灭劍剑鍊炼術术師师獨独搖摇滾滚馬马麗丽亞亚歐欧來来時时開开關关門门頭头記记實实機机體体點点線线號号聲声樂乐畫画書书話话與与為为這这個个們们後后從从對对會会說说還还過过達达運运遠远選选邊边響响驚惊俠侠傳传紀纪終终絕绝紅红藍蓝銀银鐵铁鋼钢車车軍军醫医藥药聖圣將将園园島岛嶺岭峽峡灣湾漢汉廣广東东長长萬万億亿飛飞鳥鸟魚鱼獸兽貓猫獅狮鷹鹰櫻樱蘭兰葉叶樹树陽阳陰阴晝昼歲岁歷历舊旧殘残傷伤淚泪宮宫飯饭館馆廳厅樓楼橋桥鎮镇鄉乡臺台尋寻環环遊游權权戲戏偵侦蓮莲輝辉讓让賽赛緣缘靈灵膽胆輕轻瘋疯動动飆飙隱隐覺觉榮荣魷鱿獵猎變变檔档復复聯联歸归數数碼码寶宝貝贝學学總总員员監监獄狱贖赎麥麦'

const TRADITIONAL_TO_SIMPLIFIED: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>()
  for (let i = 0; i + 1 < TRADITIONAL_TO_SIMPLIFIED_PAIRS.length; i += 2)
    map.set(TRADITIONAL_TO_SIMPLIFIED_PAIRS[i]!, TRADITIONAL_TO_SIMPLIFIED_PAIRS[i + 1]!)
  return map
})()

function toSimplifiedChars(text: string): string {
  let out = ''
  for (const ch of text)
    out += TRADITIONAL_TO_SIMPLIFIED.get(ch) ?? ch
  return out
}

export function normalizeTitleForMatch(text: string | null | undefined): string {
  if (!text)
    return ''
  return toSimplifiedChars(text.normalize('NFKC'))
    .toLowerCase()
    .replace(/[\s·•:：\-—–_.,，。!?！？'"“”‘’()（）[\]【】《》/\\|×]+/g, '')
    .trim()
}

export function extractSequelNumber(text: string | null | undefined): number | undefined {
  if (!text)
    return undefined
  const normalized = text.normalize('NFKC').trim()
  if (/(?:19|20)\d{2}$/.test(normalized))
    return undefined
  const partMatch = normalized.match(/(?:part|vol\.?|chapter)\s*(two|three|four|five|ii|iii|iv|[2-9v])$/i)
  if (partMatch) {
    const map: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, ii: 2, iii: 3, iv: 4, v: 5 }
    return map[partMatch[1]!.toLowerCase()] ?? Number(partMatch[1])
  }
  const romanMatch = normalized.match(/\s+(ii|iii|iv|v)$/i)
  if (romanMatch) {
    const map: Record<string, number> = { ii: 2, iii: 3, iv: 4, v: 5 }
    return map[romanMatch[1]!.toLowerCase()]
  }
  if (/(?:^|[^a-z\d])(?:season|series)[\s._-]*[2-9]$/i.test(normalized))
    return undefined
  const trailingDigit = normalized.match(/(?:^|[\p{Script=Han}\s:-])([2-9])$/u)
  if (trailingDigit)
    return Number(trailingDigit[1])
  return undefined
}

export function isYearCompatible(
  candidateYear: number | string | undefined | null,
  queryYear: number | undefined,
  tolerance = 1,
): boolean {
  if (queryYear === undefined)
    return true
  if (candidateYear === undefined || candidateYear === null)
    return true
  const parsed = typeof candidateYear === 'number' ? candidateYear : Number(String(candidateYear).slice(0, 4))
  if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2099)
    return true
  return Math.abs(parsed - queryYear) <= tolerance
}

const SEASON_PATTERNS: readonly { pattern: RegExp, kind: 'number' | 'ordinal' }[] = [
  { pattern: /第\s*([零〇一二两三四五六七八九十\d]{1,3})\s*季/u, kind: 'number' },
  { pattern: /(?:^|[^a-z\d])(?:season|series)[\s.:_-]*(\d{1,2})(?![a-z\d])/i, kind: 'number' },
  { pattern: /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i, kind: 'number' },
  { pattern: /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+season\b/i, kind: 'ordinal' },
  { pattern: /(?:^|[^a-z\d])s0?(\d{1,2})(?![a-z\d])/i, kind: 'number' },
]

const ENGLISH_SEASON_ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
}

const CHINESE_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

function parseChineseNumber(raw: string): number | undefined {
  if (/^\d+$/.test(raw))
    return Number(raw)
  if (raw === '十')
    return 10
  if (raw.includes('十')) {
    const [tensPart, onesPart = ''] = raw.split('十')
    const tens = tensPart ? CHINESE_DIGITS[tensPart] : 1
    const ones = onesPart ? CHINESE_DIGITS[onesPart] : 0
    if (tens === undefined || ones === undefined)
      return undefined
    return tens * 10 + ones
  }
  if (raw.length !== 1)
    return undefined
  return CHINESE_DIGITS[raw]
}

export function extractSeasonNumber(...titles: readonly (string | null | undefined)[]): number | undefined {
  for (const title of titles) {
    if (!title)
      continue
    const normalized = title.normalize('NFKC')
    for (const { pattern, kind } of SEASON_PATTERNS) {
      const match = normalized.match(pattern)
      if (!match?.[1])
        continue
      const season = kind === 'ordinal'
        ? ENGLISH_SEASON_ORDINALS[match[1].toLowerCase()]
        : parseChineseNumber(match[1])
      if (season !== undefined && season >= 1 && season <= 99)
        return season
    }
  }
  return undefined
}

export type SeasonLookupQuery = Pick<MediaLookupQuery, 'category' | 'season' | 'title' | 'altTitle'>

export function resolveQuerySeason(query: Pick<MediaLookupQuery, 'season' | 'title' | 'altTitle'>): number | undefined {
  return query.season ?? extractSeasonNumber(query.title, query.altTitle)
}

export function isSeasonCompatible(
  candidateTitles: readonly (string | null | undefined)[],
  query: SeasonLookupQuery,
): boolean {
  if (query.category === 'movie')
    return true
  const querySeason = resolveQuerySeason(query)
  const candidateSeason = extractSeasonNumber(...candidateTitles)
  if (candidateSeason === undefined)
    return true
  if (querySeason === undefined)
    return candidateSeason === 1
  return candidateSeason === querySeason
}

export function seasonMatchBonus(
  candidateTitles: readonly (string | null | undefined)[],
  query: SeasonLookupQuery,
): number {
  const querySeason = resolveQuerySeason(query)
  if (querySeason === undefined)
    return 0
  return extractSeasonNumber(...candidateTitles) === querySeason ? 18 : 0
}

function parseCandidateYear(candidateYear: number | string | undefined | null): number | undefined {
  if (candidateYear === undefined || candidateYear === null)
    return undefined
  const parsed = typeof candidateYear === 'number' ? candidateYear : Number(String(candidateYear).slice(0, 4))
  return Number.isInteger(parsed) && parsed >= 1900 && parsed <= 2099 ? parsed : undefined
}

export function isExactYearMatch(
  candidateYear: number | string | undefined | null,
  queryYear: number | undefined,
): boolean {
  return queryYear !== undefined && parseCandidateYear(candidateYear) === queryYear
}

export type YearLookupQuery = Pick<MediaLookupQuery, 'category' | 'year' | 'season' | 'title' | 'altTitle'>

export function isYearCompatibleForQuery(
  candidateYear: number | string | undefined | null,
  query: YearLookupQuery,
  candidateTitles: readonly (string | null | undefined)[] = [],
): boolean {
  if (query.year === undefined)
    return true
  const parsed = parseCandidateYear(candidateYear)
  if (parsed === undefined)
    return true
  if (query.category === 'movie')
    return parsed === query.year

  const querySeason = resolveQuerySeason(query)
  if (querySeason !== undefined) {
    const candidateSeason = extractSeasonNumber(...candidateTitles)
    if (candidateSeason === querySeason)
      return true
    if (candidateSeason !== undefined)
      return false
  }
  return parsed === query.year
}

export function scoreTitleMatch(
  candidateTitles: readonly (string | null | undefined)[],
  queryTitles: readonly (string | null | undefined)[],
): number {
  const normalizedCandidates = candidateTitles.map(normalizeTitleForMatch).filter(Boolean)
  const normalizedQueries = queryTitles.map(normalizeTitleForMatch).filter(Boolean)
  if (!normalizedCandidates.length || !normalizedQueries.length)
    return 0

  let best = 0
  for (const query of normalizedQueries) {
    for (const candidate of normalizedCandidates) {
      if (candidate === query)
        return 100
      if (candidate.startsWith(query) || query.startsWith(candidate)) {
        const ratio = Math.min(candidate.length, query.length) / Math.max(candidate.length, query.length)
        if (ratio >= 0.5)
          best = Math.max(best, Math.round(70 + ratio * 20))
      }
      else if (candidate.includes(query) || query.includes(candidate)) {
        const ratio = Math.min(candidate.length, query.length) / Math.max(candidate.length, query.length)
        if (ratio >= 0.45)
          best = Math.max(best, Math.round(55 + ratio * 20))
      }
    }
  }
  if (best > 0 && hasSequelMismatch(candidateTitles, queryTitles))
    return 0
  return best
}

export function pickUnambiguousMatch<T extends { id: string }>(
  items: readonly T[],
  scoreCandidate: (item: T) => number | undefined,
): T | undefined {
  let best: { item: T, score: number, ambiguous: boolean } | undefined
  for (const item of items) {
    const score = scoreCandidate(item)
    if (score === undefined)
      continue
    if (!best || score > best.score)
      best = { item, score, ambiguous: false }
    else if (score === best.score && item.id.toLowerCase() !== best.item.id.toLowerCase())
      best.ambiguous = true
  }
  return best && !best.ambiguous ? best.item : undefined
}

const GENERIC_CJK_TITLE_TERMS = [
  '导演剪辑版',
  '剪辑版',
  '剪辑',
  '剪接',
  '混剪',
  '片段',
  '片断',
  '花絮',
  '合集',
  '集锦',
  '精选',
  '精彩',
  '幕后',
  '预告片',
  '预告',
  '片花',
  '抢先看',
  '名场面',
  '高能',
  '录屏',
  '录像',
  '录影',
  '视频',
  '短片',
  '电影',
  '影视',
  '剧集',
  '电视剧',
  '完整版',
  '未删减',
  '无删减',
  '加长版',
  '番外',
  '特辑',
] as const

const GENERIC_CJK_TITLE_PATTERN = new RegExp(GENERIC_CJK_TITLE_TERMS.join('|'), 'gu')

const GENERIC_LATIN_TITLE_TERMS = new Set([
  'clip',
  'clips',
  'compilation',
  'compilations',
  'cut',
  'cuts',
  'edit',
  'edited',
  'edits',
  'excerpt',
  'excerpts',
  'featurette',
  'featurettes',
  'film',
  'films',
  'footage',
  'highlight',
  'highlights',
  'montage',
  'movie',
  'movies',
  'preview',
  'previews',
  'promo',
  'promos',
  'reel',
  'reels',
  'scene',
  'scenes',
  'sequence',
  'sequences',
  'short',
  'shorts',
  'snippet',
  'snippets',
  'teaser',
  'teasers',
  'trailer',
  'trailers',
  'video',
  'videos',
])

const TITLE_GLUE_TERMS = new Set([
  '4k',
  'a',
  'an',
  'and',
  'best',
  'full',
  'hd',
  'new',
  'of',
  'official',
  'or',
  'the',
  'top',
])

export function isLowInformationTitle(title: string | null | undefined): boolean {
  const trimmed = title?.trim()
  if (!trimmed)
    return true
  const normalized = toSimplifiedChars(trimmed.normalize('NFKC')).toLowerCase().replace(/[\p{P}\p{S}\d]+/gu, ' ')
  let residual = ''
  for (const token of normalized.split(/\s+/)) {
    if (!token)
      continue
    const stripped = token.replace(GENERIC_CJK_TITLE_PATTERN, '')
    if (!stripped || GENERIC_LATIN_TITLE_TERMS.has(stripped) || TITLE_GLUE_TERMS.has(stripped))
      continue
    residual += stripped
  }
  return [...residual].length <= 1
}

export type TitleEvidenceQuery = Pick<MediaLookupQuery, 'title' | 'altTitle' | 'explicitIds' | 'year'>

export const LOW_INFORMATION_TITLE_MIN_SCORE = 100

export const NO_YEAR_TITLE_MIN_SCORE = 80

export const MISSING_YEAR_CANDIDATE_TITLE_MIN_SCORE = 80

export function isLowInformationQuery(query: TitleEvidenceQuery): boolean {
  if (query.explicitIds && (query.explicitIds.imdb || query.explicitIds.tmdb || query.explicitIds.douban))
    return false
  const titles = [query.title, query.altTitle]
    .map(title => title?.trim())
    .filter((title): title is string => Boolean(title))
  if (!titles.length)
    return true
  return titles.every(title => isLowInformationTitle(title))
}

export function hasSufficientTitleEvidence(titleScore: number, query: TitleEvidenceQuery): boolean {
  if (titleScore <= 0)
    return false
  if (isLowInformationQuery(query))
    return titleScore >= LOW_INFORMATION_TITLE_MIN_SCORE
  if (query.year === undefined)
    return titleScore >= NO_YEAR_TITLE_MIN_SCORE
  return true
}

export function hasSufficientCandidateEvidence(
  titleScore: number,
  query: TitleEvidenceQuery,
  candidateYear: number | string | undefined | null,
): boolean {
  if (!hasSufficientTitleEvidence(titleScore, query))
    return false
  if (query.year !== undefined && parseCandidateYear(candidateYear) === undefined)
    return titleScore >= MISSING_YEAR_CANDIDATE_TITLE_MIN_SCORE
  return true
}

export function hasSequelMismatch(
  candidateTitles: readonly (string | null | undefined)[],
  queryTitles: readonly (string | null | undefined)[],
): boolean {
  const querySequels = queryTitles.map(extractSequelNumber).filter((n): n is number => n !== undefined)
  const candidateSequels = candidateTitles.map(extractSequelNumber).filter((n): n is number => n !== undefined)
  if (querySequels.length > 0)
    return !querySequels.some(n => candidateSequels.includes(n))
  return candidateSequels.length > 0
}

export function stripHtmlSummary(raw: string | null | undefined): string | undefined {
  if (!raw)
    return undefined
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, '\'')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text || undefined
}

function parseClampedRetryAt(
  header: string | null,
  sourceId?: MovieSourceId,
  now: number = Date.now(),
): number | undefined {
  const trimmed = header?.trim()
  if (!trimmed)
    return undefined
  const parsed = parseRetryAfter(trimmed, now, 0)
  const rawDelayMs = parsed - now
  if (!Number.isFinite(rawDelayMs) || rawDelayMs <= 0)
    return undefined
  if (!sourceId)
    return now + rawDelayMs
  const [minClamp, maxClamp] = getMemberFlowPolicy(sourceId).circuitBreaker.retryAfterClampMs
  const clamped = Math.min(maxClamp, Math.max(minClamp, Math.round(rawDelayMs)))
  return now + clamped
}

export function toProviderHttpError(
  sourceName: string,
  response: Response,
  options: {
    sourceId?: MovieSourceId
    challengeStatuses?: readonly number[]
    challengeLocationPattern?: RegExp
    now?: number
  } = {},
): ScraperError {
  const status = response.status
  const location = response.headers.get('location') ?? undefined
  const policy = options.sourceId ? getMemberFlowPolicy(options.sourceId) : undefined
  const retryAt = parseClampedRetryAt(response.headers.get('retry-after'), options.sourceId, options.now)
  const challengeStatuses = options.challengeStatuses ?? policy?.errorSignals.challengeStatuses

  if (status === 429 || policy?.errorSignals.rateLimitStatuses.includes(status)) {
    return new ScraperError('rate_limited', `${sourceName} 请求过于频繁`, {
      httpStatus: status,
      ...(retryAt !== undefined ? { retryAt } : {}),
      reason: `请求过于频繁（HTTP ${status}）`,
    })
  }

  if (status >= 300 && status < 400) {
    if (options.challengeLocationPattern && location && options.challengeLocationPattern.test(location)) {
      return new ScraperError('challenge', `${sourceName} 触发安全验证`, {
        httpStatus: status,
        ...(retryAt !== undefined ? { retryAt } : {}),
        kind: 'verification',
        reason: `${sourceName} 触发安全验证，已自动切换其他来源`,
      })
    }
    return new ScraperError('challenge', `${sourceName} 返回重定向`, {
      httpStatus: status,
      ...(retryAt !== undefined ? { retryAt } : {}),
      kind: 'redirect',
      reason: '服务器返回重定向，已跳过',
    })
  }

  if (challengeStatuses?.includes(status)) {
    return new ScraperError('challenge', `${sourceName} 访问受限（HTTP ${status}）`, {
      httpStatus: status,
      ...(retryAt !== undefined ? { retryAt } : {}),
      kind: 'verification',
      reason: `访问受限（HTTP ${status}），已自动切换其他来源`,
    })
  }

  if (status === 401 || status === 403) {
    return new ScraperError('unauthorized', `${sourceName} 访问被拒绝（HTTP ${status}）`, {
      httpStatus: status,
      ...(retryAt !== undefined ? { retryAt } : {}),
      reason: `访问被拒绝（HTTP ${status}）`,
    })
  }

  return new ScraperError('network', `${sourceName} 返回 HTTP ${status}`, {
    httpStatus: status,
    ...(retryAt !== undefined ? { retryAt } : {}),
    reason: `服务器返回 HTTP ${status}`,
  })
}
