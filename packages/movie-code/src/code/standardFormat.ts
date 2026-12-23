import { isResolutionMetadata } from './mediaMetadata.ts'
import { getSeries, reservedSeriesPrefixes } from './seriesDictionary.ts'
import { isWesternSceneMarker } from './westernScene.ts'

interface Candidate {
  readonly prefix: string
  readonly rawPrefix: string
  readonly serial: string
  readonly numericPrefix: string
  readonly style: 'compact' | 'separated' | 'spaced'
  readonly index: number
  readonly text: string
  readonly matchedText: string
  readonly before: string
  readonly rest: string
}

const serialSuffixes = {
  literal: ['chinan', 'ch', 'fhdall', 'fhd', 'hd', 'jp', 'pl', 'pic', 'st', 'cb', 'mp4'],
  numbered: [{ prefix: 'hhb', digits: '*' }, { prefix: 'cd', digits: '+' }],
  segment: '[a-dr]',
  title: String.raw`[a-z]+(?=[_’'])`,
}
const baseSuffixAlternatives = [
  ...serialSuffixes.literal,
  ...serialSuffixes.numbered.map(({ prefix, digits }) => `${prefix}\\d${digits}`),
  serialSuffixes.segment,
]
/** 数字不得回溯截短；只接受明确的字幕、分段、画质尾缀，标题尾缀仅用于显式分隔格式。 */
const separatedNumberEnd = `(?:${[...baseSuffixAlternatives, serialSuffixes.title].join('|')})?(?![a-z\\d])`
const compactNumberEnd = `(?:${baseSuffixAlternatives.join('|')})?(?![a-z\\d])`
const inputFormats = [
  { style: 'separated', separator: '[-_]+', prefixMax: 15, minDigits: 2, numberEnd: separatedNumberEnd },
  { style: 'compact', separator: '', prefixMax: 5, minDigits: 3, numberEnd: compactNumberEnd },
  { style: 'spaced', separator: String.raw`\s+`, prefixMax: 5, minDigits: 3, numberEnd: compactNumberEnd },
] satisfies { style: Candidate['style'], separator: string, prefixMax: number, minDigits: number, numberEnd: string }[]
const standardRules = inputFormats.map(({ style, separator, prefixMax, minDigits, numberEnd }) => ({
  style,
  pattern: new RegExp(String.raw`(?:^|[^a-z\d])(\d{0,4})(([a-z]{2,${prefixMax}})${separator}(\d{${minDigits},5}))${numberEnd}`, 'gi'),
}))

const excludedPrefixes = new Set([
  ...reservedSeriesPrefixes,
  'VIP',
  'SZDZ', // 已确认应排除的文件前缀，未推定厂商或场景来源。
  'VIDEO',
  'PHOTO',
  'IMAGE',
  'FILES',
  'HIGH',
  // 常见影视技术标签、外部数据库 ID、剧集/分盘标识与拍摄/录屏前缀，严防误判为番号
  'TMDB',
  'IMDB',
  'DOUBAN',
  'HEVC',
  'AVC',
  'HDR',
  'FPS',
  'DDP',
  'AAC',
  'FLAC',
  'WEB',
  'BLURAY',
  'BDRIP',
  'REMUX',
  'UHD',
  'FHD',
  'MPEG',
  'H264',
  'H265',
  'X264',
  'X265',
  'DISC',
  'PART',
  'VOL',
  'SEASON',
  'EPISODE',
  'OVA',
  'OAD',
  'SCREEN',
  'WECHAT',
  'MMEXPORT',
  'DJI',
  'GOPR',
  'PXL',
  'DCIM',
  'MVIMG',
  'RPREPLAY',
])
const cameraFileNumberPattern = /(?:^|[^a-z\d])(?:img_?|dsc_?|mvi_|mov_|dscn|dscf|ppimg_|_mg_)\d{2,5}(?=$|[^a-z\d])/i
const forumFooterPattern = /^\s*(?:论坛|論壇)(?=\s*(?:[|｜]|$))/
const recordingTimestampPattern = /^_(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])_(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?=$|[^a-z\d])/i
const dateOrTimeRestPattern = /^[-_](?:\d{2}[-_](?:(?:19|20)\d{2}|\d{2})|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[^a-z\d])/
const yearWithMonthDayRestPattern = /^[，,.\s_-]+(?:0?[1-9]|1[0-2])[.月-](?:0?[1-9]|[12]\d|3[01])(?!\d)/
const semverRestPattern = /^\.\d+\.\d+/
const snowflakeTimestampPattern = /^(?:-\d{15,20}[-_(]|(?:\s*-\s*|-likes-)(?:19|20)\d{6}_\d{6})/
const iosRandomBasenamePattern = /^[A-Z]{4}\d{4}$/
const chainedHyphenBeforePattern = /[a-z\d]-$/i

function isParenthesizedHandle(match: RegExpExecArray): boolean {
  return match[0].startsWith('@')
    && /[(（]/.test(match.input.charAt(match.index - 1))
    && /[)）]/.test(match.input.charAt(match.index + match[0].length))
}

function isMixedCasePrefix(rawPrefix: string): boolean {
  return rawPrefix !== rawPrefix.toUpperCase() && rawPrefix !== rawPrefix.toLowerCase()
}

function isBareIosRandomName(filename: string): boolean {
  const bare = filename.replace(/^[\s@]+/, '').replace(/\s*(?:\)?_\(new\)|\(\d+\))$/i, '').trim()
  return iosRandomBasenamePattern.test(bare)
}

