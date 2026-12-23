import { cleanFilename } from './mediaMetadata.ts'
import { extractSpecialNumber, findSpecialNumbers } from './specialFormats.ts'
import { extractStandardNumber, findStandardNumbers } from './standardFormat.ts'
import { isDatedSceneRelease, isEnglishSceneTitle, isNamedWesternSceneRelease } from './westernScene.ts'

export { areMovieCodesEquivalent, normalizeMovieCodeKey } from './normalize.ts'
export { getSeries } from './seriesDictionary.ts'
export type { MovieCodeSeries } from './seriesDictionary.ts'

export interface MovieCodeMatch {
  readonly index: number
  readonly text: string
  readonly avNumber: string
}

/** 从文件名提取番号，归一化紧凑五位补零编号，并在欧美或纯英文场景标题中跳过内部紧凑代码。 */
export function getAvNumber(filename: string): string | null {
  const cleanName = cleanFilename(filename)
  if (cleanName === null || isNamedWesternSceneRelease(cleanName))
    return null
  return extractSpecialNumber(cleanName)
    ?? extractStandardNumber(cleanName, {
      hyphenatedOnly: isDatedSceneRelease(cleanName),
      rejectUnknownCompact: isEnglishSceneTitle(cleanName),
    })
}

/** 逐行提取正文中的番号，保留原文范围，特殊格式优先于重叠的普通格式。 */
export function findMovieCodesInText(text: string): MovieCodeMatch[] {
  const matches: MovieCodeMatch[] = []
  let offset = 0
  for (const line of text.split('\n')) {
    const lineMatches: MovieCodeMatch[] = []
    for (const candidate of [...findSpecialNumbers(line), ...findStandardNumbers(line)]) {
      const end = candidate.index + candidate.text.length
      if (!lineMatches.some(match => match.index < end && candidate.index < match.index + match.text.length))
        lineMatches.push(candidate)
    }
    lineMatches.sort((left, right) => left.index - right.index)
    matches.push(...lineMatches.map(match => ({ ...match, index: match.index + offset })))
    offset += line.length + 1
  }
  return matches
}
