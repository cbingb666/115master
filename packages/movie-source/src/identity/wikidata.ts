import type { ExplicitMediaIds } from '@115master/movie-code'
import type { MediaLookupQuery } from '../providers/types.ts'
import { z } from 'zod'
import { normalizeTitleForMatch } from '../providers/matching.ts'

export const WIKIDATA_ORIGIN = 'https://www.wikidata.org'

const api = `${WIKIDATA_ORIGIN}/w/api.php`
const entityId = z.string().regex(/^Q[1-9]\d*$/)
const searchSchema = z.object({ search: z.array(z.object({ id: entityId })).max(5) })
const label = z.object({ value: z.string() })
const entitySchema = z.object({
  labels: z.record(z.string(), label).optional(),
  aliases: z.record(z.string(), z.array(label)).optional(),
  claims: z.record(z.string(), z.array(z.object({
    rank: z.string().optional(),
    mainsnak: z.object({ datavalue: z.object({ value: z.unknown() }).optional() }),
  }))).optional(),
})
const entityResponse = z.object({ entities: z.record(z.string(), z.unknown()) })
const itemValue = z.object({ id: entityId })
const timeValue = z.object({ time: z.string(), precision: z.number().min(9) })
const movieClasses = new Set(['Q11424', 'Q24856', 'Q20650540'])
const seriesClasses = new Set(['Q5398426', 'Q15416', 'Q1259759'])

export interface WikidataEvidence {
  entity: string
  aliases: string[]
  ids: ExplicitMediaIds
}

function values(entity: z.infer<typeof entitySchema>, property: string): unknown[] {
  return (entity.claims?.[property] ?? []).flatMap(statement =>
    statement.rank === 'deprecated' ? [] : statement.mainsnak.datavalue?.value ?? [],
  )
}

function uniqueId(entity: z.infer<typeof entitySchema>, property: string, pattern: RegExp) {
  const ids = new Set(values(entity, property).filter((value): value is string => typeof value === 'string' && pattern.test(value)))
  return ids.size === 1 ? [...ids][0] : undefined
}

function requestUrl(params: Record<string, string>) {
  return `${api}?${new URLSearchParams({ ...params, format: 'json', maxlag: '5', origin: '*' })}`
}

export async function lookupWikidata(
  query: MediaLookupQuery,
  getJson: (url: string) => Promise<unknown>,
): Promise<WikidataEvidence | undefined> {
  if (query.category === 'anime' || query.year === undefined || !query.title || query.title.length > 200 || query.explicitIds)
    return undefined
  const title = normalizeTitleForMatch(query.title)
  if (!title)
    return undefined
  const language = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query.title)
    ? 'ja'
    : /\p{Script=Han}/u.test(query.title)
      ? 'zh'
      : /\p{Script=Hangul}/u.test(query.title) ? 'ko' : 'en'
  const search = searchSchema.parse(await getJson(requestUrl({
    action: 'wbsearchentities',
    search: query.title,
    language,
    limit: '5',
    type: 'item',
  })))
  if (!search.search.length)
    return undefined
  const response = entityResponse.parse(await getJson(requestUrl({
    action: 'wbgetentities',
    ids: search.search.map(item => item.id).join('|'),
    props: 'labels|aliases|claims',
  })))
  const matches: WikidataEvidence[] = []
  for (const { id } of search.search) {
    const parsed = entitySchema.safeParse(response.entities[id])
    if (!parsed.success)
      continue
    const entity = parsed.data
    const classes = query.category === 'movie' ? movieClasses : seriesClasses
    if (!values(entity, 'P31').some((value) => {
      const item = itemValue.safeParse(value)
      return item.success && classes.has(item.data.id)
    })) {
      continue
    }
    const years = ['P577', 'P580'].flatMap(property => values(entity, property)).flatMap((value) => {
      const time = timeValue.safeParse(value)
      const year = time.success && /^\+(\d{4})-/.exec(time.data.time)
      return year ? [Number(year[1])] : []
    })
    if (!years.length || Math.min(...years) !== query.year)
      continue
    const aliases = [...new Set([
      ...Object.values(entity.labels ?? {}).map(item => item.value),
      ...Object.values(entity.aliases ?? {}).flat().map(item => item.value),
    ])]
    if (!aliases.some(alias => normalizeTitleForMatch(alias) === title))
      continue
    const imdb = uniqueId(entity, 'P345', /^tt\d{7,12}$/)
    const tmdb = uniqueId(entity, query.category === 'movie' ? 'P4947' : 'P4983', /^[1-9]\d{0,9}$/)
    matches.push({ entity: id, aliases, ids: { ...(imdb ? { imdb } : {}), ...(tmdb ? { tmdb } : {}) } })
  }
  return matches.length === 1 ? matches[0] : undefined
}
