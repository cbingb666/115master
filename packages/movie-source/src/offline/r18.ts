import type { CopyTables, ImportAdapter } from '@115master/offline-catalog'
import type { MovieSourceResult } from '../model/types.ts'
import { normalizeMovieCodeKey } from '@115master/movie-code'
import { copyReader } from '@115master/offline-catalog'
import { z } from 'zod'

const links = ['actress', 'category', 'director'] as const
const fields = ['content_id', 'service_code', 'dvd_id', 'title_ja', 'title_en', 'comment_ja', 'comment_en', 'runtime_mins', 'release_date', 'maker_id', 'series_id', 'jacket_full_url']
type Link = typeof links[number]
interface Group { videos: Map<string, string[]>, names: Record<Link, [number, string][]> }

export const r18Adapter: ImportAdapter = {
  codec: 'gzip',
  maxExpandedBytes: 2 ** 31,
  create(emit) {
    const names = new Map<string, string>()
    const tables: CopyTables = {
      derived_video: {
        columns: fields,
        accept(row) {
          const [id, service, code] = row
          if (!id || !service)
            throw new Error('缺少作品标识')
          if (code && normalizeMovieCodeKey(code))
            emit(id, ['video', ...row])
        },
      },
    }
    for (const table of [...links, 'maker', 'series']) {
      const person = table === 'actress' || table === 'director'
      tables[`derived_${table}`] = {
        columns: person ? ['id', 'name_kanji', 'name_romaji'] : ['id', 'name_ja', 'name_en'],
        accept([id, ja, en]) {
          const key = `${table}:${id}`
          if (!id || names.has(key) || names.size > 750000)
            throw new Error('字典记录异常')
          names.set(key, ja || en)
        },
      }
    }
    for (const kind of links) {
      tables[`derived_video_${kind}`] = {
        columns: ['content_id', `${kind}_id`, ...(kind === 'actress' ? ['ordinality'] : [])],
        accept([id, target, order]) {
          emit(id, [kind, id, target, Number(order) || 0])
        },
      }
    }
    return {
      ...copyReader(tables),
      * join(rows) {
        const groups = new Map<string, Group>()
        for (const raw of rows) {
          const [kind, id, value, order] = raw as [Link | 'video', string, string, number]
          let group = groups.get(id)
          if (!group) {
            group = { videos: new Map(), names: { actress: [], category: [], director: [] } }
            groups.set(id, group)
          }
          if (kind === 'video') {
            if (group.videos.has(value))
              throw new Error('作品主键重复')
            group.videos.set(value, (raw as string[]).slice(3))
          }
          else {
            const name = names.get(`${kind}:${value}`)
            if (name)
              group.names[kind].push([order, name])
          }
        }
        for (const [id, group] of groups) {
          const list = (kind: Link) => group.names[kind].sort(([a], [b]) => a - b).map(([, name]) => name)
          for (const [service, video] of group.videos) {
            const [code, ja, en, plot, englishPlot, minutes, date, maker, series, cover] = video
            yield [normalizeMovieCodeKey(code), {
              id,
              service,
              code,
              title: ja || en,
              plot: plot || englishPlot,
              minutes,
              date,
              cover,
              maker: names.get(`maker:${maker}`),
              series: names.get(`series:${series}`),
              actors: list('actress'),
              genres: list('category'),
              directors: list('director'),
            }]
          }
        }
      },
    }
  },
}

const record = z.object({
  id: z.string().min(1),
  service: z.string().min(1),
  code: z.string(),
  title: z.string().trim().min(1),
  plot: z.string(),
  minutes: z.string(),
  date: z.string(),
  cover: z.string(),
  maker: z.string().optional(),
  series: z.string().optional(),
  actors: z.array(z.string()),
  genres: z.array(z.string()),
  directors: z.array(z.string()),
})

export function resolveR18(code: string, rows: unknown[], snapshot: string): MovieSourceResult | undefined {
  if (rows.length !== 1)
    return
  const parsed = record.safeParse(rows[0])
  if (!parsed.success || !normalizeMovieCodeKey(code) || normalizeMovieCodeKey(parsed.data.code) !== normalizeMovieCodeKey(code))
    return
  const item = parsed.data
  const named = (name: string) => ({ name })
  const date = /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : undefined
  const path = item.cover.replace(/\.jpg$/, '')
  const landscape = /^(?:digital|mono)\/(?:[\w-]+\/)+[\w-]+$/i.test(path)
    ? { url: `https://pics.dmm.co.jp/${path}.jpg` }
    : undefined
  return {
    provider: { id: 'R18.dev', name: 'R18.dev', snapshot, recordKey: JSON.stringify([item.id, item.service]) },
    sources: ['R18.dev'],
    movie: {
      code: item.code,
      uniqueIds: [{ type: 'jav', value: item.code, default: true }],
      title: item.title,
      plot: item.plot || undefined,
      premiered: date,
      year: date?.slice(0, 4),
      runtime: /^\d{1,4}$/.test(item.minutes) && Number(item.minutes) > 0 ? Number(item.minutes) : undefined,
      actors: item.actors.map(named),
      directors: item.directors.map(named),
      genres: item.genres.map(named),
      studios: item.maker ? [named(item.maker)] : [],
      sets: item.series ? [named(item.series)] : [],
      art: landscape ? { landscape } : undefined,
    },
  }
}
