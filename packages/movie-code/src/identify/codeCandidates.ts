import type { FieldCandidate } from './fieldCandidates.ts'
import { areMovieCodesEquivalent, findMovieCodesInText, getAvNumber, getSeries } from '../code/index.ts'
import { cleanFilename } from '../code/mediaMetadata.ts'
import { fieldCandidate, reviewField } from './fieldCandidates.ts'

export interface FilenameCodeReview {
  code?: string
  candidate?: FieldCandidate<string>
  ambiguousCodes: string[]
}

const NON_VIDEO_EXTENSION = /\.(?:ass|srt|ssa|vtt|sup|sub|smi|idx|nfo|txt|jpg|jpeg|png|webp|url)$/i

export function isNonVideoFilename(filename: string): boolean {
  return NON_VIDEO_EXTENSION.test(filename.normalize('NFKC').trim())
}

export function isInvalidFilename(filename: string): boolean {
  return !filename || /[\\\p{Cc}]/u.test(filename) || /(?:^|\/)\.\.(?:\/|$)/.test(filename) || /^\/|\/$|\S\/|\/\S/.test(filename)
}

export function reviewFilenameCode(
  filename: string,
  normalized: string,
  episodic: boolean,
): FilenameCodeReview {
  if (isInvalidFilename(filename) || isNonVideoFilename(filename))
    return { ambiguousCodes: [] }
  const preferred = getAvNumber(normalized)
  if (!preferred)
    return { ambiguousCodes: [] }

  const matches = findMovieCodesInText(cleanFilename(normalized) ?? '')
  const candidates = matches.map(({ avNumber, text }) => {
    const series = /^\d{0,3}([A-Z]+)-/.exec(avNumber)?.[1]
    const recognized = areMovieCodesEquivalent(avNumber, preferred)
      || text.includes('-') || text.includes('_') || (series && getSeries(series))
    const score = avNumber === preferred ? 4 : recognized ? 3 : 1
    const raw = filename.normalize('NFKC') === filename ? text : originalFragment(filename, text)
    return fieldCandidate(avNumber, score, 'filename', raw, score === 4 ? '文件名格式验证' : '独立番号片段')
  })
  if (!candidates.some(candidate => candidate.value === preferred))
    candidates.push(fieldCandidate(preferred, 4, 'filename', filename, '文件名特殊格式验证'))

  const credible = candidates.filter(candidate => candidate.score >= 3)
  const values = [...new Set(credible.map(candidate => candidate.value))]
  /** 厂商全码和短码可互证，但两个不同的厂商前缀不可经短码合并。 */
  const conflict = values.some(a => values.some(b => !areMovieCodesEquivalent(a, b)))
  if (episodic || conflict)
    return { ambiguousCodes: values }
  const candidate = reviewField(credible, 3, areMovieCodesEquivalent)
  return { code: candidate?.value, candidate, ambiguousCodes: [] }
}

function originalFragment(original: string, text: string): string {
  const normalized = original.normalize('NFKC')
  const start = normalized.toLowerCase().indexOf(text.toLowerCase())
  if (start === -1)
    return original
  let offset = 0
  let fragment = ''
  for (const character of original) {
    const end = offset + character.normalize('NFKC').length
    if (end > start && offset < start + text.length)
      fragment += character
    offset = end
  }
  return fragment || original
}
