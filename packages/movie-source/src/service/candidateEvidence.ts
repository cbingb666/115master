import type { MediaIdentity } from '@115master/movie-code'
import type { NfoMovie } from '../model/nfo.ts'
import type { MovieSourceResult } from '../model/types.ts'
import type { HedgedCandidate } from '../orchestrator/hedged.ts'
import type { MediaLookupQuery } from '../providers/types.ts'
import { areMovieCodesEquivalent, normalizeMovieCodeKey, parseMovieCode } from '@115master/movie-code'
import {
  extractSeasonNumber,
  isExactYearMatch,
  isLowInformationTitle,
  isYearCompatible,
  resolveQuerySeason,
  scoreTitleMatch,
} from '../providers/matching.ts'

const WORK_ID_NAMESPACES = {
  imdb: ['imdb'],
  tmdb: ['tmdb', 'themoviedb'],
  douban: ['douban'],
} as const

function isWorkId(type: keyof typeof WORK_ID_NAMESPACES, value: string): boolean {
  return type === 'imdb' ? /^tt\d+$/.test(value) : /^[1-9]\d*$/.test(value)
}

function movieCodeWithoutPadding(value: string | undefined): string {
  const key = normalizeMovieCodeKey(value)
  const parts = /^(\d*[A-Z]+)0+([1-9]\d*)$/.exec(key)
  return parts ? `${parts[1]}${parts[2]}` : key
}

function hasCodeConflict(expected: string, movie: NfoMovie): boolean {
  const codes = [movie.code, ...movie.uniqueIds?.filter(id => /^(?:jav|num)$/i.test(id.type.trim())).map(id => id.value) ?? []]
  return codes.some(code => parseMovieCode(code)
    && !areMovieCodesEquivalent(expected, code)
    && movieCodeWithoutPadding(expected) !== movieCodeWithoutPadding(code))
}

export function checkCodeMatch(code: string, result: MovieSourceResult | undefined): MovieSourceResult | undefined {
  return result && !hasCodeConflict(code, result.movie) ? result : undefined
}

function isCompatible(
  movie: NfoMovie,
  identity: MediaIdentity,
  query: MediaLookupQuery | undefined,
  strictTitleEvidence: boolean,
): boolean {
  const code = identity.code ?? identity.parsed.javCode
  if (code)
    return !hasCodeConflict(code, movie)

  const titles = [movie.title, movie.originalTitle, movie.showTitle]
  if (query && query.category !== 'movie') {
    const season = resolveQuerySeason(query)
    const titleSeasons = titles.map(title => extractSeasonNumber(title)).filter(value => value !== undefined)
    if (season !== undefined && (movie.season !== undefined
      ? season !== movie.season
      : titleSeasons.length > 0 && !titleSeasons.includes(season))) {
      return false
    }
    if (query.episode !== undefined && movie.episode !== undefined && query.episode !== movie.episode)
      return false
  }

  const expectedIds = query?.explicitIds ?? identity.parsed.explicitIds
  let confirmedId = false
  for (const type of ['imdb', 'tmdb', 'douban'] as const) {
    const expected = expectedIds?.[type]?.trim().toLowerCase()
    if (!expected || !isWorkId(type, expected))
      continue
    const namespace: readonly string[] = WORK_ID_NAMESPACES[type]
    for (const id of movie.uniqueIds ?? []) {
      if (!namespace.includes(id.type.trim().toLowerCase()))
        continue
      const value = id.value.trim().toLowerCase()
      if (!isWorkId(type, value))
        continue
      if (value !== expected)
        return false
      confirmedId = true
    }
  }

  if (confirmedId || !query)
    return true

  const year = movie.year ?? movie.premiered
  const queryTitles = [query.title, query.altTitle]
  if (query.category === 'movie' && !isYearCompatible(year, query.year)
    && (strictTitleEvidence || scoreTitleMatch(titles, queryTitles) === 100)) {
    return false
  }

  if ((strictTitleEvidence || query.year !== undefined) && queryTitles.every(isLowInformationTitle))
    return isExactYearMatch(year, query.year) && scoreTitleMatch(titles, queryTitles) === 100

  return true
}

export function checkCandidateEvidence(
  candidate: HedgedCandidate<MovieSourceResult>,
  identity: MediaIdentity,
  query: MediaLookupQuery | undefined,
  options: { checksCodeBeforeHash?: boolean, strictTitleEvidence?: boolean } = {},
): HedgedCandidate<MovieSourceResult> {
  const accept = (result: MovieSourceResult | undefined) =>
    result && isCompatible(result.movie, identity, query, options.strictTitleEvidence ?? false) ? result : undefined
  const readCache = candidate.readCache
  return {
    ...candidate,
    ...(readCache && {
      readCache: async () => {
        const cached = await readCache()
        return { ...cached, value: accept(cached.value) }
      },
    }),
    run: options.checksCodeBeforeHash ? candidate.run : async (signal, meta) => accept(await candidate.run(signal, meta)),
  }
}
