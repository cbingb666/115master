export interface SrtCue {
  readonly start: number
  readonly end: number
  readonly text: string
}

type TimingLine
  = | { kind: 'timing', start: number, end: number }
    | { kind: 'broken' }
    | { kind: 'text' }

interface SrtAnchor {
  timingLine: number
  boundaryLine: number
  ordinal: number | undefined
  timing: Exclude<TimingLine, { kind: 'text' }>
}

const blankLine = /^[ \t\f]*$/
const clockShape = /^[-+]?(?:\d+|NaN|Infinity)[:.](?:\d+|NaN|Infinity)[:.,،;]/

function srtSeconds(value: string): number | undefined {
  const full = value.match(/^(\d+)([:.])(\d{1,2})\2(\d{1,2})(?:[,.،](\d{1,3})|[:;](\d{3}))?$/)
  const short = full ? undefined : value.match(/^(\d{1,2}):(\d{1,2})[,.،](\d{1,3})$/)
  const parts = full
    ? [full[1], full[3], full[4], full[5] ?? full[6] ?? '']
    : short ? ['0', short[1], short[2], short[3]] : undefined
  if (!parts)
    return undefined

  const [hours, minutes, seconds] = parts.slice(0, 3).map(Number)
  const milliseconds = ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(parts[3].padEnd(3, '0'))
  if (minutes >= 60 || seconds >= 60 || !Number.isFinite(milliseconds))
    return undefined

  return milliseconds / 1000
}

function classifyTiming(line: string, hasOrdinal: boolean): TimingLine {
  let startIndex = 0
  let endIndex = line.length
  while (startIndex < endIndex && /[ \t\f\u200B\uFEFF]/.test(line[startIndex]))
    startIndex++
  while (endIndex > startIndex && /[ \t\f\u200B\uFEFF]/.test(line[endIndex - 1]))
    endIndex--
  const normalized = line.slice(startIndex, endIndex)
  const arrow = /--?[ \t]*>/.exec(normalized)
  if (!arrow)
    return { kind: 'text' }

  const startText = normalized.slice(0, arrow.index).trim()
  const endText = normalized.slice(arrow.index + arrow[0].length).replace(/X1:\d+[ \t]+X2:\d+[ \t]+Y1:\d+[ \t]+Y2:\d+$/, '').trim()
  const start = srtSeconds(startText)
  const end = srtSeconds(endText)
  if (start !== undefined && end !== undefined)
    return end > start ? { kind: 'timing', start, end } : { kind: 'broken' }

  const startClock = clockShape.test(startText)
  const endClock = clockShape.test(endText)
  return (startClock && endClock) || (hasOrdinal && (startClock || endClock))
    ? { kind: 'broken' }
    : { kind: 'text' }
}

/** 以时间行为边界恢复 SRT，保留正文内的空行与原始字符。 */
export function parseSrt(source: string): SrtCue[] {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const anchors: SrtAnchor[] = []
  let previousNonblankLine = -1
  for (const [lineIndex, line] of lines.entries()) {
    if (blankLine.test(line))
      continue

    const previousAnchor = anchors[anchors.length - 1]
    const candidate = previousNonblankLine >= 0 && /^\d+$/.test(lines[previousNonblankLine].trim())
      ? Number(lines[previousNonblankLine].trim())
      : undefined
    const separated = previousNonblankLine === 0 || (previousNonblankLine > 0 && blankLine.test(lines[previousNonblankLine - 1]))
    const consecutive = previousAnchor?.ordinal !== undefined
      && candidate === previousAnchor.ordinal + 1
      && previousNonblankLine > previousAnchor.timingLine + 1
    const ordinal = candidate !== undefined && Number.isSafeInteger(candidate) && (separated || !previousAnchor || consecutive)
      ? candidate
      : undefined
    const timing = classifyTiming(line, ordinal !== undefined)
    if (timing.kind !== 'text') {
      anchors.push({
        timingLine: lineIndex,
        boundaryLine: ordinal === undefined ? lineIndex : previousNonblankLine,
        ordinal,
        timing,
      })
    }
    previousNonblankLine = lineIndex
  }

  const cues: SrtCue[] = []
  for (const [index, anchor] of anchors.entries()) {
    if (anchor.timing.kind !== 'timing')
      continue

    let startLine = anchor.timingLine + 1
    let endLine = anchors[index + 1]?.boundaryLine ?? lines.length
    while (startLine < endLine && blankLine.test(lines[startLine]))
      startLine++
    while (endLine > startLine && blankLine.test(lines[endLine - 1]))
      endLine--
    if (startLine < endLine)
      cues.push({ start: anchor.timing.start, end: anchor.timing.end, text: lines.slice(startLine, endLine).join('\n') })
  }
  return cues
}
