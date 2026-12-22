// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { userSettings } from '@/utils/userSettings'
import { useGalleryPermission, useGallerySettings } from '..'

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))

let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  user.state.data.uid = '101'
  pinia = createPinia()
  setActivePinia(pinia)
})
afterEach(() => {
  disposePinia(pinia)
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage'))
})

const key = '115Master_gallery_101'

function restart() {
  disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
  return useGallerySettings()
}

const DEFAULT_FREE_NAMES = ['JavDB', 'JavBus', 'Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']

it('新账号自动读取 NFO，按内置免密钥源推荐顺序查询，未确认账号不请求', () => {
  const store = useGallerySettings()
  const permission = useGalleryPermission()
  expect(permission.value.preferences).toEqual({ nfo: true, online: true, sites: store.available })
  expect(store.available.map(site => site.name)).toEqual(DEFAULT_FREE_NAMES)
  expect(store.displayOrder).toEqual(['NFO', ...DEFAULT_FREE_NAMES, 'TMDB', 'StashDB', 'ThePornDB'])
  expect(localStorage.getItem(key)).toBeNull()
  const previous = permission.value
  user.state.data.uid = ''
  expect(previous.signal.aborted).toBe(true)
  expect(permission.value.preferences).toEqual({ nfo: false, online: false, sites: [] })
  expect(store.apply([], permission.value.revision)).toBe(false)
  user.state.data.uid = '102'
  expect(store.apply([], previous.revision)).toBe(false)
  expect(permission.value.preferences.sites).toEqual(store.available)
})

it('已有顺序优先，关闭全部后重启及切号不复活，再启用按排序查询，且支持 NFO 开关与 12 项排序持久化', () => {
  const store = useGallerySettings()
  const order = ['JavBus', 'StashDB', 'JavDB', 'ThePornDB'] as const
  expect(store.apply(store.available, 0, [...order])).toBe(true)
  expect(store.permission.preferences.sites.map(site => site.name).slice(0, 2)).toEqual(['JavBus', 'JavDB'])
  expect(store.apply([], store.permission.revision, store.order, { nfo: false })).toBe(true)
  const next = restart()
  expect(next.permission.preferences).toEqual({ nfo: false, online: false, sites: [] })
  user.state.data.uid = '102'
  expect(next.permission.preferences.sites).toEqual(next.available)
  expect(next.permission.preferences.nfo).toBe(true)
  user.state.data.uid = '101'
  expect(next.permission.preferences.sites).toEqual([])
  expect(next.permission.preferences.nfo).toBe(false)
  expect(next.order.slice(0, 4)).toEqual([...order])
  next.apply(next.available, next.permission.revision, next.order, { nfo: true })
  expect(next.permission.preferences.sites.map(site => site.name).slice(0, 2)).toEqual(['JavBus', 'JavDB'])
})

it('旧版总开关不限制 NFO，保留已保存的单站、双站顺序和空列表', () => {
  const store = useGallerySettings()
  store.apply([], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  const db = store.available.find(site => site.name === 'JavDB')!
  const bus = store.available.find(site => site.name === 'JavBus')!
  for (const sites of [[db, bus], [db], []]) {
    localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: sites.length > 0, sites } }))
    window.dispatchEvent(new StorageEvent('storage', { key }))
    expect(store.permission.preferences).toEqual({ nfo: true, online: sites.length > 0, sites })
  }
})

