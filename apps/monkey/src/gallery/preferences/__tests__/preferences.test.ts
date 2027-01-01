// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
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
  localStorage.clear()
  userSettings.saveStashDB(userSettings.readStashDB() ?? DEFAULT_STASHDB_CONFIG, { ...DEFAULT_STASHDB_CONFIG, apiKey: '' })
  window.dispatchEvent(new StorageEvent('storage'))
})

const key = '115Master_gallery_101'

function restart() {
  disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
  return useGallerySettings()
}

function resetStore() {
  disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
}

const DEFAULT_FREE_NAMES = ['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']
const DEFAULT_FLATTENED_FREE_NAMES = ['JavDB', 'JavBus', 'AVBase', 'Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TVmaze', 'AniList']

it('新账号按四分类默认启用来源，分类开关与排序独立保存', () => {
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
    jav_code: ['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'],
  })
  expect(store.categoryEnabled).toEqual({
    movie: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'],
    tv_episode: ['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch'],
    anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'],
    jav_code: ['JavDB', 'JavBus', 'AVBase'],
  })
  expect(store.isDefaultOrder).toBe(true)
  expect(localStorage.getItem(key)).toBeNull()
  const previous = permission.value
  user.state.data.uid = ''
  expect(previous.signal.aborted).toBe(true)
  expect(permission.value.preferences).toMatchObject({ nfo: false, online: false, sites: [] })
  expect(permission.value.preferences.categoryEnabled).toEqual({ movie: [], tv_episode: [], anime: [], jav_code: [] })
  expect(store.apply([], permission.value.revision)).toBe(false)
  user.state.data.uid = '102'
  expect(store.apply([], previous.revision)).toBe(false)
  expect(permission.value.preferences.sites.map(site => site.name)).toEqual(DEFAULT_FLATTENED_FREE_NAMES)
})

