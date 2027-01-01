// @vitest-environment node
import { expect, it } from 'vitest'
import { movieSourceEntry } from '../model/fieldSource.ts'
import { r18Adapter, resolveR18 } from './r18.ts'

function sample(services: string[]) {
  const rows: unknown[] = []
  const parser = r18Adapter.create((_, row) => rows.push(row))
  function table(name: string, columns: string, records: string[][]) {
    parser.consume(`COPY public.derived_${name} (${columns}) FROM stdin;`)
    records.forEach(row => parser.consume(row.join('\t')))
    parser.consume('\\.')
  }
  for (const name of ['actress', 'director']) {
    table(name, 'id, name_kanji, name_romaji', [['1', '甲', ''], ['2', '乙', '']])
  }
  for (const name of ['maker', 'series', 'category']) {
    table(name, 'id, name_ja, name_en', [['1', '', 'Test']])
  }
  table('video_actress', 'content_id, actress_id, ordinality', [['v1', '2', '2'], ['v1', '1', '1']])
  table('video_director', 'content_id, director_id', [['v1', '2']])
  table('video_category', 'content_id, category_id', [['v1', '1']])
  table('video', 'content_id, service_code, dvd_id, title_ja, title_en, comment_ja, comment_en, runtime_mins, release_date, maker_id, series_id, jacket_full_url', services.map(service => ['v1', service, '123ABC-001', '标题', '', '', '概要', '90', '2025-01-01', '1', '1', 'https://example.org/untrusted']))
  parser.finish()
  return Array.from(parser.join(rows), ([, row]) => row)
}

it('joins the cast in billing order and retains the snapshot without trusting foreign image hosts', () => {
  const rows = sample(['digital'])
  const result = resolveR18('123abc001', rows, 'snapshot')
  expect(result?.movie).toMatchObject({
    actors: [{ name: '甲' }, { name: '乙' }],
    genres: [{ name: 'Test' }],
    title: '标题',
    plot: '概要',
    runtime: 90,
  })
  expect(result?.movie.art).toBeUndefined()
  expect(movieSourceEntry(result?.provider)).toMatchObject({ id: 'R18.dev', snapshot: 'snapshot', recordKey: '["v1","digital"]' })
  expect(resolveR18('ABC-001', rows, 'snapshot')).toBeUndefined()
})

it('rejects ambiguous releases and duplicate primary keys', () => {
  expect(resolveR18('123ABC-001', sample(['digital', 'mono']), 'snapshot')).toBeUndefined()
  expect(() => sample(['digital', 'digital'])).toThrow('主键重复')
})
