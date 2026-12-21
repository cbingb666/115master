import type { SeriesFamily, SeriesSerialFormat } from './seriesDefinitions.ts'
import { afterDateSeries, beforeDateSeries } from './seriesDefinitions.ts'

interface ExtractionRule {
  readonly pattern: RegExp
  readonly format: (match: RegExpMatchArray) => string
}

const separators = { optional: String.raw`[-_\s]*`, required: String.raw`[-_\s]+` }
const leftBoundaries = { 'non-letter': String.raw`(?<![a-z])`, 'non-alphanumeric': String.raw`(?<![a-z\d])` }

function escapeLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function digits([minimum, maximum]: readonly [number, number]): string {
  return String.raw`\d{${minimum},${maximum}}`
}

function serialPattern(format: SeriesSerialFormat): string {
  switch (format.kind) {
    case 'serial': {
      const tags = format.tags.length ? `(?:(?:${format.tags.map(escapeLiteral).join('|')})${separators.optional})?` : ''
      return `${tags}(${digits(format.digits)})`
    }
    case 'paired-serial':
      return `(${digits(format.firstDigits)})${separators[format.separator]}(${digits(format.secondDigits)})`
    case 'letter-serial':
      return `([a-z]${digits(format.digits)})`
  }
}

function compileSeries(family: SeriesFamily): ExtractionRule {
  const canonicalPrefixes = new Map<string, string>()
  const prefixPatterns: string[] = []
  for (const { prefix, aliases } of family.names) {
    for (const spelling of [prefix, ...aliases]) {
      prefixPatterns.push(spelling.split('-').map(escapeLiteral).join(separators[family.compoundSeparator]))
      canonicalPrefixes.set(spelling.replace(/-/g, ''), prefix)
    }
  }
  const pattern = new RegExp(`${leftBoundaries[family.leftBoundary]}(${prefixPatterns.join('|')})${separators.optional}${serialPattern(family.serial)}(?!\\d)`, 'i')
  return {
    pattern,
    format: ([, rawPrefix, first, second]) => {
      const prefix = canonicalPrefixes.get(rawPrefix.toUpperCase().replace(/[-_\s]/g, ''))
      const serial = family.serial.kind === 'paired-serial' ? `${first}-${second}` : first.toUpperCase()
      return family.serial.kind === 'paired-serial' && family.serial.outputPrefix === 'omit' ? serial : `${prefix}-${serial}`
    },
  }
}

const fc2ParenthesizedRule: ExtractionRule = {
  pattern: /(?<![a-z\d])fc2[\s_-]+(?:(?:uncensored|leaked|ppv)[\s_-]+)*\((\d{6,7})\)/i,
  format: ([, serial]) => `FC2-PPV-${serial}`,
}
const dateRule: ExtractionRule = {
  pattern: /(?<!(?:19|20)\d{6}[-_])(?<!\d)((?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{2})([-_\s]+)(\d{2,3})(?!\d)/,
  format: ([, date, separator, serial]) => `${date}${separator.includes('-') ? '-' : '_'}${serial}`,
}
const mixedPrefixRule: ExtractionRule = {
  pattern: /(?<![a-z\d])((?!s\d\b)[a-z]{1,2}\d{1,2}|[a-z]\d[a-z]{1,3})-(\d{3})(?![a-z\d])/i,
  format: ([, prefix, serial]) => `${prefix.toUpperCase()}-${serial}`,
}
const bareTokyoHotRule: ExtractionRule = {
  pattern: /(?<![a-z\d])(n\d{4})(?![a-z\d])/i,
  format: ([, serial]) => serial.toUpperCase(),
}

/** 按格式优先级匹配，而非按其在文件名中的位置排序。 */
const extractionRules = [
  ...beforeDateSeries.map(compileSeries),
  fc2ParenthesizedRule,
  dateRule,
  ...afterDateSeries.map(compileSeries),
  mixedPrefixRule,
  bareTokyoHotRule,
]

export function extractSpecialNumber(filename: string): string | null {
  for (const { pattern, format } of extractionRules) {
    const match = filename.match(pattern)
    if (match)
      return format(match)
  }
  return null
}

const textRules = extractionRules.map(({ pattern, format }) => ({
  pattern: new RegExp(pattern.source, `${pattern.flags}g`),
  format,
}))

export function* findSpecialNumbers(text: string) {
  for (const { pattern, format } of textRules) {
    for (const match of text.matchAll(pattern))
      yield { index: match.index, text: match[0], avNumber: format(match) }
  }
}
