// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { GalleryRead } from '..'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
import { readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { userSettings } from '@/utils/userSettings'
import { createGallerySources } from '..'
import { GalleryPool } from '../../media/read'
import { useGallerySettings } from '../../preferences'

vi.mock('@/store/userAq', () => ({ useUserAqStore: () => ({ state: { data: { uid: '101' } } }) }))

const stash = { endpoint: 'https://example.test/graphql', apiKey: 'sample-stash' }
const tp = { apiKey: 'sample-theporn' }
const file = { fc: 1, iv: 1, cid: '3', fid: '11', n: 'demo.test@ABC-123-C.mp4', play_long: 120 } as Share.Entity.FileItem
const scene = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', deleted: false, code: 'ABC-123', sku: 'ABC-123', title: '海风', duration: 120 }
const stashHit = { data: { queryScenes: { scenes: [{ ...scene, performers: [{ as: '甲' }], images: [{ url: 'https://example.test/photo' }, { url: 'https://other.test/leak.jpg' }] }] }, byTitle: { scenes: [] } } }
const tpHit = { data: [{ ...scene, performers: [{ name: '乙' }], image: 'https://cdn.theporndb.net/photo.jpg' }] }
let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
})
afterEach(() => {
  disposePinia(pinia)
  userSettings.saveStashDB(stash, DEFAULT_STASHDB_CONFIG)
  saveThePornDB(readThePornDB()!, { apiKey: '' })
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function configure() {
  userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stash)
  saveThePornDB(readThePornDB()!, tp)
}

function setup(names: string[], video = file) {
  const settings = useGallerySettings()
  const sites = names.flatMap(name => settings.available.filter(site => site.name === name))
  expect(sites.map(site => site.name)).toEqual(names)
  settings.apply(sites, settings.permission.revision, sites.map(site => site.name))
  const { permission } = settings
  const pool = new GalleryPool()
  const read: GalleryRead = request => pool.read(request, '11', permission.signal)
  const source = createGallerySources({ cid: '3', permission, snapshot: { items: [video, { ...file, fid: '12', n: 'DEF-456.mp4' }], total: 2, order: 'file_name', asc: 1, fcMix: 0 } })
  const ctx = { read, signal: permission.signal }
  return { source, ctx, settings }
}

it('未配置和未勾选的资料库均不发起请求', async () => {
  const request = vi.spyOn(GMRequestInstance, 'request')
  const settings = useGallerySettings()
  expect(settings.available.map(site => site.name)).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList'])
  configure()
  expect(settings.available.map(site => site.name)).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList', 'StashDB', 'ThePornDB'])
  const { source, ctx } = setup([])
  await source.resolve(file, ctx)
  expect(request).not.toHaveBeenCalled()
})

it.each(['StashDB', 'ThePornDB'])('%s 单站复用编号匹配和已加载资料，图片不带密钥，撤权即取消', async (name) => {
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request').mockResolvedValueOnce(Response.json(name === 'StashDB' ? stashHit : tpHit))
  const image = vi.spyOn(GMRequestInstance, 'get').mockResolvedValueOnce(new Response('sample'))
  const { source, ctx, settings } = setup([name])
  const result = await source.resolve(file, ctx)
  expect(result.meta.source).toBe(name)
  expect(result.meta.movie).toMatchObject({ title: '海风', actors: [{ name: name === 'StashDB' ? '甲' : '乙' }] })
  expect(result.stills).toHaveLength(1)
  await result.stills[0]!.load(ctx)
  expect(image).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ credentials: 'omit', redirect: 'error' }))
  expect(image.mock.calls[0]![1]?.headers).toBeUndefined()
  await source.resolve(file, ctx)
  expect(request).toHaveBeenCalledOnce()
  const [url, init] = request.mock.calls[0]!
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-cache' })
  if (name === 'StashDB') {
    expect(url).toBe(stash.endpoint)
    expect(JSON.parse(String(init?.body)).variables).toEqual({ code: 'ABC-123' })
    expect(init?.headers).toMatchObject({ ApiKey: stash.apiKey })
    userSettings.saveStashDB(stash, DEFAULT_STASHDB_CONFIG)
  }
  else {
    expect(url).toBe('https://api.theporndb.net/jav?q=ABC-123&per_page=15')
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${tp.apiKey}` })
    saveThePornDB(tp, { apiKey: '' })
  }
  expect(localStorage.getItem('115Master_gallery_101')).not.toMatch(/sample-|graphql/)
  expect(ctx.signal.aborted).toBe(true)
  expect(settings.permission.preferences.sites).toEqual([])
  await expect(source.resolve(file, ctx)).rejects.toThrow()
})

it('两库按顺序查找，时长不符时才转下一库，遇 429 冷却中禁止提前重置，冷却期满重试恢复', async () => {
  vi.useFakeTimers()
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(Response.json({ data: [{ ...scene, duration: 300 }] }))
    .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '3' } }))
    .mockResolvedValueOnce(Response.json(stashHit))
  const { source, ctx } = setup(['ThePornDB', 'StashDB'])
  const result = await source.resolve(file, ctx)
  expect(result.meta.detail).toMatch(/StashDB.*429/)
  const retry = () => source.resolve(file, { ...ctx, retry: true })
  await retry()
  expect(request).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(3000)
  expect((await retry()).meta.source).toBe('StashDB')
  expect(request).toHaveBeenCalledTimes(3)
})

it('库密钥改变时终止在途查询，保留其他站点的授权且不再使用旧结果', async () => {
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request').mockImplementationOnce(async (_, options) =>
    new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('已撤权')))))
  const { source, ctx, settings } = setup(['ThePornDB', 'JavBus'])
  const pending = source.resolve(file, ctx)
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  saveThePornDB(tp, { apiKey: 'sample-new' })
  await expect(pending).rejects.toThrow()
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  expect(settings.permission.preferences.sites.map(site => site.name)).toEqual(['ThePornDB', 'JavBus'])
  expect(settings.categoryEnabled.jav_code).toEqual(['ThePornDB', 'JavBus'])
  expect(request).toHaveBeenCalledOnce()
})

it('单库返回访问失败时自动切至后续健康源；仅单库启用时展示脱敏错误且允许重试恢复', async () => {
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(new Response('secret', { status: 403 }))
    .mockResolvedValueOnce(Response.json(stashHit))
  const multi = setup(['ThePornDB', 'StashDB'])
  const fallbackHit = await multi.source.resolve(file, multi.ctx)
  expect(fallbackHit.meta.source).toBe('StashDB')
  expect(request).toHaveBeenCalledTimes(2)

  request.mockClear()
  request
    .mockResolvedValueOnce(new Response('secret', { status: 403 }))
    .mockResolvedValueOnce(Response.json({ data: [scene] }))
  const single = setup(['ThePornDB'])
  const first = await single.source.resolve(file, single.ctx)
  expect(first.meta.detail).toMatch(/ThePornDB.*403/)
  expect(first.meta.detail).not.toMatch(/secret|sample-/)
  expect(request).toHaveBeenCalledOnce()
  const next = await single.source.resolve(file, { ...single.ctx, retry: true })
  expect(next.meta.source).toBe('ThePornDB')
  expect(next.meta.detail).toBeUndefined()
  expect(request).toHaveBeenCalledTimes(2)
})

it('javBus 确认验证阻塞后按序回退到已授权的资料库，并保留撤权与不重复请求', async () => {
  configure()
  const get = vi.spyOn(GMRequestInstance, 'get')
    .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: 'https://www.javbus.com/doc/driver-verify?referer=https%3A%2F%2Fwww.javbus.com%2FABC-123' } }))
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(Response.json(stashHit))
    .mockResolvedValueOnce(Response.json({ data: { queryScenes: { scenes: [{ ...scene, code: 'DEF-456', sku: 'DEF-456', title: '海湾' }] }, byTitle: { scenes: [] } } }))
  const { source, ctx, settings } = setup(['JavBus', 'StashDB'])
  const first = await source.resolve(file, ctx)
  expect(first.confirmed).toBe(true)
  expect(first.meta.source).toBe('StashDB')
  expect(first.meta.movie).toMatchObject({ title: '海风' })
  const second = await source.resolve({ ...file, fid: '12', n: 'DEF-456.mp4' }, ctx)
  expect(second.confirmed).toBe(true)
  expect(second.meta.source).toBe('StashDB')
  expect(second.meta.movie).toMatchObject({ title: '海湾' })
  expect(get).toHaveBeenCalledOnce()
  expect(get.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'manual' })
  expect(request).toHaveBeenCalledTimes(2)
  userSettings.saveStashDB(stash, DEFAULT_STASHDB_CONFIG)
  expect(settings.permission.preferences.sites.map(site => site.name)).toEqual(['JavBus'])
})

it('tMDB 仅启用后查询，普通片名携带年份，复用资料且图片不带令牌', async () => {
  const video = { ...file, n: '雾港来信 (2024).1080p.mp4' }
  saveTmdb(undefined, 'sample-tmdb')
  const film = { id: 42, title: '雾港来信', release_date: '2024-05-11' }
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(Response.json({ results: [film, { ...film, id: 5, release_date: '2025-05-01' }] }))
    .mockResolvedValueOnce(Response.json({
      ...film,
      vote_average: 7.8,
      vote_count: 22,
      overview: '来自灯塔的信',
      poster_path: '/poster.jpg',
      credits: { cast: [{ name: '林舟' }] },
      images: { backdrops: [{ file_path: '/scene.jpg' }, { file_path: '//other.test/bad.jpg' }] },
    }))
  const disabled = setup([], video)
  await disabled.source.resolve(video, disabled.ctx)
  expect(request).not.toHaveBeenCalled()
  const { source, ctx } = setup(['TMDB'], video)
  const result = await source.resolve(video, ctx)
  expect(result.meta.source).toBe('TMDB')
  expect(result.meta.movie).toMatchObject({ title: film.title, plot: '来自灯塔的信', actors: [{ name: '林舟' }], ratings: [{ value: 7.8 }] })
  await source.resolve(video, ctx)
  expect(request).toHaveBeenCalledTimes(2)
  const [url, init] = request.mock.calls[0]!
  expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ language: 'zh-CN', query: film.title, primary_release_year: '2024' })
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-cache', headers: { Authorization: 'Bearer sample-tmdb' } })
  expect(request.mock.calls[1]![0]).toContain('/movie/42?')
  expect(result.stills).toHaveLength(1)
  const get = vi.spyOn(GMRequestInstance, 'get').mockResolvedValueOnce(new Response('sample'))
  await result.stills[0]!.load(ctx)
  expect(get.mock.calls[0]![0]).toBe('https://image.tmdb.org/t/p/w780/scene.jpg')
  expect(get.mock.calls[0]![1]?.headers).toBeUndefined()
})

it.each([404, 429, 503])('tMDB 按 ID 请求遇到 %s 时按顺序回退已授权的编号来源', async (status) => {
  configure()
  saveTmdb(undefined, 'sample-tmdb')
  const video = { ...file, n: 'ABC-123 [tmdb-42].mp4' }
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(new Response('error', { status }))
    .mockResolvedValueOnce(Response.json(tpHit))
  const { source, ctx } = setup(['TMDB', 'ThePornDB'], video)
  expect((await source.resolve(video, ctx)).meta.source).toBe('ThePornDB')
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/3/movie/42', '/jav'])
})
