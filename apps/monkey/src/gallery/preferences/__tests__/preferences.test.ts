// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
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
  window.dispatchEvent(new StorageEvent('storage'))
})

it('只保存当前账号明确应用的五项，隔离同文件 ID，切号拒绝旧草稿', () => {
  const store = useGallerySettings()
  const permission = useGalleryPermission()
  const off = { nfo: false, online: false, frames: false, hover: false, saveData: false, sites: [] }
  expect(permission.value.preferences).toEqual(off)
  const on = { nfo: true, online: true, frames: true, hover: true, saveData: true, sites: [...store.available].reverse() }
  expect(store.apply(on, permission.value.revision)).toBe(true)
  const previous = permission.value
  user.state.data.uid = '102'
  expect(previous.signal.aborted).toBe(true)
  expect(permission.value.preferences).toEqual(off)
  expect(store.apply(on, previous.revision)).toBe(false)
  user.state.data.uid = '101'
  expect(permission.value.preferences).toEqual(on)
  user.state.data.uid = ''
  expect(permission.value.preferences).toEqual(off)
  expect(store.apply(on, permission.value.revision)).toBe(false)
})

it('无站点时不授权，改变域名后原许可失效，切回也不复用', () => {
  const store = useGallerySettings()
  store.apply({ ...store.permission.preferences, online: true }, 0)
  expect(store.permission.preferences.online).toBe(false)
  const site = store.available[0]!
  store.apply({ ...store.permission.preferences, online: true, sites: [site] }, store.permission.revision)
  const old = store.permission
  userSettings.saveJavOrigin(site.name, 'https://changed.example.test')
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.permission.preferences.online).toBe(false)
  userSettings.saveJavOrigin(site.name, site.origin)
  user.state.data.uid = '102'
  user.state.data.uid = '101'
  expect(store.permission.preferences.online).toBe(false)
})

it('跨标签页清空授权会立即中止，重新应用才结束撤权暂停', () => {
  const store = useGallerySettings()
  store.apply({ ...store.permission.preferences, nfo: true, frames: true }, 0)
  const old = store.permission
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage'))
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.permission.preferences.nfo).toBe(false)
  expect(store.apply(store.permission.preferences, store.permission.revision)).toBe(true)
  expect(store.permission.revoked).toBe(false)
})

it('站点授权失效只撤销该站，旧请求不能撤销新会话', () => {
  const store = useGallerySettings()
  store.apply({ ...store.permission.preferences, nfo: true, online: true, sites: store.available }, 0)
  const old = store.permission
  old.invalidate?.(store.available[0]!.origin)
  expect(old.signal.aborted).toBe(true)
  expect(store.permission.revoked).toBe(true)
  expect(store.permission.preferences.nfo).toBe(true)
  expect(store.permission.preferences.sites).toEqual([store.available[1]])
  old.invalidate?.(store.available[1]!.origin)
  expect(store.permission.preferences.sites).toHaveLength(1)
})
