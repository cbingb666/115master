import { getAvNumber } from '../code/index.ts'
import { areMovieCodesEquivalent } from '../code/normalize.ts'

export interface MovieCodeCandidate {
  id: string
  scene: Record<string, unknown>
  codes: (string | undefined)[]
  titles: (string | undefined)[]
  fingerprintDurations: unknown[]
}

export function parseMovieCode(value: string | undefined): string | undefined {
  const input = value?.normalize('NFKC').trim().toUpperCase()
  if (!input)
    return undefined
  if (/^(?:N\d{4}|\d{4,6}[-_]\d{2,4})$/.test(input))
    return input
  if (/^\d{1,4}[A-Z]{2,5}\d{3,5}$/.test(input))
    return getAvNumber(input) ?? undefined
  const compact = input.match(/^([A-Z]{2,15})(\d{2,7})$/)
  if (compact)
    return getAvNumber(input) ?? `${compact[1]}-${compact[2]}`
  /** 带地区/厂商数字前缀的番号（如 200GANA-1986 / 200 GANA 1986）保留完整前缀。 */
  const numericPrefixed = input.match(/^(\d{3})[\s_-]*([A-Z]{2,15})[\s_-]+([A-Z]?\d{2,7}(?:-\d{3})?)$/)
  if (numericPrefixed)
    return `${numericPrefixed[1]}${numericPrefixed[2]}-${numericPrefixed[3]}`
  const code = input.replace(/[ _]+/g, '-')
  if (/^(?:[A-Z][A-Z\d]{0,14}|FC2-PPV|TOKYO-HOT|MDX?-NS|MKY-NS|XXX-AV)-[A-Z]?\d{2,7}(?:-\d{3})?$/.test(code))
    return code
  return undefined
}

export function requireMovieCode(input: string): string {
  const code = parseMovieCode(input)
  if (!code)
    throw new Error('影片查询需要有效的番号')
  return code
}

function positiveDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** 紧凑写法中的三位数字厂商前缀会被 getAvNumber 当成平台前缀丢弃，匹配时需保留该证据以区分不同前缀。 */
function parseMovieCodeForMatch(value: string | undefined): string | undefined {
  const raw = value?.normalize('NFKC').trim().toUpperCase()
  const parsed = parseMovieCode(raw)
  if (!raw || !parsed)
    return parsed
  const compactPrefixed = raw.match(/^(\d{3})[A-Z]{2,5}\d{3,5}$/)
  if (compactPrefixed && !parsed.startsWith(compactPrefixed[1]))
    return `${compactPrefixed[1]}${parsed}`
  return parsed
}

function movieCodeAliases(code: string): string[] {
  const normalized = parseMovieCode(code) ?? code.trim().toUpperCase()
  const aliases = new Set([normalized])
  const short = normalized.replace(/^\d{3}(?=[A-Z]{2,}[\s_-]*\d)/, '')
  if (short && short !== normalized)
    aliases.add(short)
  return [...aliases]
}

function codePattern(code: string, allowNumericPrefix: boolean) {
  const patterns = new Set<string>()
  for (const alias of movieCodeAliases(code)) {
    const parts = alias.split(/[-_]/)
    const [prefix, serial] = parts
    if (parts.length === 2 && prefix && /^[A-Z]+$/.test(prefix) && serial && /^\d{3,5}$/.test(serial)) {
      const separated = parts.join('[-_ .]+')
      const prefixPattern = allowNumericPrefix ? '(?:\\d{3})?' : ''
      patterns.add(`${prefixPattern}${separated}`)
      const compact = new Set([prefix + serial, prefix + serial.padStart(5, '0')])
      for (const value of [...compact]) {
        if (areMovieCodesEquivalent(parseMovieCode(value), code))
          patterns.add(`${prefixPattern}${value}`)
      }
    }
    else {
      patterns.add(parts.join('[-_ .]*'))
    }
  }
  return [...patterns].join('|')
}

export function matchMovieCode(code: string, candidates: MovieCodeCandidate[], duration?: number) {
  const expectedCode = parseMovieCodeForMatch(code) ?? code.normalize('NFKC').trim().toUpperCase()
  const hasNumericPrefix = /^\d{3}[A-Z]{2}/.test(expectedCode)
  const pattern = codePattern(expectedCode, !hasNumericPrefix)
  const embedded = new RegExp(`(?<![a-z0-9])(?:${pattern})(?![a-z0-9])`, 'i')
  const matches = new Map<string, MovieCodeCandidate>()
  for (const candidate of candidates) {
    const codes = candidate.codes.filter(value => value !== undefined)
    const matchesCode = codes.length
      ? codes.every(value => areMovieCodesEquivalent(parseMovieCodeForMatch(value) ?? value, expectedCode))
      : candidate.titles.some(value => value && embedded.test(value))
    if (matchesCode)
      matches.set(candidate.id, candidate)
  }

  return selectUniqueDurationMatch(matches, duration)
}

function selectUniqueDurationMatch(matches: Map<string, MovieCodeCandidate>, duration?: number) {
  const compatible = []
  for (const { id, scene, fingerprintDurations } of matches.values()) {
    const durations = [scene.duration, ...fingerprintDurations].filter(positiveDuration)
    if (positiveDuration(duration) && durations.length) {
      const seconds = durations.find(value => Math.abs(value - duration) <= Math.max(5, duration * 0.01))
      if (seconds !== undefined)
        compatible.push({ id, scene, seconds })
    }
    else if (matches.size === 1) {
      return { id, scene, seconds: durations[0] }
    }
  }
  return compatible.length === 1 ? compatible[0] : undefined
}
