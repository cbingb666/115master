/// <reference lib="es2022.intl" />
export interface TextRange { start: number, end: number }

const bracketPattern = /\([^()\r\n]*\)|【[^【】\r\n]*】/
/** Common suffixes avoid mistaking release tags for domains; a trailing @ also identifies domain prefixes. */
const domainPattern = /(?<![a-z0-9-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,}@|(?:com|net|org|edu|gov|info|biz|name|mobi|xyz|top|vip|site|online|club|shop|app|dev|io|co|cn|uk|us|jp|de|fr|ru|tw|hk|cc|tv|me|la)(?![a-z0-9@]))/
const mediaPattern = /(?<![a-z0-9])(?:WEB-DL|WEBRip|BluRay|BDRip|DVDRip|H\.?26[45]|x26[45]|HEVC|AVC|\d{3,4}[pi])(?![a-z0-9])/
const filenameTokens = new RegExp([bracketPattern.source, domainPattern.source, mediaPattern.source, /[a-z]+-\d+/.source].join('|'), 'gi')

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

/** Keep filename tokens and bracketed tags intact, including their preceding underscores. */
export function filenameSegment(value: string, offset: number): TextRange | undefined {
  let contentOffset = offset
  while (value[contentOffset] === '_')
    contentOffset++
  const range = segmentAtOffset(value, contentOffset < value.length ? contentOffset : offset)
  if (!range)
    return
  while (value[range.start - 1] === '_')
    range.start--
  return range
}

function segmentAtOffset(value: string, offset: number): TextRange | undefined {
  let chunkStart = 0
  let chunkEnd = value.length
  for (const match of value.matchAll(filenameTokens)) {
    const end = match.index + match[0].length
    if (offset >= match.index && offset < end)
      return { start: match.index, end }
    if (offset < match.index) {
      chunkEnd = match.index
      break
    }
    chunkStart = end
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
  // Underscores are filename separators, even though Unicode word segmentation joins them.
  for (const match of value.slice(chunkStart, chunkEnd).matchAll(/[^_]+|_+/g)) {
    for (const part of segmenter.segment(match[0])) {
      const start = chunkStart + match.index + part.index
      if (offset >= start && offset < start + part.segment.length)
        return { start, end: start + part.segment.length }
    }
  }
}