it('分类内关闭来源只影响该分类，保留授权与未启用槽位，调序和恢复默认也只影响当前分类', () => {
  const store = useGallerySettings()
  const initialSignal = store.permission.signal

  expect(store.toggleCategorySource('movie', 'JustWatch', false).saved).toBe(true)
  // 关闭单分类来源不撤权，不中断长廊 signal
  expect(store.permission.revoked).toBe(false)
  expect(initialSignal.aborted).toBe(false)
  expect(store.permission.changeKind).toBe('reordered')
  expect(store.permission.affectedCategories).toEqual(['movie'])
  expect(store.categoryEnabled.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi'])
  expect(store.categoryEnabled.tv_episode).toContain('JustWatch')
  expect(store.categoryEnabled.anime).toContain('JustWatch')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('JustWatch')
  expect(store.permission.preferences.online).toBe(true)

  expect(store.setCategoryOrder('movie', ['IMDb', 'Douban', 'Bangumi', 'Cinemeta']).saved).toBe(true)
  expect(initialSignal.aborted).toBe(false)
  expect(store.permission.changeKind).toBe('reordered')
  expect(store.permission.affectedCategories).toEqual(['movie'])
  expect(store.categoryOrders.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta', 'JustWatch', 'TMDB'])
  expect(store.categoryEnabled.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta'])
  expect(store.categoryOrders.anime).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'])
  expect(store.isCategoryOrderDefault('movie')).toBe(false)
  expect(store.isCategoryOrderDefault('anime')).toBe(true)

  /** 重新开启只恢复电影分类，并在记忆位置插回 */
  expect(store.toggleCategorySource('movie', 'JustWatch', true).saved).toBe(true)
  expect(initialSignal.aborted).toBe(false)
  expect(store.permission.changeKind).toBe('reordered')
  expect(store.categoryOrders.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta', 'JustWatch', 'TMDB'])
  expect(store.categoryEnabled.movie).toEqual(['IMDb', 'Douban', 'Bangumi', 'Cinemeta', 'JustWatch'])

  // 仅恢复电影分类顺序，其他分类自定义顺序与开关保持不变
  store.setCategoryOrder('anime', ['AniList', 'Bangumi', 'Douban', 'JustWatch', 'IMDb'])
  expect(store.resetCategoryOrder('movie').saved).toBe(true)
  expect(store.isCategoryOrderDefault('movie')).toBe(true)
  expect(store.categoryOrders.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
  expect(store.categoryEnabled.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])
  expect(store.categoryOrders.anime[0]).toBe('AniList')
  expect(store.categoryEnabled.anime[0]).toBe('AniList')

  const saved = JSON.parse(localStorage.getItem(key)!)
  expect(saved.orderVersion).toBe(4)
  expect(saved.categoryEnabled).toEqual(store.categoryEnabled)

  const next = restart()
  expect(next.isCategoryOrderDefault('movie')).toBe(true)
  expect(next.categoryOrders.anime[0]).toBe('AniList')
  expect(next.categoryEnabled.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])
})

it('关闭所有分类来源后 online 为 false，重新开启任一分类即可恢复', () => {
  const store = useGallerySettings()
  for (const category of ['movie', 'tv_episode', 'anime', 'jav_code'] as const) {
    for (const id of [...store.categoryEnabled[category]]) {
      expect(store.toggleCategorySource(category, id, false).saved).toBe(true)
    }
  }
  expect(store.permission.preferences.online).toBe(false)
  expect(store.toggleCategorySource('movie', 'Douban', true).saved).toBe(true)
  expect(store.permission.preferences.online).toBe(true)
})

it('配置 Key 后自动加入适用分类并启用，可逐类关闭，移除 Key 后从所有分类禁用', () => {
  const store = useGallerySettings()
  const initialSignal = store.permission.signal

  saveTmdb(undefined, 'mock-tmdb-token')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
  expect(store.categoryEnabled.movie).toContain('TMDB')
  expect(store.categoryEnabled.tv_episode).toContain('TMDB')
  expect(store.categoryEnabled.anime).toContain('TMDB')
  expect(store.categoryEnabled.jav_code).not.toContain('TMDB')
  expect(store.permission.changeKind).toBe('expanded')
  expect(store.permission.revoked).toBe(false)
  expect(initialSignal.aborted).toBe(false)
  expect(store.permission.affectedCategories).toEqual(['movie', 'tv_episode', 'anime'])

  /** 逐类关闭 TMDB 只影响电影分类 */
  expect(store.toggleCategorySource('movie', 'TMDB', false).saved).toBe(true)
  expect(store.categoryEnabled.movie).not.toContain('TMDB')
  expect(store.categoryEnabled.tv_episode).toContain('TMDB')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('TMDB')

  /** 轮换 Key 保留既有分类开关 */
  const rotatedSignal = store.permission.signal
  saveTmdb(tmdbConfigId(), 'rotated-tmdb-token')
  expect(store.categoryEnabled.movie).not.toContain('TMDB')
  expect(store.categoryEnabled.tv_episode).toContain('TMDB')
  expect(store.categoryEnabled.anime).toContain('TMDB')
  expect(store.permission.preferences.sites.filter(site => site.name === 'TMDB')).toHaveLength(1)
  expect(rotatedSignal.aborted).toBe(true)

  /** 移除 Key 后从所有适用分类消失并触发撤权 */
  const keySignal = store.permission.signal
  saveTmdb(tmdbConfigId(), '')
  expect(store.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
  expect(store.categoryEnabled.movie).not.toContain('TMDB')
  expect(store.categoryEnabled.tv_episode).not.toContain('TMDB')
  expect(store.categoryEnabled.anime).not.toContain('TMDB')
  expect(store.permission.revoked).toBe(true)
  expect(keySignal.aborted).toBe(true)

  // 再次配置 Key 重新自动加入并启用
  saveTmdb(tmdbConfigId(), 'new-tmdb-token')
  expect(store.categoryEnabled.movie).toContain('TMDB')
  expect(store.categoryEnabled.tv_episode).toContain('TMDB')
  expect(store.categoryEnabled.anime).toContain('TMDB')
})

it('配置 StashDB Key 只在番号分类默认启用', () => {
  const store = useGallerySettings()
  const result = userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, { ...DEFAULT_STASHDB_CONFIG, apiKey: 'mock-stash-key' })
  expect(result.status).toBe('saved')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('StashDB')
  expect(store.categoryEnabled.jav_code).toContain('StashDB')
  expect(store.categoryEnabled.movie).not.toContain('StashDB')
  expect(store.categoryEnabled.tv_episode).not.toContain('StashDB')
  expect(store.categoryEnabled.anime).not.toContain('StashDB')
})

it('旧版总开关（无版本号 v0）不限制 NFO，迁移四分类启用列表并补齐新增免密钥来源', () => {
  const store = useGallerySettings()
  store.apply([], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  const db = store.available.find(site => site.name === 'JavDB')!
  const bus = store.available.find(site => site.name === 'JavBus')!

  localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: false, sites: [] } }))
  window.dispatchEvent(new StorageEvent('storage', { key }))
  expect(store.permission.preferences).toMatchObject({ nfo: true, online: false, sites: [] })
  expect(store.categoryEnabled).toEqual({ movie: [], tv_episode: [], anime: [], jav_code: [] })

  localStorage.setItem(key, JSON.stringify({ policy, preferences: { nfo: false, online: true, sites: [db] } }))
  const migratedV0 = restart()
  expect(migratedV0.permission.preferences.nfo).toBe(true)
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
  expect(migratedV0.permission.preferences.sites.map(site => site.name)).toEqual(
    expect.arrayContaining(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']),
  )
  expect(migratedV0.categoryEnabled.jav_code).toEqual(['JavDB', 'AVBase'])
  expect(migratedV0.categoryEnabled.movie).not.toContain('JavDB')
  expect(migratedV0.categoryEnabled.movie).toContain('Douban')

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
  expect(migratedOldDefault.categoryOrders.jav_code).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'])
  expect(migratedOldDefault.categoryOrders.anime).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'])
  expect(migratedOldDefault.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  expect(migratedOldDefault.categoryEnabled.jav_code).toEqual(['JavDB', 'JavBus', 'AVBase'])
})

it('老用户 v1 显式自定义顺序迁移：保留显式关闭 JavBus 与 TMDB 置前意图，仅补齐新增免密钥来源', () => {
  const store = useGallerySettings()
  const db = store.available.find(site => site.name === 'JavDB')!
  store.apply([db], 0)
  const { policy } = JSON.parse(localStorage.getItem(key)!)
  const bus = store.available.find(site => site.name === 'JavBus')!
  // 模拟旧记录，先释放当前 store 避免保存认证时覆盖夹具
  resetStore()
  localStorage.setItem(key, JSON.stringify({
    policy,
    orderVersion: 1,
    order: ['TMDB', 'JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
    preferences: { nfo: true, online: true, sites: [db, bus] },
  }))
  saveTmdb(undefined, 'mock-only-migration')
  const migrated = restart()
  expect(migrated.categoryOrders.movie[0]).toBe('TMDB')
  expect(migrated.categoryOrders.jav_code).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'])
  const enabledNames = migrated.permission.preferences.sites.map(site => site.name)
  expect(enabledNames).toContain('JavDB')
  expect(enabledNames).toContain('JavBus')
  expect(enabledNames).toContain('Cinemeta')
  expect(enabledNames).toContain('Douban')
  expect(migrated.categoryEnabled.jav_code).toEqual(['JavDB', 'JavBus', 'AVBase'])
  expect(migrated.categoryEnabled.movie).toContain('Douban')
  expect(migrated.categoryEnabled.movie).not.toContain('JavDB')
})

it('v3 旧记录仅补开从未记录过的新免 Key 源并升级原默认顺位，关闭后不再自动开启', () => {
  const store = useGallerySettings()
  store.apply(store.available, store.permission.revision)
  const saved = JSON.parse(localStorage.getItem(key)!)
  saved.orderVersion = 3
  delete saved.categoryEnabled
  saved.preferences.sites = saved.preferences.sites.filter((site: { name: string }) => site.name !== 'Cinemeta')
  saved.knownSources = saved.knownSources.filter((name: string) => name !== 'Cinemeta')
  saved.categoryOrders = {
    movie: ['Douban', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'],
    tv_episode: ['Douban', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'],
    anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'],
    jav_code: ['JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
  }
  resetStore()
  localStorage.setItem(key, JSON.stringify(saved))

  const migrated = restart()
  expect(migrated.permission.preferences.sites.map(site => site.name)).toContain('Cinemeta')
  expect(migrated.categoryOrders.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
  expect(migrated.categoryOrders.tv_episode).toEqual(['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'])
  expect(migrated.categoryEnabled.movie).toContain('Cinemeta')
  expect(migrated.categoryEnabled.tv_episode).toContain('Cinemeta')
  expect(migrated.isDefaultOrder).toBe(true)

  expect(migrated.toggleCategorySource('movie', 'Cinemeta', false).saved).toBe(true)
  expect(migrated.categoryEnabled.movie).not.toContain('Cinemeta')
  expect(migrated.categoryEnabled.tv_episode).toContain('Cinemeta')
  const reloaded = restart()
  expect(reloaded.categoryEnabled.movie).not.toContain('Cinemeta')
  expect(reloaded.categoryEnabled.tv_episode).toContain('Cinemeta')
})

it('v3 已授权来源同步最新受信任图床域名，同时保留显式关闭项', () => {
  const store = useGallerySettings()
  store.apply(store.available, store.permission.revision)
  const saved = JSON.parse(localStorage.getItem(key)!)
  saved.orderVersion = 3
  delete saved.categoryEnabled
  const cinemeta = saved.preferences.sites.find((site: { name: string }) => site.name === 'Cinemeta')
  cinemeta.images = ['https://images.metahub.space']
  saved.preferences.sites = saved.preferences.sites.filter((site: { name: string }) => site.name !== 'TVmaze')
  resetStore()
  localStorage.setItem(key, JSON.stringify(saved))

  const migrated = restart()
  expect(migrated.permission.preferences.sites.find(site => site.name === 'Cinemeta')?.images).toEqual(['https://live.metahub.space'])
  expect(migrated.permission.preferences.sites.map(site => site.name)).not.toContain('TVmaze')
  expect(migrated.categoryEnabled.tv_episode).not.toContain('TVmaze')
})

it('坏数据或未知策略不启用在线站点', () => {
  for (const raw of ['{', 'null', '{"policy":{}}']) {
    localStorage.setItem(key, raw)
    expect(restart().permission.preferences.sites).toEqual([])
  }
})

it('新账号不默认授权自定义地址，改变域名后原许可与分类启用失效，切回也不复用', () => {
  userSettings.saveJavOrigin('JavBus', 'https://changed.example.test')
  const store = useGallerySettings()
  expect(store.permission.preferences.sites.map(site => site.name)).not.toContain('JavBus')
  expect(store.categoryEnabled.jav_code).not.toContain('JavBus')
  expect(store.permission.preferences.sites.map(site => site.name)).toContain('JavDB')
  const javBus = store.available.find(site => site.name === 'JavBus')!
  store.apply([javBus], 0)
  expect(store.categoryEnabled.jav_code).toEqual(['JavBus'])
  const old = store.permission
  userSettings.saveJavOrigin('JavBus', 'https://second.example.test')
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.categoryEnabled.jav_code).not.toContain('JavBus')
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
  expect(store.categoryEnabled).toEqual({ movie: [], tv_episode: [], anime: [], jav_code: [] })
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
  expect(store.categoryEnabled.jav_code).toEqual(['JavBus'])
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

it('账号独立且已配置 Key 在新账号默认启用，替换 Key 保持启用，移除 Key 再次禁用', () => {
  const store = useGallerySettings()
  const javDB = store.available.find(site => site.name === 'JavDB')!
  store.apply([javDB], 0)
  const initial = restart()
  expect(initial.categoryEnabled.jav_code).toEqual(['JavDB'])
  expect(initial.categoryEnabled.movie).toEqual([])

  saveTmdb(undefined, 'mock-only-1')
  expect(initial.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
  expect(initial.categoryEnabled.movie).toContain('TMDB')
  const oldSignal = initial.permission.signal

  user.state.data.uid = '102'
  expect(oldSignal.aborted).toBe(true)
  expect(initial.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
  expect(initial.categoryEnabled.movie).toContain('TMDB')
  expect(initial.categoryEnabled.jav_code).not.toContain('TMDB')

  user.state.data.uid = '101'
  const beforeRotation = initial.permission
  saveTmdb(tmdbConfigId(), 'mock-only-2')
  expect(beforeRotation.signal.aborted).toBe(true)
  expect(initial.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
  expect(initial.categoryEnabled.movie).toContain('TMDB')
  expect(JSON.parse(localStorage.getItem(key)!).preferences.sites.some((site: { name: string }) => site.name === 'TMDB')).toBe(true)
  expect(localStorage.getItem(key)).not.toContain('mock-only-2')
  expect(saveTmdb(undefined, 'stale')).toBe('changed')

  saveTmdb(tmdbConfigId(), '')
  expect(initial.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
  expect(initial.categoryEnabled.movie).not.toContain('TMDB')
})
