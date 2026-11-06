/// <reference lib="es2022.intl" />
export interface TextRange { start: number, end: number }

export function mergeRanges(ranges: TextRange[]): TextRange[] {
  const result: TextRange[] = []
  for (const range of ranges.filter(range => range.end > range.start).sort((a, b) => a.start - b.start)) {
    const previous = result[result.length - 1]
    if (previous && range.start < previous.end)
      previous.end = Math.max(previous.end, range.end)
    else
      result.push({ ...range })
  }
  return result
}

export function replaceRanges(value: string, ranges: TextRange[], replacement: string) {
  return mergeRanges(ranges).reduceRight((text, range) => text.slice(0, range.start) + replacement + text.slice(range.end), value)
}

/** Keep filename identifiers intact; delimiters remain independently selectable. */
export function filenameSegment(value: string, offset: number): TextRange | undefined {
  const identifier = /[A-Z]+-\d+/gi
  for (const match of value.matchAll(identifier)) {
    if (offset >= match.index && offset < match.index + match[0].length)
      return { start: match.index, end: match.index + match[0].length }
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
  // Underscores are filename separators, even though Unicode word segmentation joins them.
  for (const match of value.matchAll(/[^_]+|_+/g)) {
    for (const part of segmenter.segment(match[0])) {
      const start = match.index + part.index
      if (offset >= start && offset < start + part.segment.length)
        return { start, end: start + part.segment.length }
    }
  }
}
