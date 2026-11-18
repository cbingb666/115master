const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const words = new Intl.Segmenter(undefined, { granularity: 'word' })

/** Join identifier dashes, and allow breaks after @ and before underscores. */
const wrapPoints = /(?<=[\p{L}\p{M}\p{N}])(?:(?<dash>[-‐–−－])(?=\p{Nd})|[@＠](?=[\p{L}\p{N}])|(?=[_＿]+[\p{L}\p{N}]))/gu
const shortFileEnding = /(?:(?:[_＿]|(?<=\s))[\p{L}\p{M}\p{N}]{1,8}|(?<=[^./\\\s]))\.[\p{L}\p{N}]{1,8}$/u

type FileNameWrapPart
  = | { kind: 'text' | 'ending', text: string, start: number }
    | { kind: 'break' | 'join', offset: number }

/** Describe optional breaks and joined parts at their original string offsets. */
export function getFileNameWrapParts(name: string, { directory = false } = {}): FileNameWrapPart[] {
  const ending = directory ? null : shortFileEnding.exec(name)
  const stem = name.slice(0, ending?.index)
  const parts: FileNameWrapPart[] = []
  let start = 0

  for (const match of stem.matchAll(wrapPoints)) {
    const end = match.index + match[0].length
    parts.push({ kind: 'text', text: stem.slice(start, end), start })
    parts.push({ kind: match.groups?.dash ? 'join' : 'break', offset: end })
    start = end
  }
  parts.push({ kind: 'text', text: stem.slice(start), start })
  if (ending) {
    if (ending[0].startsWith('.'))
      parts.push({ kind: 'join', offset: ending.index })
    parts.push({ kind: 'ending', text: name.slice(ending.index), start: ending.index })
  }
  return parts
}

export function splitFileName(name: string, { directory = false } = {}) {
  const basenameStart = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1
  const dot = name.lastIndexOf('.')
  const stemEnd = !directory && dot > basenameStart && dot < name.length - 1 ? dot : name.length
  const stem = name.slice(basenameStart, stemEnd)
  const tailStart = Array.from(graphemes.segment(stem), part => part.index).slice(-3)[0] ?? 0
  /** Preserve letter shaping inside a Unicode word while allowing cuts between ideographs. */
  const word = tailStart > 0 && /\P{ASCII}/u.test(stem) ? words.segment(stem).containing(tailStart) : undefined
  const splitIndex = word?.isWordLike && word.index < tailStart && /[^\p{ASCII}\p{Ideographic}]/u.test(word.segment)
    ? stemEnd
    : basenameStart + tailStart
  return { start: name.slice(0, splitIndex), end: name.slice(splitIndex) }
}
