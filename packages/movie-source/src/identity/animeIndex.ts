import type { MediaLookupQuery } from '../providers/types.ts'
import { z } from 'zod'
import { extractSeasonNumber, isLowInformationTitle, normalizeTitleForMatch, resolveQuerySeason } from '../providers/matching.ts'

export type AnimeIndexSource = 'bangumi-data' | 'anime-offline-database'

const id = z.string().regex(/^[1-9]\d{0,9}$/)
const entrySchema = z.tuple([
  z.array(z.string().min(1).max(500)).min(1).max(512),
  z.number().int().min(1900).max(2099).nullable(),
  z.enum(['movie', 'series', 'other']),
  z.object({ bangumi: id.optional(), anilist: id.optional(), mal: id.optional() }),
])

const indexSchema = z.object({
  schema: z.literal(1),
  source: z.enum(['bangumi-data', 'anime-offline-database']),
  version: z.string().min(1).max(32),
  entries: z.array(z.unknown()).min(1).max(60_000),
})

type AnimeIndexEntry = z.infer<typeof entrySchema>
export type AnimeIndexSnapshot = Omit<z.infer<typeof indexSchema>, 'entries'> & { entries: AnimeIndexEntry[] }
export interface AnimeIndex {
  source: AnimeIndexSource
  version: string
  byTitle: ReadonlyMap<string, readonly AnimeIndexEntry[]>
  byMal: ReadonlyMap<string, readonly AnimeIndexEntry[]>
}

async function yieldIndexBatch(index: number, signal: AbortSignal) {
  if (index > 0 && index % 512 === 0)
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  signal.throwIfAborted()
}

export async function parseAnimeIndexSnapshot(raw: unknown, source: AnimeIndexSource, signal: AbortSignal): Promise<AnimeIndexSnapshot> {
  const snapshot = indexSchema.parse(raw)
  if (snapshot.source !== source)
    throw new Error('Unexpected anime index source')
  const entries: AnimeIndexEntry[] = []
  for (const [index, entry] of snapshot.entries.entries()) {
    if (index % 512 === 0)
      await yieldIndexBatch(index, signal)
    entries.push(entrySchema.parse(entry))
  }
  return { ...snapshot, entries }
}

export async function createAnimeIndex(snapshot: AnimeIndexSnapshot, signal: AbortSignal): Promise<AnimeIndex> {
  const byTitle = new Map<string, AnimeIndexEntry[]>()
  const byMal = new Map<string, AnimeIndexEntry[]>()
  for (const [index, entry] of snapshot.entries.entries()) {
    if (index % 512 === 0)
      await yieldIndexBatch(index, signal)
    const [titles, , , ids] = entry
    for (const key of new Set(titles.map(normalizeTitleForMatch).filter(Boolean))) {
      const matches = byTitle.get(key) ?? []
      matches.push(entry)
      byTitle.set(key, matches)
    }
    if (ids.mal) {
      const matches = byMal.get(ids.mal) ?? []
      matches.push(entry)
      byMal.set(ids.mal, matches)
    }
  }
  return { source: snapshot.source, version: snapshot.version, byTitle, byMal }
}

export function lookupAnimeIds(indexes: readonly AnimeIndex[], query: MediaLookupQuery): { bangumi?: string, anilist?: string } | undefined {
  if (query.category !== 'anime' || query.explicitIds || isLowInformationTitle(query.title))
    return undefined
  const season = resolveQuerySeason(query)
  const keys = [query.title, query.altTitle].map(normalizeTitleForMatch).filter(Boolean)
  const matches = new Set<AnimeIndexEntry>()
  for (const index of indexes) {
    for (const key of keys) {
      for (const entry of index.byTitle.get(key) ?? []) {
        const [titles, year, format] = entry
        const entrySeason = extractSeasonNumber(...titles)
        if (query.year !== undefined && year !== query.year)
          continue
        if (season !== undefined && (format !== 'series' || (entrySeason ?? 1) !== season))
          continue
        if (season === undefined && entrySeason && entrySeason > 1)
          continue
        if (query.episode !== undefined && format === 'movie')
          continue
        matches.add(entry)
      }
    }
  }

  // A cross-site link requires a shared source ID. Matching names alone cannot merge entries.
  for (const [, year, format, ids] of [...matches]) {
    if (!ids.mal)
      continue
    for (const index of indexes) {
      for (const entry of index.byMal.get(ids.mal) ?? []) {
        if (entry[1] === year && entry[2] === format)
          matches.add(entry)
      }
    }
  }

  const records = [...matches].map(entry => entry[3])
  const [first] = records
  if (!first)
    return undefined
  if (records.some(ids => !Object.entries(ids).some(([site, id]) => first[site as keyof typeof first] === id)))
    return undefined
  const bangumi = new Set(records.flatMap(ids => ids.bangumi ?? []))
  const anilist = new Set(records.flatMap(ids => ids.anilist ?? []))
  const mal = new Set(records.flatMap(ids => ids.mal ?? []))
  if (bangumi.size > 1 || anilist.size > 1 || mal.size > 1)
    return undefined
  return { bangumi: [...bangumi][0], anilist: [...anilist][0] }
}
