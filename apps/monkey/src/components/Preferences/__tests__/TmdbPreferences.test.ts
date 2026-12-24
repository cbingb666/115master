// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { findByRole, fireEvent, getByLabelText, getByRole, getByText, queryByRole } from '@testing-library/dom'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { getEffectiveHostMovieConfigSnapshot, hostMovieService, monkeyMovieConfigPort } from '@/adapters/movieSource'
import { useGallerySettings } from '@/gallery/preferences'
import {
  DEV_TMDB_CONFIG_ID,
  getEffectiveTmdbConfig,
  getEffectiveTmdbConfigId,
  getEffectiveTmdbToken,
  saveTmdb,
  tmdbConfigId,
} from '@/preferences/tmdb'
import TmdbPreferences from '../TmdbPreferences'

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))

const apps: ReturnType<typeof createApp>[] = []
let pinia: ReturnType<typeof createPinia>

function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(TmdbPreferences) }) })
  app.use(pinia)
  app.mount(root)
  apps.push(app)
  return root
}

function unmount() {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
}

beforeEach(() => {
  user.state.data.uid = '101'
  localStorage.clear()
  saveTmdb(tmdbConfigId(), '')
  pinia = createPinia()
  setActivePinia(pinia)
  vi.spyOn(hostMovieService, 'testConnection').mockResolvedValue('connected')
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})

