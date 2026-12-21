// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { findTmdbMovie } from '../tmdb'
import { tmdbQuery, withoutTmdbId } from '../tmdbQuery'

afterEach(() => {
  saveTmdb(tmdbConfigId(), '')
})

it('优先明确 ID，拒绝冲突和非电影，去除年份、发行和清晰度标签', () => {
  expect(tmdbQuery('新片.mp4', ['15'])).toEqual({ id: 15 })
  expect(tmdbQuery('新片 {tmdb-42}.mkv', ['15'])).toBeUndefined()
  expect(tmdbQuery('新片_[tmdbid=42].mkv')).toEqual({ id: 42 })
  expect(withoutTmdbId('新片.tmdb-42.mkv')).not.toContain('42')
  expect(tmdbQuery('雾港来信 (2024).1080p.mp4')).toEqual({ title: '雾港来信', year: '2024' })
  expect(tmdbQuery('Mist.Harbor.2024.WEB-DL.mkv')).toEqual({ title: 'Mist Harbor', year: '2024' })
  expect(tmdbQuery('雾港来信.1080p.mp4')).toEqual({ title: '雾港来信' })
  for (const name of ['IMG_1234.mp4', 'S01E02.mkv', 'ABC-123.mp4', '演示@站点.mp4', 'demo/片名.mp4'])
    expect(tmdbQuery(name)).toBeUndefined()
})

const film = { id: 42, release_date: '2024-01-03', title: '雾港来信', original_title: 'Mist Harbor' }
const signal = new AbortController().signal

it('逗号分隔时保持续集数字，去除年份后的发行信息', () => {
  for (const ext of ['', '.mkv'])
    expect(tmdbQuery(`Glass,Island,2,2006,BluRay,1080p,PCM,5,1,x265,10bit-XYZ${ext}`)).toEqual({ title: 'Glass Island 2', year: '2006' })
  expect(tmdbQuery('Glass,Island,2,BluRay,1080p.mkv')).toEqual({ title: 'Glass Island 2' })
  expect(tmdbQuery('Hello, World (2024).mp4')).toEqual({ title: 'Hello, World', year: '2024' })
  expect(tmdbQuery('Glass,Island,S01,E02,2024.mkv')).toBeUndefined()
  expect(tmdbQuery('雾港来信.ABC-123 (2024).mkv')).toBeUndefined()
})

const bilingual = '雾港来信.Mist Harbor (2024) - 1080p.Blu-ray.H.264.DTS-HD2.0.mkv'

it('双语片名仍优先使用明确 ID，拒绝冲突及剧集', () => {
  expect(tmdbQuery(bilingual, ['42'])).toEqual({ id: 42 })
  expect(tmdbQuery(`[tmdb-42] ${bilingual}`)).toEqual({ id: 42 })
  expect(tmdbQuery(`[tmdb-42] ${bilingual}`, ['84'])).toBeUndefined()
  expect(tmdbQuery(`S01E03.${bilingual}`)).toBeUndefined()
})

it('分开查询双语片名，同一电影只获取一次详情', async () => {
  saveTmdb(undefined, 'mock-only')
  const send = vi.fn(async (url: string) => Response.json(url.includes('/search/') ? { results: [film] } : film))
  const movie = await findTmdbMovie(tmdbQuery(bilingual)!, tmdbConfigId()!, signal, send)
  expect(movie?.title).toBe(film.title)
  expect(send.mock.calls.map(([url]) => new URL(url).searchParams.get('query'))).toEqual(['雾港来信', 'Mist Harbor', null])
})

it('中文译名不同时核对英文搜索结果及详情中的英文译名', async () => {
  saveTmdb(undefined, 'mock-only')
  const query = tmdbQuery('海岸来客.Coast Visitor (2024) - 1080p.WEB-DL.H.264.AAC2.0')!
  const item = { ...film, title: '海边访客', original_title: '海の客' }
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ results: [] }))
    .mockResolvedValueOnce(Response.json({ results: [{ ...item, title: 'Coast Visitor' }] }))
    .mockResolvedValueOnce(Response.json({ ...item, translations: { translations: [{ iso_639_1: 'en', data: { title: 'Coast Visitor' } }] } }))
  expect((await findTmdbMovie(query, tmdbConfigId()!, signal, send))?.title).toBe(item.title)
  expect(Object.fromEntries(new URL(send.mock.calls[1]![0]).searchParams)).toMatchObject({ query: 'Coast Visitor', language: 'en-US', primary_release_year: '2024' })
  expect(send.mock.calls[2]![0]).toContain('translations')
})

it('双语片名指向不同电影或详情不符时跳过', async () => {
  saveTmdb(undefined, 'mock-only')
  for (const conflict of [true, false]) {
    const send = vi.fn()
      .mockResolvedValueOnce(Response.json({ results: [film] }))
      .mockResolvedValueOnce(Response.json({ results: [{ ...film, id: conflict ? 84 : 42 }] }))
      .mockResolvedValueOnce(Response.json({ ...film, title: '另一部', original_title: 'Another Film' }))
    expect(await findTmdbMovie(tmdbQuery(bilingual)!, tmdbConfigId()!, signal, send)).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(conflict ? 2 : 3)
  }
})

it.each([
  { results: [film, { ...film, id: 84 }] },
  { results: [film], total_pages: 2 },
  { results: [{ ...film, release_date: '2001-02-04' }] },
  { results: [{ ...film, original_title: 'Mist Harbor 2' }] },
])('同名歧义或不匹配时不请求详情 %#', async (result) => {
  saveTmdb(undefined, 'mock-only')
  const send = vi.fn().mockResolvedValueOnce(Response.json(result))
  expect(await findTmdbMovie({ title: 'Mist Harbor', year: '2024' }, tmdbConfigId()!, signal, send)).toBeUndefined()
  expect(send).toHaveBeenCalledOnce()
})

it('换令牌后停止旧搜索，不将响应及请求细节带入错误', async () => {
  saveTmdb(undefined, 'mock-only')
  const config = tmdbConfigId()!
  const send = vi.fn().mockImplementationOnce(async () => {
    saveTmdb(config, 'replacement')
    return Response.json({ results: [film] })
  })
  expect(await findTmdbMovie({ title: film.title }, config, signal, send)).toBeUndefined()
  expect(await findTmdbMovie({ id: 42 }, config, signal, send)).toBeUndefined()
  expect(send).toHaveBeenCalledOnce()
  send.mockRejectedValueOnce(new Error('sensitive body'))
  await expect(findTmdbMovie({ id: 42 }, tmdbConfigId()!, signal, send)).rejects.toThrow(/^TMDB 查询失败，请稍后重试或检查访问令牌。$/)
})
