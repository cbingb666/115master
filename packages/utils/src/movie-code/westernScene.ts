import { projectionCodes, stripLeadingMetadata } from './mediaMetadata.ts'

/** 来源按发行格式分组；新增词条不改变匹配位置和格式要求。 */
const westernSceneDictionary = {
  namedSources: ['x-art', 'x.art', 'x_art', 'xart'],
  datedSources: [
    'bignaturals',
    'blacked',
    'blackedraw',
    'brazzers',
    'brazzersexxtra',
    'brazzers.exxtra',
    'cumflation',
    'ddfnetworkvr',
    'erito',
    'freeze',
    'futanari',
    'hentaied',
    'latinamilf',
    'lcd',
    'legalporno',
    'loveherfeet',
    'onlyfans',
    'parasited',
    'plantsvscunts',
    'roccosiffredi',
    'vixen',
    'voodooed',
  ],
  sceneCodePrefixes: ['sz'],
}

const sceneCodePrefixes = new Set(westernSceneDictionary.sceneCodePrefixes)
const sourceSeparatorPattern = /^[._\s-]/
const releaseDatePattern = /^[._\s-]+(?:\d{2}|\d{4})[._\s-](?:0[1-9]|1[0-2])[._\s-](?:0[1-9]|[12]\d|3[01])(?=$|[._\s-])/
const releaseFormats = [
  { sources: westernSceneDictionary.namedSources, suffix: sourceSeparatorPattern },
  { sources: westernSceneDictionary.datedSources, suffix: releaseDatePattern },
]

/** 输入为已清理域名的文件名；来源必须位于开头，发行词本身不触发过滤。 */
export function isWesternSceneRelease(filename: string): boolean {
  const name = stripLeadingMetadata(filename).toLowerCase()
  for (const { sources, suffix } of releaseFormats) {
    if (sources.some(source => name.startsWith(source) && suffix.test(name.slice(source.length))))
      return true
  }
  return false
}

/** 片段编号与紧凑的 VR 投影标记不属于目标番号。 */
export function isWesternSceneMarker(prefix: string, number: string, compact: boolean): boolean {
  const normalizedPrefix = prefix.toLowerCase()
  return sceneCodePrefixes.has(normalizedPrefix)
    || (compact && projectionCodes.has(`${normalizedPrefix}${number}`))
}
