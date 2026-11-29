/// <reference lib="es2022.intl" />

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const words = new Intl.Segmenter(undefined, { granularity: 'word' })

const COMPOUND_EXTENSION = /\.(?:tar\.(?:gz|bz2|xz|zst|lz4|lz)|part\d+\.rar|user\.js|d\.ts|(?:zh(?:-hans|-hant|-cn|-tw)?|chs|cht|jpn|eng|chs&eng|jpn&chs|cht&jpn)\.(?:ass|srt|vtt|ssa))$/i
const SINGLE_EXTENSION = /\.([a-z0-9]{1,8})$/i
const WIDE_GRAPHEME = /[\p{Extended_Pictographic}\u1100-\u115F\u2E80-\u303E\u3040-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/u
const TAIL_DELIMITERS = new Set(['_', '-', '.', '[', ']', '(', ')', ' '])
const TAIL_OPEN_BRACKETS = new Set(['[', '('])

const DASH_JOIN_PATTERN = /(?<=[\p{L}\p{M}\p{N}])([-‐–−－])(?=\p{Nd})/gu
const AT_BREAK_PATTERN = /(?<=[\p{L}\p{M}\p{N}])[@＠](?=[\p{L}\p{N}])/gu
const UNDERSCORE_BREAK_PATTERN = /(?<=[\p{L}\p{M}\p{N}])(?=[_＿]+[\p{L}\p{N}])/gu
const ADJACENT_BRACKET_BREAK_PATTERN = /(?<=[\]】)）])(?=[[【(（])/gu
const OPEN_BRACKET_BREAK_PATTERN = /(?<=[\p{L}\p{M}\p{N}])(?=[[【（])/gu
const SLASH_BREAK_PATTERN = /[/\\](?=[^\s/\\])/gu
const WORD_CHARS_ONLY = /^[\p{L}\p{M}\p{N}]+$/u
const VERSION_PREFIX = /(?:^|[^\p{L}\p{N}])v\d+$/iu
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u
const MAX_CONSECUTIVE_DASH_JOINS = 2

export type FileNameWrapPart
  = | { kind: 'text', text: string, start: number }
    | { kind: 'break' | 'join', offset: number }

export interface SplitFileNameOptions {
  directory?: boolean
  maxTailWidth?: number
}

export interface FileNameMatchSplit {
  before: string
  match: string
  after: string
  tail: string
}

export function displayWidth(text: string): number {
  let width = 0
  for (const { segment } of graphemes.segment(text))
    width += WIDE_GRAPHEME.test(segment) ? 2 : 1
  return width
}

function findExtensionStart(name: string, basenameStart: number): number {
  const basename = name.slice(basenameStart)
  const compound = COMPOUND_EXTENSION.exec(basename)
  if (compound && compound.index > 0)
    return basenameStart + compound.index

  const single = SINGLE_EXTENSION.exec(basename)
  if (single && single.index > 0) {
    const extBody = single[1]
    if (/[a-z]/i.test(extBody) || /^\d{1,3}$/.test(extBody))
      return basenameStart + single.index
  }

  return name.length
}

/** Describe optional breaks and joined parts at their original string offsets. */
export function getFileNameWrapParts(name: string, { directory = false } = {}): FileNameWrapPart[] {
  const basenameStart = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1
  const extStart = directory ? name.length : findExtensionStart(name, basenameStart)
  const stem = name.slice(0, extStart)
  const ext = name.slice(extStart)
  const marks = new Map<number, 'break' | 'join'>()

  let prevDashEnd = -1
  let consecutiveDashes = 0
  for (const match of stem.matchAll(DASH_JOIN_PATTERN)) {
    const end = match.index + match[1].length
    if (prevDashEnd !== -1 && WORD_CHARS_ONLY.test(stem.slice(prevDashEnd, match.index)))
      consecutiveDashes += 1
    else
      consecutiveDashes = 1

    prevDashEnd = end
    if (consecutiveDashes <= MAX_CONSECUTIVE_DASH_JOINS && end > 0 && end < stem.length)
      marks.set(end, 'join')
  }

  const addBreak = (offset: number) => {
    if (offset > 0 && offset < stem.length && !marks.has(offset))
      marks.set(offset, 'break')
  }

  for (const match of stem.matchAll(AT_BREAK_PATTERN))
    addBreak(match.index + match[0].length)
  for (const match of stem.matchAll(UNDERSCORE_BREAK_PATTERN))
    addBreak(match.index)
  for (const match of stem.matchAll(ADJACENT_BRACKET_BREAK_PATTERN))
    addBreak(match.index)
  for (const match of stem.matchAll(OPEN_BRACKET_BREAK_PATTERN))
    addBreak(match.index)
  for (const match of stem.matchAll(SLASH_BREAK_PATTERN))
    addBreak(match.index + 1)

  const stemBasename = stem.slice(basenameStart)
  let dotCount = 0
  for (let i = 0; i < stemBasename.length; i++) {
    if (stemBasename[i] === '.')
      dotCount += 1
  }
  if (dotCount >= 2) {
    for (let i = basenameStart + 1; i < stem.length - 1; i++) {
      if (stem[i] !== '.')
        continue
      const nextCodePoint = stem.codePointAt(i + 1)
      if (nextCodePoint === undefined || !LETTER_OR_NUMBER.test(String.fromCodePoint(nextCodePoint)))
        continue
      const beforeDot = stem.slice(basenameStart, i)
      if (VERSION_PREFIX.test(beforeDot))
        continue
      addBreak(i + 1)
    }
  }

  const parts: FileNameWrapPart[] = []
  const offsets = [...marks.keys()].sort((a, b) => a - b)
  let cursor = 0
  for (const offset of offsets) {
    if (offset > cursor)
      parts.push({ kind: 'text', text: stem.slice(cursor, offset), start: cursor })
    parts.push({ kind: marks.get(offset)!, offset })
    cursor = offset
  }
  if (cursor < stem.length || (!stem && !ext))
    parts.push({ kind: 'text', text: stem.slice(cursor), start: cursor })

  if (ext) {
    if (extStart > 0 && !/[\s/\\]/.test(name[extStart - 1]))
      parts.push({ kind: 'join', offset: extStart })
    parts.push({ kind: 'text', text: ext, start: extStart })
  }

  return parts
}

function findStemTailStart(stem: string, extWidth: number, maxTailWidth: number): number {
  const segments = Array.from(graphemes.segment(stem))
  if (segments.length === 0)
    return 0

  const hasExt = extWidth > 0
  if (hasExt && extWidth >= maxTailWidth - 2)
    return stem.length

  const maxLookback = Math.min(6, segments.length - 1)
  for (let count = 2; count <= maxLookback; count++) {
    const startSegIndex = segments.length - count
    const delimSegIndex = startSegIndex - 1
    if (delimSegIndex <= 0)
      continue
    const delimChar = segments[delimSegIndex].segment
    if (!TAIL_DELIMITERS.has(delimChar))
      continue

    if (TAIL_OPEN_BRACKETS.has(delimChar) && count + 1 <= 6 && delimSegIndex > 0) {
      const withBracketStart = segments[delimSegIndex].index
      if (displayWidth(stem.slice(withBracketStart)) + extWidth <= maxTailWidth)
        return withBracketStart
    }

    const candidateStart = segments[startSegIndex].index
    if (displayWidth(stem.slice(candidateStart)) + extWidth <= maxTailWidth)
      return candidateStart
  }

  let fallbackCount = Math.min(3, segments.length)
  while (fallbackCount > 0) {
    const candidateStart = segments[segments.length - fallbackCount].index
    if (displayWidth(stem.slice(candidateStart)) + extWidth <= maxTailWidth)
      return candidateStart
    fallbackCount -= 1
  }

  return stem.length
}

export function splitFileName(name: string, { directory = false, maxTailWidth = 14 }: SplitFileNameOptions = {}) {
  const basenameStart = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1
  const stemEnd = directory ? name.length : findExtensionStart(name, basenameStart)
  const stem = name.slice(basenameStart, stemEnd)
  const extWidth = displayWidth(name.slice(stemEnd))
  const tailStart = findStemTailStart(stem, extWidth, maxTailWidth)
  /** Preserve letter shaping inside a Unicode word while allowing cuts between ideographs. */
  const word = tailStart > 0 && tailStart < stem.length && /\P{ASCII}/u.test(stem)
    ? words.segment(stem).containing(tailStart)
    : undefined
  const splitIndex = word?.isWordLike && word.index < tailStart && /[^\p{ASCII}\p{Ideographic}]/u.test(word.segment)
    ? stemEnd
    : basenameStart + tailStart
  return { start: name.slice(0, splitIndex), end: name.slice(splitIndex) }
}

export function splitFileNameForMatch(
  name: string,
  matchStart: number,
  matchEnd: number,
  options?: SplitFileNameOptions,
): FileNameMatchSplit | null {
  if (matchStart < 0 || matchEnd <= matchStart || matchEnd > name.length)
    return null

  const { start, end } = splitFileName(name, options)
  if (!start || matchStart < 10 || matchStart >= start.length)
    return null

  const before = name.slice(0, matchStart)
  const match = name.slice(matchStart, matchEnd)
  const after = matchEnd < start.length ? name.slice(matchEnd, start.length) : ''
  const tail = matchEnd < start.length ? end : name.slice(matchEnd)
  return { before, match, after, tail }
}

export function formatFileNameSummary(name: string, maxGraphemes = 30): string {
  if (maxGraphemes <= 1)
    return name ? '…' : ''

  const allSegments = Array.from(graphemes.segment(name), part => part.segment)
  if (allSegments.length <= maxGraphemes)
    return name

  if (maxGraphemes === 2)
    return `${allSegments[0]}…`

  const budget = maxGraphemes - 1
  const { start, end } = splitFileName(name)
  if (!start || !end) {
    const tailCount = Math.max(1, budget - Math.ceil(budget * 0.65))
    const headCount = budget - tailCount
    return `${allSegments.slice(0, headCount).join('')}…${allSegments.slice(-tailCount).join('')}`
  }

  const endSegments = Array.from(graphemes.segment(end), part => part.segment)
  const tailCount = Math.min(endSegments.length, Math.max(1, Math.floor(budget * 0.45)), budget - 1)
  const headCount = budget - tailCount
  return `${allSegments.slice(0, headCount).join('')}…${endSegments.slice(-tailCount).join('')}`
}

export function formatFileNameListSummary(names: readonly string[], maxItems = 2, maxGraphemes = 30): string {
  if (names.length === 0)
    return ''
  const shown = names.slice(0, maxItems).map(name => formatFileNameSummary(name, maxGraphemes))
  const joined = shown.join('、')
  return names.length > maxItems ? `${joined} 等 ${names.length} 个文件` : joined
}

export function renderFileNameToElement(
  container: HTMLElement,
  name: string,
  options?: { directory?: boolean, startClass?: string },
) {
  const { start, end } = splitFileName(name, { directory: options?.directory })
  const doc = container.ownerDocument
  container.dir = 'auto'
  container.title = name
  container.setAttribute('aria-label', name)

  const startEl = doc.createElement('span')
  startEl.className = options?.startClass ?? 'min-w-0 truncate'

  if (!start || !end) {
    startEl.textContent = name
    container.replaceChildren(startEl)
    return
  }

  startEl.textContent = start
  const tailEl = doc.createElement('bdi')
  tailEl.className = 'app-file-name-tail'
  tailEl.textContent = end
  container.replaceChildren(startEl, tailEl)
}
