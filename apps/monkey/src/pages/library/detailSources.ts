import type { MediaRecordField, MediaRecordRow } from '@115master/media-library'
import type { MovieSourceEntry } from '@115master/movie-source'
import { getMovieSourceMeta, movieSourceEntry } from '@115master/movie-source'
import { detailTitles } from './detailModel'
import { filmCode } from './model'
import { libraryReleaseDate } from './profileFilters'

export interface DetailSource {
  name: string
  fields: string[]
  url?: string
  unknown?: boolean
}

export function detailSources(record?: MediaRecordRow): DetailSource[] {
  if (!record || !Array.isArray(record.fieldSources))
    return []
  const owners = new Map<MediaRecordField, MovieSourceEntry>()
  for (const source of record.fieldSources) {
    const entry = movieSourceEntry(source)
    if (entry && Array.isArray(source.fields)) {
      for (const field of source.fields)
        owners.set(field, entry)
    }
  }
  const sites = new Map<MovieSourceEntry['id'], DetailSource>()
  const unknown: DetailSource = { name: '来源未记录', fields: [], unknown: true }
  function add(key: MediaRecordField, label: string, present: unknown) {
    if (!present)
      return
    const entry = owners.get(key)
    let row = unknown
    if (entry) {
      const { id, detailUrl } = entry
      row = sites.get(id) ?? {
        name: id === 'NFO' ? '本地 NFO' : getMovieSourceMeta(id).name,
        fields: [],
        url: detailUrl,
      }
      // 同站的不同条目无法用一个链接准确表示。
      if (row.url !== detailUrl)
        row.url = undefined
      sites.set(id, row)
    }
    if (!row.fields.includes(label))
      row.fields.push(label)
  }
  const jav = record.mediaType === 'jav'
  const { code, titles } = detailTitles({ ...record, code: filmCode(record.ids.javCode), aliases: [] })
  add('title', '片名', record.title)
  add('originalTitle', jav ? '别名' : '原名', titles.length)
  add('javCode', '番号', jav && code)
  add('plot', '简介', record.plot)
  add('directors', '导演', record.directors.length)
  add('actors', '演员', record.actors.length || record.actorNames.length)
  add('primaryRating', '评分', record.primaryRating !== undefined)
  add('poster', '封面', record.poster)
  add('backdrop', '背景图', record.backdrop && record.backdrop.url !== record.poster?.url)
  add('stills', '剧照', record.stills.some(still => still.source !== 'AniList' && still.url !== record.poster?.url && still.url !== record.backdrop?.url))
  if (libraryReleaseDate(record.releaseDate))
    add('releaseDate', '发行日期', true)
  else
    add('year', '年份', record.year)
  add('durationSec', '时长', record.durationSec)
  add('studio', '片商', jav && record.studio)
  add('seriesName', '系列', record.seriesName)
  record.genres.forEach((name, index) => add(`genres:${index}`, '题材', name))
  record.tags.forEach((name, index) => add(`tags:${index}`, '标签', name && (!jav || !record.genres.includes(name))))
  if (!sites.size)
    return []
  const rows = [...sites.values()]
  if (unknown.fields.length)
    rows.push(unknown)
  return rows
}
