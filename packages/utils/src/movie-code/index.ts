import { cleanFilename } from './mediaMetadata.ts'
import { extractSpecialNumber } from './specialFormats.ts'
import { extractStandardNumber } from './standardFormat.ts'
import { isWesternSceneRelease } from './westernScene.ts'

export { getSeries } from './seriesDictionary.ts'
export type { MovieCodeSeries } from './seriesDictionary.ts'

/** 从文件名提取番号，仅归一化已确认系列的紧凑五位平台编号。 */
export function getAvNumber(filename: string): string | null {
  const cleanName = cleanFilename(filename)
  if (cleanName === null || isWesternSceneRelease(cleanName))
    return null
  return extractSpecialNumber(cleanName) ?? extractStandardNumber(cleanName)
}
