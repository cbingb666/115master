import { isResolutionMetadata } from './mediaMetadata.ts'
import { getSeries, reservedSeriesPrefixes } from './seriesDictionary.ts'
import { isWesternSceneMarker } from './westernScene.ts'

interface Candidate {
  readonly prefix: string
  readonly serial: string
  readonly style: 'compact' | 'separated' | 'spaced'
  readonly index: number
  readonly text: string
  readonly matchedText: string
  readonly rest: string
}

const serialSuffixes = {
  literal: ['chinan', 'ch', 'fhdall', 'fhd', 'hd', 'jp', 'pl', 'pic', 'st', 'cb'],
  numbered: [{ prefix: 'hhb', digits: '*' }, { prefix: 'cd', digits: '+' }],
  segment: '[a-dr]',
  title: String.raw`[a-z]+(?=[_’'])`,
}
const suffixAlternatives = [
  ...serialSuffixes.literal,
  ...serialSuffixes.numbered.map(({ prefix, digits }) => `${prefix}\\d${digits}`),
  serialSuffixes.segment,
  serialSuffixes.title,
]
/** 数字不得回溯截短；只接受明确的字幕、分段、画质或标题尾缀。 */
const numberEnd = `(?:${suffixAlternatives.join('|')})?(?![a-z\\d])`
const inputFormats = [
  { style: 'separated', separator: '[-_]+' },
  { style: 'compact', separator: '' },
  { style: 'spaced', separator: String.raw`\s+` },
] satisfies { style: Candidate['style'], separator: string }[]
const standardRules = inputFormats.map(({ style, separator }) => ({
  style,
  pattern: new RegExp(String.raw`(?:^|[^a-z\d])\d*(([a-z]{2,5})${separator}(\d{2,5}))${numberEnd}`, 'gi'),
}))

const excludedPrefixes = new Set([
  ...reservedSeriesPrefixes,
  'VIP',
  'TITLE',
  'SZDZ', // 已确认应排除的文件前缀，未推定厂商或场景来源。
])
const cameraPrefixes = ['img_', 'dsc_', 'mvi_', 'dscn', 'dscf']
const cameraFileNumberPattern = new RegExp(String.raw`(?:^|[^a-z\d])(?:${cameraPrefixes.join('|')})\d{4,5}(?=$|[^a-z\d])`, 'i')
const forumFooterPattern = /^\s*(?:论坛|論壇)(?=\s*(?:[|｜]|$))/
const recordingTimestampPattern = /^_(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])_(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?=$|[^a-z\d])/i

function isParenthesizedHandle(match: RegExpExecArray): boolean {
  return match[0].startsWith('@')
    && /[(（]/.test(match.input.charAt(match.index - 1))
    && /[)）]/.test(match.input.charAt(match.index + match[0].length))
}

function* findCandidates(filename: string): Generator<Candidate> {
  for (const { pattern, style } of standardRules) {
    for (const match of filename.matchAll(pattern)) {
      const prefix = match[2].toUpperCase()
      if (style === 'compact' && isParenthesizedHandle(match) && !getSeries(prefix))
        continue
      yield {
        prefix,
        serial: match[3],
        style,
        index: match.index + match[0].indexOf(match[1]),
        text: match[1],
        matchedText: match[0],
        rest: filename.slice(match.index + match[0].length),
      }
    }
  }
}

function isRejectedCandidate(candidate: Candidate): boolean {
  const { prefix, serial, style, matchedText, rest } = candidate
  return excludedPrefixes.has(prefix)
    || isResolutionMetadata(candidate)
    || cameraFileNumberPattern.test(matchedText)
    || isWesternSceneMarker(prefix, serial, style === 'compact')
    || (style === 'compact' && forumFooterPattern.test(rest))
    // 保留既有行为：有补零策略的系列不受录制时间戳过滤影响。
    || (getSeries(prefix)?.compactSerialNormalization !== 'trim-five-digit-padding' && recordingTimestampPattern.test(rest))
}

function normalizeCandidate({ prefix, serial, style }: Candidate): string {
  const trimPadding = style === 'compact'
    && serial.length === 5
    && getSeries(prefix)?.compactSerialNormalization === 'trim-five-digit-padding'
  return `${prefix}-${trimPadding ? serial.replace(/^0+(?=\d{3})/, '') : serial}`
}

/** 显式分隔、紧凑、空格依次匹配；跳过无效候选后继续寻找。 */
export function extractStandardNumber(filename: string): string | null {
  for (const candidate of findCandidates(filename)) {
    if (!isRejectedCandidate(candidate))
      return normalizeCandidate(candidate)
  }
  return null
}

export function* findStandardNumbers(text: string) {
  for (const candidate of findCandidates(text)) {
    if (candidate.style === 'spaced' && !getSeries(candidate.prefix))
      continue
    if (!isRejectedCandidate(candidate))
      yield { index: candidate.index, text: candidate.text, avNumber: normalizeCandidate(candidate) }
  }
}
