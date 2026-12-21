// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { GalleryRead } from '..'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
import { readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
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
  localStorage.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function configure() {
  userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stash)
  saveThePornDB(readThePornDB()!, tp)
}

function setup(names: string[]) {
  const settings = useGallerySettings()
  const sites = names.flatMap(name => settings.available.filter(site => site.name === name))
  expect(sites.map(site => site.name)).toEqual(names)
  settings.apply(sites, settings.permission.revision, sites.map(site => site.name))
  const { permission } = settings
  const pool = new GalleryPool()
  const read: GalleryRead = request => pool.read(request, '11', permission.signal)
  const source = createGallerySources({ cid: '3', permission, snapshot: { items: [file, { ...file, fid: '12', n: 'DEF-456.mp4' }], total: 2, order: 'file_name', asc: 1, fcMix: 0 } })
  const ctx = { read, signal: permission.signal }
  return { source, ctx, settings }
}

it('未配置和未勾选的资料库均不发起请求', async () => {
  const request = vi.spyOn(GMRequestInstance, 'request')
  const settings = useGallerySettings()
  expect(settings.available.map(site => site.name)).toEqual(['JavBus', 'JavDB'])
  configure()
  expect(settings.available.map(site => site.name)).toEqual(['JavBus', 'JavDB', 'StashDB', 'ThePornDB'])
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
  expect(result.meta.movie).toMatchObject({ source: name, title: '海风', actors: [{ name: name === 'StashDB' ? '甲' : '乙' }] })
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

it('两库按顺序查找，时长不符时才转下一库，冷却中禁止提前重置', async () => {
  vi.useFakeTimers()
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(Response.json({ data: [{ ...scene, duration: 300 }] }))
    .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '3' } }))
    .mockResolvedValueOnce(Response.json(stashHit))
  const { source, ctx } = setup(['ThePornDB', 'StashDB', 'JavDB'])
  const result = await source.resolve(file, ctx)
  expect(result.meta.detail).toMatch(/StashDB.*429/)
  const retry = () => source.resolve(file, { ...ctx, retry: true })
  await retry()
  expect(request).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(3000)
  expect((await retry()).meta.movie?.source).toBe('StashDB')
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
  expect(settings.permission.preferences.sites.map(site => site.name)).toEqual(['JavBus'])
  expect(request).toHaveBeenCalledOnce()
})

it('库返回访问失败时不换站，重置仅请求该库，命中无图也结束', async () => {
  configure()
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(new Response('secret', { status: 403 }))
    .mockResolvedValueOnce(Response.json({ data: [scene] }))
  const { source, ctx } = setup(['ThePornDB', 'StashDB'])
  const first = await source.resolve(file, ctx)
  expect(first.meta.detail).toMatch(/ThePornDB.*403/)
  expect(first.meta.detail).not.toMatch(/secret|sample-/)
  expect(request).toHaveBeenCalledOnce()
  const next = await source.resolve(file, { ...ctx, retry: true })
  expect(next.meta.movie?.source).toBe('ThePornDB')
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
  expect(first.meta.movie).toMatchObject({ source: 'StashDB', title: '海风' })
  const second = await source.resolve({ ...file, fid: '12', n: 'DEF-456.mp4' }, ctx)
  expect(second.confirmed).toBe(true)
  expect(second.meta.movie).toMatchObject({ source: 'StashDB', title: '海湾' })
  expect(get).toHaveBeenCalledOnce()
  expect(get.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'manual' })
  expect(request).toHaveBeenCalledTimes(2)
  userSettings.saveStashDB(stash, DEFAULT_STASHDB_CONFIG)
  expect(settings.permission.preferences.sites.map(site => site.name)).toEqual(['JavBus'])
})
