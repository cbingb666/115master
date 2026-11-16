import type { MovieCodeSeries } from './seriesDefinitions.ts'
import { afterDateSeries, beforeDateSeries, confirmedSeries, officialCatalogs, officialWorks } from './seriesDefinitions.ts'

export type { MovieCodeSeries } from './seriesDefinitions.ts'

const seriesDictionary = new Map<string, MovieCodeSeries>()
const seriesAliases = new Map<string, string>()
export const reservedSeriesPrefixes = new Set<string>()
const serialNormalizations = new Map(confirmedSeries.flatMap(({ prefixes, compactSerialNormalization }) =>
  prefixes.map(prefix => [prefix, compactSerialNormalization] satisfies [string, MovieCodeSeries['compactSerialNormalization']]),
))

function registerSeries(prefix: string, source: MovieCodeSeries['source']): void {
  seriesDictionary.set(prefix, {
    prefix,
    compactSerialNormalization: serialNormalizations.get(prefix) ?? 'preserve',
    source,
  })
}

for (const family of [...beforeDateSeries, ...afterDateSeries]) {
  for (const { prefix, aliases } of family.names) {
    registerSeries(prefix, { kind: 'existing-rule' })
    for (const alias of aliases)
      seriesAliases.set(alias, prefix)
  }
  for (const prefix of family.reservedFallbackPrefixes)
    reservedSeriesPrefixes.add(prefix)
}
for (const { prefixes, source } of confirmedSeries) {
  for (const prefix of prefixes)
    registerSeries(prefix, source)
}
for (const { site, homepage, search } of officialCatalogs) {
  for (const prefix of homepage)
    registerSeries(prefix, { kind: 'official-catalog', reference: `${site}/top` })
  for (const prefix of search)
    registerSeries(prefix, { kind: 'official-catalog', reference: `${site}/search/list?countup=0&keyword=${prefix}` })
}
for (const { prefix, reference } of officialWorks)
  registerSeries(prefix, { kind: 'official-catalog', reference })

/** 按完整系列前缀或已知别名查询，忽略大小写；未知前缀不自动收录。 */
export function getSeries(prefix: string): MovieCodeSeries | undefined {
  const normalizedPrefix = prefix.toUpperCase()
  return seriesDictionary.get(seriesAliases.get(normalizedPrefix) ?? normalizedPrefix)
}
