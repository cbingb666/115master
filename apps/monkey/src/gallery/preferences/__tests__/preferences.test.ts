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

it('新账号自动读取 NFO，按内置双站顺序查询，未确认账号不请求', () => {
  const store = useGallerySettings()
  const permission = useGalleryPermission()
  expect(permission.value.preferences).toEqual({ nfo: true, online: true, sites: store.available })
  expect(store.available.map(site => site.name)).toEqual(['JavBus', 'JavDB'])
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

it('已有顺序优先，关闭全部后重启及切号不复活，再启用按排序查询', () => {
  const store = useGallerySettings()
  const order = ['JavDB', 'StashDB', 'JavBus', 'ThePornDB'] as const
  expect(store.apply(store.available, 0, [...order])).toBe(true)
  expect(store.permission.preferences.sites).toEqual([...store.available].reverse())
  expect(store.apply([], store.permission.revision)).toBe(true)
  const next = restart()
  expect(next.permission.preferences).toEqual({ nfo: true, online: false, sites: [] })
  user.state.data.uid = '102'
  expect(next.permission.preferences.sites).toEqual(next.available)
  user.state.data.uid = '101'
  expect(next.permission.preferences.sites).toEqual([])
  expect(next.order).toEqual([...order, 'TMDB'])
  next.apply(next.available, next.permission.revision)
  expect(next.permission.preferences.sites).toEqual([...next.available].reverse())
})

it('旧版总开关不限制 NFO，保留已保存的单站、双站顺序和空列表', () => {
  const store = useGallerySettings()
  store.apply([], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  const [bus, db] = store.available
  for (const sites of [[db, bus], [db], []]) {
    localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: sites.length > 0, sites } }))
    window.dispatchEvent(new StorageEvent('storage', { key }))
    expect(store.permission.preferences).toEqual({ nfo: true, online: sites.length > 0, sites })
  }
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
  expect(store.permission.preferences.sites).toEqual([store.available[1]])
  store.apply([store.available[0]!], 0)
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
  const old = store.permission
  old.invalidate?.(store.available[0]!.origin)
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.permission.preferences.nfo).toBe(true)
  expect(store.permission.preferences.sites).toEqual([store.available[1]])
  old.invalidate?.(store.available[1]!.origin)
  expect(restart().permission.preferences.sites).toEqual([store.available[1]])
})

it('在其他账号改站再改回，不恢复旧账号曾授予该地址的许可', () => {
  userSettings.saveJavOrigin('JavBus', 'https://first.example.test')
  const store = useGallerySettings()
  store.apply(store.available, 0)
  user.state.data.uid = '102'
  userSettings.saveJavOrigin('JavBus', 'https://second.example.test')
  userSettings.saveJavOrigin('JavBus', 'https://first.example.test')
  user.state.data.uid = '101'
  expect(store.permission.preferences.sites.map(site => site.name)).toEqual(['JavDB'])
})

it('旧账号只追加 TMDB 顺序，保存令牌不授权，账号独立且替换令牌后须重新开启', () => {
  const store = useGallerySettings()
  store.apply([store.available[1]!], 0, ['JavDB', 'JavBus'])
  const old = JSON.parse(localStorage.getItem(key)!)
  old.order.pop()
  localStorage.setItem(key, JSON.stringify(old))
  saveTmdb(undefined, 'mock-only-1')
  const current = restart()
  expect(current.order).toEqual(['JavDB', 'JavBus', 'StashDB', 'ThePornDB', 'TMDB'])
  expect(current.permission.preferences.sites.map(site => site.name)).toEqual(['JavDB'])
  current.apply(current.available, 0, ['TMDB', ...current.order])
  expect(localStorage.getItem(key)).not.toContain('mock-only')
  const reloaded = restart()
  expect(reloaded.permission.preferences.sites[0]?.name).toBe('TMDB')
  user.state.data.uid = '102'
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toEqual(['JavBus', 'JavDB'])
  user.state.data.uid = '101'
  const previous = reloaded.permission
  saveTmdb(tmdbConfigId(), 'mock-only-2')
  expect(previous.signal.aborted).toBe(true)
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toEqual(['JavDB', 'JavBus'])
  expect(saveTmdb(undefined, 'stale')).toBe('changed')
})
