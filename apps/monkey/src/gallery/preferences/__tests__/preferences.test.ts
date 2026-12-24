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

const DEFAULT_FREE_NAMES = ['JavDB', 'JavBus', 'Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']
const DEFAULT_FLATTENED_FREE_NAMES = ['JavDB', 'JavBus', 'Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TVmaze', 'AniList']

it('新账号自动读取 NFO，按四分类默认顺序查询，未确认账号不请求', () => {
  const store = useGallerySettings()
  const permission = useGalleryPermission()
  expect(permission.value.preferences.nfo).toBe(true)
  expect(permission.value.preferences.online).toBe(true)
  expect(permission.value.preferences.sites.map(site => site.name)).toEqual(DEFAULT_FLATTENED_FREE_NAMES)
  expect(store.available.map(site => site.name)).toEqual(DEFAULT_FREE_NAMES)
  expect(store.categoryOrders).toEqual({
    movie: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'],
    tv_episode: ['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'],
    anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'],
    jav_code: ['JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
  })
  expect(store.isDefaultOrder).toBe(true)
  expect(localStorage.getItem(key)).toBeNull()
  const previous = permission.value
  user.state.data.uid = ''
  expect(previous.signal.aborted).toBe(true)
  expect(permission.value.preferences).toMatchObject({ nfo: false, online: false, sites: [] })
  expect(store.apply([], permission.value.revision)).toBe(false)
  user.state.data.uid = '102'
  expect(store.apply([], previous.revision)).toBe(false)
  expect(permission.value.preferences.sites.map(site => site.name)).toEqual(DEFAULT_FLATTENED_FREE_NAMES)
})

it('四分类独立排序、关闭记忆槽位插回、平滑动态调序不中断 signal，且一键恢复全部默认排序保留开关与 NFO', () => {
  const store = useGallerySettings()
  const initialSignal = store.permission.signal

  // 1. 电影组关闭 JustWatch（全局同步），再将 IMDb 拖至第 1 位，重开 JustWatch 回到记忆第 5 位
  expect(store.toggleSource('JustWatch', false).saved).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(initialSignal.aborted).toBe(true)

  const afterDisableSignal = store.permission.signal
  expect(store.setCategoryOrder('movie', ['IMDb', 'Douban', 'Bangumi', 'Cinemeta']).saved).toBe(true)
  // 纯调序：不中断 signal，changeKind 为 reordered，仅影响 movie 分类
  expect(afterDisableSignal.aborted).toBe(false)
  expect(store.permission.changeKind).toBe('reordered')
  expect(store.permission.affectedCategories).toEqual(['movie'])
  expect(store.categoryOrders.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta', 'JustWatch', 'TMDB'])
  // 动画组不受电影组调序影响
  expect(store.categoryOrders.anime).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'])
  expect(store.isDefaultOrder).toBe(false)

  // 重开 JustWatch（expanded）：不中断 signal，JustWatch 回到记忆第 4 位
  expect(store.toggleSource('JustWatch', true).saved).toBe(true)
  expect(afterDisableSignal.aborted).toBe(false)
  expect(store.permission.changeKind).toBe('expanded')
  expect(store.categoryOrders.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta', 'JustWatch', 'TMDB'])

  // 关闭 NFO 与 JavBus，再点击「恢复全部默认排序」：仅恢复四组顺序，开关与 NFO 原样保留
  expect(store.setNfo(false).saved).toBe(true)
  expect(store.toggleSource('JavBus', false).saved).toBe(true)
  const resetResult = store.resetAllOrders()
  expect(resetResult.saved).toBe(true)
  expect(store.isDefaultOrder).toBe(true)
  expect(store.permission.preferences.nfo).toBe(false)
  expect(store.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')

  /** 持久化后重启校验 */
  const next = restart()
  expect(next.isDefaultOrder).toBe(true)
  expect(next.permission.preferences.nfo).toBe(false)
  expect(next.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
})

it('旧版总开关（无版本号 v0）不限制 NFO，自动迁移到四分类默认顺序并补齐新增免密钥来源', () => {
  const store = useGallerySettings()
  store.apply([], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  const db = store.available.find(site => site.name === 'JavDB')!
  const bus = store.available.find(site => site.name === 'JavBus')!

  // 空列表：尊重用户全关在线源，不复活
  localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: false, sites: [] } }))
  window.dispatchEvent(new StorageEvent('storage', { key }))
  expect(store.permission.preferences).toMatchObject({ nfo: true, online: false, sites: [] })

  // v0 仅保存了 JavDB（关闭了 JavBus）：保留 JavBus 关闭，补开 6 个新增免 Key 源
  localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: true, sites: [db] } }))
  const migratedV0 = restart()
  expect(migratedV0.permission.preferences.nfo).toBe(true)
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).toEqual(
    expect.arrayContaining(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']),
  )

  // v1 历史默认 JavBus -> JavDB（含旧版 2 项 images 白名单）-> 3 个关闭项：直接切到新版四分类默认顺序且保留 JavDB 授权
  localStorage.setItem(key, JSON.stringify({
    policy,
    orderVersion: 1,
    order: ['JavBus', 'JavDB', 'StashDB', 'ThePornDB', 'TMDB'],
    preferences: {
      nfo: true,
      online: true,
      sites: [
        bus,
        { name: 'JavDB', origin: 'https://javdb.com', images: ['https://javdb.com', 'https://c0.jdbstatic.com'] },
      ],
    },
  }))
  const migratedOldDefault = restart()
  expect(migratedOldDefault.isDefaultOrder).toBe(true)
  expect(migratedOldDefault.categoryOrders.jav_code).toEqual(['JavDB', 'JavBus', 'StashDB', 'ThePornDB'])
  expect(migratedOldDefault.categoryOrders.anime).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'])
  expect(migratedOldDefault.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
})