it('老用户 v1 迁移保留显式关闭的 JavBus、自定义顺序，仅补齐新增免密钥来源且不自动启用需密钥来源', () => {
  const store = useGallerySettings()
  const db = store.available.find(site => site.name === 'JavDB')!
  store.apply([db], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  // 模拟 v1 老用户：显式只开了 JavDB（关了 JavBus），且自定义排序将 TMDB 置前
  localStorage.setItem(key, JSON.stringify({
    policy,
    orderVersion: 1,
    order: ['TMDB', 'JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
    preferences: { nfo: true, online: true, sites: [db] },
  }))
  saveTmdb(undefined, 'mock-only-migration')
  const migrated = restart()
  expect(migrated.order.slice(0, 5)).toEqual(['TMDB', 'JavDB', 'JavBus', 'StashDB', 'ThePornDB'])
  const enabledNames = migrated.permission.preferences.sites.map(site => site.name)
  expect(enabledNames).toContain('JavDB')
  expect(enabledNames).not.toContain('JavBus')
  expect(enabledNames).not.toContain('TMDB')
  expect(enabledNames).toEqual(expect.arrayContaining(['Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']))
})

it('坏数据或未知策略不启用在线站点', () => {
  for (const raw of ['{', 'null', '{"policy":{}}']) {
    localStorage.setItem(key, raw)
    expect(restart().permission.preferences.sites).toEqual([])
  }
})

it('新账号不默认授权自定义地址，改变域名后原许可失效，切回也不复用', () => {
  userSettings.saveJavOrigin('JavBus', 'https://changed.example.test')
  const store = useGallerySettings()
  expect(store.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  const javBus = store.available.find(site => site.name === 'JavBus')!
  store.apply([javBus], 0)
  const old = store.permission
  userSettings.saveJavOrigin('JavBus', 'https://second.example.test')
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  userSettings.saveJavOrigin('JavBus', 'https://changed.example.test')
  expect(restart().permission.preferences.online).toBe(false)
})

it('跨标签页清空授权会立即中止并保留空列表', () => {
  const store = useGallerySettings()
  const old = store.permission
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage'))
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(restart().permission.preferences.sites).toEqual([])
})

it('站点授权失效只撤销该站，旧请求不能撤销新会话', () => {
  const store = useGallerySettings()
  const javDB = store.available.find(site => site.name === 'JavDB')!
  const javBus = store.available.find(site => site.name === 'JavBus')!
  store.apply([javDB, javBus], store.permission.revision)
  const old = store.permission
  old.invalidate?.(javDB.origin)
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.permission.preferences.nfo).toBe(true)
  expect(store.permission.preferences.sites).toEqual([javBus])
  old.invalidate?.(javBus.origin)
  expect(restart().permission.preferences.sites).toEqual([javBus])
})

it('在其他账号改站再改回，不恢复旧账号曾授予该地址的许可', () => {
  userSettings.saveJavOrigin('JavBus', 'https://first.example.test')
  const store = useGallerySettings()
  store.apply(store.available, 0)
  user.state.data.uid = '102'
  userSettings.saveJavOrigin('JavBus', 'https://second.example.test')
  userSettings.saveJavOrigin('JavBus', 'https://first.example.test')
  user.state.data.uid = '101'
  expect(store.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
})

it('旧账号只追加缺项顺序，保存令牌不授权，账号独立且替换令牌后须重新开启', () => {
  const store = useGallerySettings()
  const javDB = store.available.find(site => site.name === 'JavDB')!
  store.apply([javDB], 0, ['JavDB', 'JavBus'])
  const old = JSON.parse(localStorage.getItem(key)!)
  old.order = old.order.filter((name: string) => name !== 'TMDB')
  localStorage.setItem(key, JSON.stringify(old))
  saveTmdb(undefined, 'mock-only-1')
  const current = restart()
  expect(current.order).toContain('TMDB')
  expect(current.permission.preferences.sites.map(site => site.name)).toEqual(['JavDB'])
  current.apply(current.available, 0, ['TMDB', ...current.order])
  expect(localStorage.getItem(key)).not.toContain('mock-only')
  const reloaded = restart()
  expect(reloaded.permission.preferences.sites[0]?.name).toBe('TMDB')
  user.state.data.uid = '102'
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toEqual(DEFAULT_FREE_NAMES)
  user.state.data.uid = '101'
  const previous = reloaded.permission
  saveTmdb(tmdbConfigId(), 'mock-only-2')
  expect(previous.signal.aborted).toBe(true)
  expect(reloaded.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  expect(saveTmdb(undefined, 'stale')).toBe('changed')
})