afterEach(() => {
  unmount()
  disposePinia(pinia)
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('tmdb dev fallback & TmdbPreferences', () => {
  it('prefers saved GM token over DEV TMDB_API_KEY and disables fallback outside DEV', () => {
    vi.stubEnv('TMDB_API_KEY', '  fake-dev-tmdb-token  ')

    expect(tmdbConfigId()).toBeUndefined()
    expect(getEffectiveTmdbConfig()).toEqual({
      configId: DEV_TMDB_CONFIG_ID,
      token: 'fake-dev-tmdb-token',
      source: 'dev',
    })
    expect(getEffectiveTmdbConfigId()).toBe(DEV_TMDB_CONFIG_ID)
    expect(getEffectiveTmdbToken(DEV_TMDB_CONFIG_ID)).toBe('fake-dev-tmdb-token')
    expect(getEffectiveTmdbToken('other-id')).toBeUndefined()

    expect(saveTmdb(undefined, 'saved-gm-tmdb-token')).toBe('saved')
    const savedId = tmdbConfigId()
    expect(savedId).toBeTruthy()
    expect(savedId).not.toBe(DEV_TMDB_CONFIG_ID)
    expect(getEffectiveTmdbConfig()).toEqual({
      configId: savedId,
      token: 'saved-gm-tmdb-token',
      source: 'saved',
    })
    expect(getEffectiveTmdbToken(savedId!)).toBe('saved-gm-tmdb-token')
    expect(getEffectiveTmdbToken(DEV_TMDB_CONFIG_ID)).toBeUndefined()

    expect(saveTmdb(savedId, '')).toBe('saved')
    vi.stubEnv('DEV', false)
    expect(getEffectiveTmdbConfig()).toEqual({
      configId: undefined,
      token: '',
      source: 'none',
    })
    expect(getEffectiveTmdbToken(DEV_TMDB_CONFIG_ID)).toBeUndefined()
  })

  it('wires DEV TMDB_API_KEY into config, gallery available sites and default category enablement', () => {
    vi.stubEnv('TMDB_API_KEY', 'fake-dev-tmdb-token')

    const snapshot = monkeyMovieConfigPort.getSnapshot()
    expect(snapshot.tmdb?.configId).toBe(DEV_TMDB_CONFIG_ID)
    expect(snapshot.tmdb?.getToken(DEV_TMDB_CONFIG_ID)).toBe('fake-dev-tmdb-token')

    const effective = getEffectiveHostMovieConfigSnapshot()
    expect(effective.tmdb?.configId).toBe(DEV_TMDB_CONFIG_ID)
    expect(effective.tmdb?.getToken(DEV_TMDB_CONFIG_ID)).toBe('fake-dev-tmdb-token')
    expect(getEffectiveHostMovieConfigSnapshot({ tmdbConfigId: undefined }).tmdb?.configId).toBeUndefined()

    const settings = useGallerySettings()
    const tmdbSite = settings.available.find(site => site.name === 'TMDB')
    expect(tmdbSite?.configId).toBe(DEV_TMDB_CONFIG_ID)
    expect(settings.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
    expect(settings.categoryEnabled.movie).toContain('TMDB')
    expect(settings.categoryEnabled.tv_episode).toContain('TMDB')
    expect(settings.categoryEnabled.anime).toContain('TMDB')
    expect(settings.categoryEnabled.jav_code).not.toContain('TMDB')
  })

  it('默认折叠，填写 Key 保存并连接后自动加入并启用，管理面板支持移除 Key', async () => {
    const testConnection = vi.mocked(hostMovieService.testConnection)
    testConnection.mockClear()
    const settings = useGallerySettings()
    const root = mount()

    expect(getByText(root, '未配置')).toBeTruthy()
    expect(queryByRole(root, 'button', { name: '保存并连接' })).toBeNull()
    expect(getByRole<HTMLButtonElement>(root, 'button', { name: '填写 Key' }).getAttribute('aria-expanded')).toBe('false')

    getByRole(root, 'button', { name: '填写 Key' }).click()
    await nextTick()
    const input = getByLabelText<HTMLInputElement>(root, 'API Read Access Token')
    expect(input.type).toBe('password')
    expect(queryByRole(root, 'button', { name: '移除 Key' })).toBeNull()

    fireEvent.input(input, { target: { value: 'saved-user-token' } })
    await nextTick()
    getByRole(root, 'button', { name: '保存并连接' }).click()
    await vi.waitFor(() => expect(testConnection).toHaveBeenCalledWith('TMDB', { token: 'saved-user-token' }, expect.any(AbortSignal)))
    await vi.waitFor(() => expect(getByRole(root, 'button', { name: '管理' })).toBeTruthy())
    expect(settings.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
    expect(settings.categoryEnabled.movie).toContain('TMDB')
    expect(settings.categoryEnabled.jav_code).not.toContain('TMDB')
    expect(getByText(root, '已连接')).toBeTruthy()
    expect(queryByRole(root, 'button', { name: '保存并连接' })).toBeNull()

    getByRole(root, 'button', { name: '管理' }).click()
    await nextTick()
    expect(getByLabelText<HTMLInputElement>(root, 'API Read Access Token').placeholder).toContain('已保存')
    getByRole(root, 'button', { name: '移除 Key' }).click()
    await vi.waitFor(() => expect(getByRole(root, 'button', { name: '填写 Key' })).toBeTruthy())
    expect(tmdbConfigId()).toBeUndefined()
    expect(settings.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
    expect(settings.categoryEnabled.movie).not.toContain('TMDB')
  })

  it('连接失败时保留表单并显示错误，取消不会保存草稿', async () => {
    vi.mocked(hostMovieService.testConnection).mockResolvedValue('unauthorized')
    const root = mount()
    getByRole(root, 'button', { name: '填写 Key' }).click()
    await nextTick()
    const input = getByLabelText<HTMLInputElement>(root, 'API Read Access Token')
    fireEvent.input(input, { target: { value: 'bad-token' } })
    await nextTick()
    getByRole(root, 'button', { name: '取消' }).click()
    await nextTick()
    expect(tmdbConfigId()).toBeUndefined()
    expect(queryByRole(root, 'button', { name: '保存并连接' })).toBeNull()

    getByRole(root, 'button', { name: '填写 Key' }).click()
    await nextTick()
    fireEvent.input(getByLabelText(root, 'API Read Access Token'), { target: { value: 'bad-token' } })
    await nextTick()
    getByRole(root, 'button', { name: '保存并连接' }).click()
    const alert = await findByRole(root, 'alert')
    expect(alert.textContent).toContain('身份验证失败')
    expect(getByText(root, '未连接')).toBeTruthy()
    expect(queryByRole(root, 'button', { name: '保存并连接' })).toBeNull()
  })

  it('开发环境 token 只预填草稿，保存前不写入；切换取消会保留未保存状态', async () => {
    vi.stubEnv('TMDB_API_KEY', 'fake-dev-tmdb-token')
    const root = mount()
    expect(getByText(root, '已连接')).toBeTruthy()
    getByRole(root, 'button', { name: '管理' }).click()
    await nextTick()
    const input = getByLabelText<HTMLInputElement>(root, 'API Read Access Token')
    expect(input.value).toBe('fake-dev-tmdb-token')
    expect(tmdbConfigId()).toBeUndefined()
    getByRole(root, 'button', { name: '取消' }).click()
    await nextTick()
    expect(tmdbConfigId()).toBeUndefined()
  })
})
