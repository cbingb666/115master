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
