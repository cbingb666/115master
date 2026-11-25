import { time as timeUtils } from '@115master/utils'

export interface CueCharTiming {
  text: string
  start: number
  scale: number
}

export interface CueMatchRange {
  start: number
  end: number
  match: number
}

export type CueTextRun
  = | { kind: 'newline' }
    | { kind: 'chars', match?: number, chars: readonly CueCharTiming[] }

interface WeightedGrapheme {
  text: string
  weight: number
  match?: number
}

const WHITESPACE_RE = /\s/
const PUNCTUATION_RE = /[，。！？、；：,.!?;:…]/
const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/
const LATIN_RE = /[A-Z]/i

const graphemeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : undefined

function segmentGraphemes(line: string): string[] {
  if (!line)
    return []
  if (graphemeSegmenter)
    return Array.from(graphemeSegmenter.segment(line), segment => segment.segment)
  return Array.from(line)
}

function charWeight(char: string): number {
  if (WHITESPACE_RE.test(char))
    return 0.22
  if (PUNCTUATION_RE.test(char))
    return 1.5
  if (CJK_RE.test(char))
    return 1.0
  return 0.45
}

function isBilingualCue(lines: readonly string[]): boolean {
  const nonEmpty = lines.filter(line => line.trim().length > 0)
  if (nonEmpty.length < 2)
    return false
  const hasCjkLine = nonEmpty.some(line => CJK_RE.test(line))
  const hasLatinOnlyLine = nonEmpty.some(line => LATIN_RE.test(line) && !CJK_RE.test(line))
  return hasCjkLine && hasLatinOnlyLine
}

function pushRunsFromTimedChars(
  runs: CueTextRun[],
  items: readonly WeightedGrapheme[],
  totalWeight: number,
  initialAccumulated: number,
): number {
  let accumulated = initialAccumulated
  let currentMatch: number | undefined
  let currentChars: CueCharTiming[] = []

  const flush = () => {
    if (!currentChars.length)
      return
    runs.push(
      currentMatch !== undefined
        ? { kind: 'chars', match: currentMatch, chars: currentChars }
        : { kind: 'chars', chars: currentChars },
    )
    currentChars = []
  }

  for (const item of items) {
    if (currentChars.length && item.match !== currentMatch)
      flush()
    currentMatch = item.match
    const normalizedWeight = item.weight / totalWeight
    currentChars.push({
      text: item.text,
      start: accumulated / totalWeight,
      scale: 1 / normalizedWeight,
    })
    accumulated += item.weight
  }
  flush()
  return accumulated
}

export function buildCueTextTiming(text: string, matches?: readonly CueMatchRange[]): CueTextRun[] {
  if (!text)
    return []

  const lines = text.split('\n')
  const bilingual = isBilingualCue(lines)
  const lineGraphemes: WeightedGrapheme[][] = []
  let offset = 0
  let matchCursor = 0

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]!
    const graphemes = segmentGraphemes(line)
    const weighted: WeightedGrapheme[] = []
    for (const grapheme of graphemes) {
      const charStart = offset
      const charEnd = offset + grapheme.length
      offset = charEnd
      let match: number | undefined
      if (matches?.length) {
        while (matchCursor < matches.length && matches[matchCursor]!.end <= charStart)
          matchCursor++
        if (matchCursor < matches.length && matches[matchCursor]!.start < charEnd)
          match = matches[matchCursor]!.match
      }
      weighted.push({ text: grapheme, weight: charWeight(grapheme), match })
    }
    lineGraphemes.push(weighted)
    if (lineIndex < lines.length - 1)
      offset += 1
  }

  const runs: CueTextRun[] = []
  if (bilingual) {
    for (let lineIndex = 0; lineIndex < lineGraphemes.length; lineIndex++) {
      if (lineIndex > 0)
        runs.push({ kind: 'newline' })
      const items = lineGraphemes[lineIndex]!
      if (!items.length)
        continue
      const lineWeight = items.reduce((sum, item) => sum + item.weight, 0)
      pushRunsFromTimedChars(runs, items, lineWeight, 0)
    }
    return runs
  }

  const totalWeight = lineGraphemes.reduce(
    (sum, line) => sum + line.reduce((lineSum, item) => lineSum + item.weight, 0),
    0,
  )
  let accumulated = 0
  for (let lineIndex = 0; lineIndex < lineGraphemes.length; lineIndex++) {
    if (lineIndex > 0)
      runs.push({ kind: 'newline' })
    const items = lineGraphemes[lineIndex]!
    if (!items.length)
      continue
    accumulated = pushRunsFromTimedChars(runs, items, totalWeight, accumulated)
  }
  return runs
}

export function cueElapsedProgress(currentTimeSeconds: number, startSeconds: number, endSeconds: number): number {
  const startMs = timeUtils.secondsToMilliseconds(startSeconds)
  const endMs = timeUtils.secondsToMilliseconds(endSeconds)
  const durationMs = endMs - startMs
  if (durationMs <= 0)
    return 1
  const elapsedMs = timeUtils.secondsToMilliseconds(currentTimeSeconds, 'none') - startMs
  const progress = elapsedMs / durationMs
  if (!Number.isFinite(progress) || progress <= 0)
    return 0
  if (progress >= 1)
    return 1
  return progress
}