it('老用户 v1 显式自定义顺序迁移：保留显式关闭的 JavBus、保留用户将 TMDB 置前意图，仅补齐新增免密钥来源', () => {
  const store = useGallerySettings()
  const db = store.available.find(site => site.name === 'JavDB')!
  store.apply([db], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  localStorage.setItem(key, JSON.stringify({
    policy,
    orderVersion: 1,
    order: ['TMDB', 'JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
    preferences: { nfo: true, online: true, sites: [db] },
  }))
  saveTmdb(undefined, 'mock-only-migration')
  const migrated = restart()
  expect(migrated.categoryOrders.movie[0]).toBe('TMDB')
  expect(migrated.categoryOrders.jav_code).toEqual(['JavDB', 'JavBus', 'StashDB', 'ThePornDB'])
  const enabledNames = migrated.permission.preferences.sites.map(site => site.name)
  expect(enabledNames).toContain('JavDB')
  expect(enabledNames).not.toContain('JavBus')
  expect(enabledNames).not.toContain('TMDB')
  expect(enabledNames).toEqual(expect.arrayContaining(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']))
})

it('v3 旧记录仅补开从未记录过的新免 Key 源并升级原默认顺位，用户关闭后不再自动开启', () => {
  const store = useGallerySettings()
  store.apply(store.available, store.permission.revision)
  const saved = JSON.parse(localStorage.getItem(key)!)
  saved.preferences.sites = saved.preferences.sites.filter((site: { name: string }) => site.name !== 'Cinemeta')
  saved.knownSources = saved.knownSources.filter((name: string) => name !== 'Cinemeta')
  saved.categoryOrders = {
    movie: ['Douban', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'],
    tv_episode: ['Douban', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'],
    anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'],
    jav_code: ['JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
  }
  localStorage.setItem(key, JSON.stringify(saved))

  const migrated = restart()
  expect(migrated.permission.preferences.sites.map(site => site.name)).toContain('Cinemeta')
  expect(migrated.categoryOrders.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
  expect(migrated.categoryOrders.tv_episode).toEqual(['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'])
  expect(migrated.isDefaultOrder).toBe(true)

  expect(migrated.toggleSource('Cinemeta', false).saved).toBe(true)
  const reloaded = restart()
  expect(reloaded.permission.preferences.sites.map(site => site.name)).not.toContain('Cinemeta')
})

it('v3 已授权来源同步最新受信任图床域名，同时保留显式关闭项', () => {
  const store = useGallerySettings()
  store.apply(store.available, store.permission.revision)
  const saved = JSON.parse(localStorage.getItem(key)!)
  const cinemeta = saved.preferences.sites.find((site: { name: string }) => site.name === 'Cinemeta')
  cinemeta.images = ['https://images.metahub.space']
  saved.preferences.sites = saved.preferences.sites.filter((site: { name: string }) => site.name !== 'TVmaze')
  localStorage.setItem(key, JSON.stringify(saved))

  const migrated = restart()
  expect(migrated.permission.preferences.sites.find(site => site.name === 'Cinemeta')?.images).toEqual(['https://live.metahub.space'])
  expect(migrated.permission.preferences.sites.map(site => site.name)).not.toContain('TVmaze')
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
  expect(reloaded.categoryOrders.movie[0]).toBe('TMDB')
  user.state.data.uid = '102'
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toEqual(DEFAULT_FLATTENED_FREE_NAMES)
  user.state.data.uid = '101'
  const previous = reloaded.permission
  saveTmdb(tmdbConfigId(), 'mock-only-2')
  expect(previous.signal.aborted).toBe(true)
  expect(reloaded.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
  expect(reloaded.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  expect(saveTmdb(undefined, 'stale')).toBe('changed')
})