function* findCandidates(filename: string): Generator<Candidate> {
  for (const { pattern, style } of standardRules) {
    for (const match of filename.matchAll(pattern)) {
      const rawPrefix = match[3]!
      const prefix = rawPrefix.toUpperCase()
      if (style === 'compact' && isParenthesizedHandle(match) && !getSeries(prefix))
        continue
      const leadingDigits = match[1] ?? ''
      /** 显式分隔格式的三位数字前缀常属于番号本身（如 200GANA-1986），紧凑格式仍视为平台编号。 */
      const numericPrefix = style === 'separated' && leadingDigits.length === 3 ? leadingDigits : ''
      const fixedText = match[2]!
      const index = match.index + match[0].indexOf(fixedText) - numericPrefix.length
      yield {
        prefix,
        rawPrefix,
        serial: match[4]!,
        numericPrefix,
        style,
        index,
        text: `${numericPrefix}${fixedText}`,
        matchedText: match[0],
        before: filename.slice(0, index),
        rest: filename.slice(match.index + match[0].length),
      }
    }
  }
}

function isRejectedCandidate(candidate: Candidate): boolean {
  const { prefix, rawPrefix, serial, style, text, matchedText, before, rest } = candidate
  const series = getSeries(prefix)
  return excludedPrefixes.has(prefix)
    || (prefix.length >= 6 && !text.includes('-'))
    || (prefix.length >= 7 && serial.length < 3)
    || (style === 'spaced' && !series)
    || (!series && isMixedCasePrefix(rawPrefix))
    || (style === 'separated' && serial.length === 2 && chainedHyphenBeforePattern.test(before))
    || isResolutionMetadata(candidate)
    || cameraFileNumberPattern.test(matchedText)
    || isWesternSceneMarker(prefix, serial, style === 'compact')
    || (style === 'compact' && forumFooterPattern.test(rest))
    || dateOrTimeRestPattern.test(rest)
    || (/^20\d{2}$/.test(serial) && yearWithMonthDayRestPattern.test(rest))
    || semverRestPattern.test(rest)
    || snowflakeTimestampPattern.test(rest)
    // 保留既有行为：有补零策略的系列不受录制时间戳过滤影响。
    || (series?.compactSerialNormalization !== 'trim-five-digit-padding' && recordingTimestampPattern.test(rest))
}

function normalizeCandidate({ prefix, serial, style, numericPrefix }: Candidate): string {
  const trimPadding = style === 'compact'
    && serial.length === 5
    && (serial.startsWith('00') || getSeries(prefix)?.compactSerialNormalization === 'trim-five-digit-padding')
  return `${numericPrefix}${prefix}-${trimPadding ? serial.replace(/^0+(?=\d{3})/, '') : serial}`
}

/** 只为已知系列补分隔符，避免任意英文单词或未知全大写尾缀变成编号。 */
function normalizeSeriesTitle(filename: string): string {
  return filename.replace(/(?<![a-z\d])([a-z]{2,6})[ \t]*-[ \t]*(\d{3})(?!\d)/gi, (text, prefix, serial, index) => {
    if (getSeries(prefix)?.prefix !== prefix.toUpperCase())
      return text
    const rest = filename.slice(index + text.length)
    const needsBoundary = /^(?:[sS]|[A-Z][a-z]{2,})(?![a-zA-Z\d])/.test(rest)
    return `${prefix}-${serial}${needsBoundary ? '.' : ''}`
  })
}

/** 显式分隔、紧凑、空格依次匹配；跳过无效候选后继续寻找。 */
export function extractStandardNumber(
  filename: string,
  options?: { hyphenatedOnly?: boolean, rejectUnknownCompact?: boolean },
): string | null {
  const rejectUnknownCompact = Boolean(options?.rejectUnknownCompact) || isBareIosRandomName(filename)
  for (const candidate of findCandidates(normalizeSeriesTitle(filename))) {
    if (options?.hyphenatedOnly && (candidate.style !== 'separated' || !candidate.text.includes('-')))
      continue
    if (rejectUnknownCompact && candidate.style === 'compact' && !getSeries(candidate.prefix))
      continue
    if (!isRejectedCandidate(candidate))
      return normalizeCandidate(candidate)
  }
  return null
}

export function* findStandardNumbers(text: string) {
  for (const candidate of findCandidates(text)) {
    if (!isRejectedCandidate(candidate))
      yield { index: candidate.index, text: candidate.text, avNumber: normalizeCandidate(candidate) }
  }
}
