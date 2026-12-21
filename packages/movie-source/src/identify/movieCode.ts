import type { NfoMovie } from '../model/nfo.ts'
import { movieCode } from '@115master/utils'

export interface MovieCodeCandidate {
  id: string
  scene: Record<string, unknown>
  codes: (string | undefined)[]
  titles: (string | undefined)[]
  fingerprintDurations: unknown[]
}

export function parseMovieCode(value: string | undefined): string | undefined {
  const input = value?.trim().toUpperCase()
  if (!input)
    return undefined
  if (/^(?:N\d{4}|\d{4,6}[-_]\d{2,4})$/.test(input))
    return input
  if (/^\d{1,4}[A-Z]{2,5}\d{3,5}$/.test(input))
    return movieCode.getAvNumber(input) ?? undefined
  const compact = input.match(/^([A-Z]{2,15})(\d{2,7})$/)
  if (compact)
    return movieCode.getAvNumber(input) ?? `${compact[1]}-${compact[2]}`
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

export function withFallbackJavId<T extends NfoMovie>(movie: T, code: string): T {
  if (movie.code)
    return movie
  return { ...movie, uniqueIds: [...(movie.uniqueIds ?? []), { type: 'jav', value: code }] }
}

function positiveDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function codePattern(code: string) {
  const parts = code.split(/[-_]/)
  const [prefix, serial] = parts
  if (parts.length !== 2 || !prefix || !/^[A-Z]+$/.test(prefix) || !serial || !/^\d{3,5}$/.test(serial))
    return parts.join('[-_ .]*')

  const compact = new Set([prefix + serial, prefix + serial.padStart(5, '0')])
  const variants = [...compact].filter(value => parseMovieCode(value) === code)
  return [parts.join('[-_ .]+'), ...variants].join('|')
}

export function matchMovieCode(code: string, candidates: MovieCodeCandidate[], duration?: number) {
  const pattern = codePattern(code)
  const exact = new RegExp(`^(?:${pattern})$`, 'i')
  const embedded = new RegExp(`(?<![a-z0-9])(?:${pattern})(?![a-z0-9])`, 'i')
  const matches = new Map<string, MovieCodeCandidate>()
  for (const candidate of candidates) {
    const codes = candidate.codes.filter(value => value !== undefined)
    const matchesCode = codes.length
      ? codes.every(value => exact.test(value) || parseMovieCode(value) === code)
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
