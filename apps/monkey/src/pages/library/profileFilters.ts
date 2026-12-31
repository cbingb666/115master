import type { LibraryFilm } from './model'

export const PROFILE_FIELDS = {
  actor: '演员',
  director: '导演',
  studio: '片商',
  series: '系列',
  number: '番号',
  date: '发行日期',
  year: '年份',
  topic: '资料标签',
  category: '分类',
  region: '地区',
  score: '评分',
} as const

export type ProfileField = keyof typeof PROFILE_FIELDS
export type DetailCredit = Extract<ProfileField, 'actor' | 'director' | 'studio' | 'series'>
export const LIBRARY_PROFILE_FIELDS = Object.keys(PROFILE_FIELDS) as ProfileField[]
export type LibraryRefinements = Partial<Record<ProfileField, string[]>> & {
  genres?: string[]
  genreMatch?: 'all'
}

export function libraryActorKey(actor: { name: string, url?: string, profileUrl?: string }): string {
  const link = actor.profileUrl ?? actor.url?.trim()
  return link ? `url:${link}` : `name:${actor.name.normalize('NFKC').trim().toLowerCase()}`
}

export function libraryReleaseDate(value: string | undefined): string | undefined {
  const date = value?.trim()
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return
  const parsed = new Date(date)
  if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date)
    return date
}

export function libraryProfileSearch(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{Pd}_./]/gu, '')
}

const fieldsByFilm: Record<Exclude<ProfileField, 'actor'>, (film: LibraryFilm) => readonly (string | undefined)[]> = {
  director: film => film.directors,
  studio: film => [film.record?.studio],
  series: film => [film.record?.seriesName],
  number: film => [film.code],
  date: film => [libraryReleaseDate(film.record?.releaseDate), film.year?.toString()],
  year: film => [film.year?.toString()],
  topic: film => film.recordTags,
  category: film => [film.mediaType],
  region: film => film.record?.countries ?? [],
  score: film => ['9', '8', '7'].filter(value => (film.rating ?? 0) >= Number(value)),
}

export function profileValues(film: LibraryFilm, field: ProfileField): { value: string, label: string }[] {
  if (field === 'category')
    return [{ value: film.mediaType, label: ({ movie: '电影', tv: '电视剧', anime: '动漫', jav: '番号' })[film.mediaType] }]
  if (field === 'score')
    return fieldsByFilm.score(film).map(value => ({ value: value!, label: `${value} 分以上` }))
  if (field === 'actor') {
    return film.actors.filter(actor => actor.name.trim()).map(actor => ({
      value: libraryActorKey(actor),
      label: actor.name,
    }))
  }
  const values = fieldsByFilm[field](film)
  return values.flatMap(label => label?.trim() ? [{ value: label.trim(), label: label.trim() }] : [])
}

export function matchesRefinements(film: LibraryFilm, refinements: LibraryRefinements | undefined): boolean {
  if (!refinements)
    return true
  const genres = refinements.genres
  if (genres?.length) {
    const hasGenre = (genre: string) => film.genres.includes(genre)
    if (!(refinements.genreMatch === 'all' ? genres.every(hasGenre) : genres.some(hasGenre)))
      return false
  }
  return LIBRARY_PROFILE_FIELDS.every((field) => {
    const selected = refinements[field]
    if (!selected?.length)
      return true
    const values = profileValues(film, field)
    const matches = (choice: string) => values.some(({ value }) => {
      if (field !== 'number')
        return value === choice
      const code = libraryProfileSearch(value)
      return choice.startsWith('prefix:')
        ? code.startsWith(choice.slice(7))
        : code === libraryProfileSearch(choice)
    })
    return field === 'actor' ? selected.every(matches) : selected.some(matches)
  })
}
