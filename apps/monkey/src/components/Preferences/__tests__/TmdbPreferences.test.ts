// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { findByText, fireEvent, getByLabelText, getByRole, getByText } from '@testing-library/dom'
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

  it('wires DEV TMDB_API_KEY into monkeyMovieConfigPort, effective snapshot, and gallery available sites without manual save', () => {
    vi.stubEnv('TMDB_API_KEY', 'fake-dev-tmdb-token')

    const snapshot = monkeyMovieConfigPort.getSnapshot()
    expect(snapshot.tmdb?.configId).toBe(DEV_TMDB_CONFIG_ID)
    expect(snapshot.tmdb?.getToken(DEV_TMDB_CONFIG_ID)).toBe('fake-dev-tmdb-token')

    const effective = getEffectiveHostMovieConfigSnapshot()
    expect(effective.tmdb?.configId).toBe(DEV_TMDB_CONFIG_ID)
    expect(effective.tmdb?.getToken(DEV_TMDB_CONFIG_ID)).toBe('fake-dev-tmdb-token')

    const explicitlyDisabled = getEffectiveHostMovieConfigSnapshot({ tmdbConfigId: undefined })
    expect(explicitlyDisabled.tmdb?.configId).toBeUndefined()

    const settings = useGallerySettings()
    const tmdbSite = settings.available.find(site => site.name === 'TMDB')
    expect(tmdbSite?.configId).toBe(DEV_TMDB_CONFIG_ID)
  })

  it('prefills DEV token in TmdbPreferences, tests connection without saving, and falls back after clearing GM token', async () => {
    vi.stubEnv('TMDB_API_KEY', 'fake-dev-tmdb-token')
    const testConnectionSpy = vi.spyOn(hostMovieService, 'testConnection').mockResolvedValue('connected')

    const root = mount()
    const input = getByLabelText<HTMLInputElement>(root, 'API Read Access Token')
    expect(input.type).toBe('password')
    expect(input.value).toBe('fake-dev-tmdb-token')
    expect(getByText(root, '已配置（开发环境）')).toBeTruthy()
    expect(getByRole<HTMLButtonElement>(root, 'button', { name: '清除 API Read Access Token' }).disabled).toBe(true)

    getByRole(root, 'button', { name: '测试连接' }).click()
    await findByText(root, '已连接')
    expect(testConnectionSpy).toHaveBeenCalledWith('TMDB', { token: 'fake-dev-tmdb-token' }, expect.any(AbortSignal))
    expect(tmdbConfigId()).toBeUndefined()

    fireEvent.input(input, { target: { value: 'saved-user-token' } })
    await nextTick()
    getByRole(root, 'button', { name: '保存' }).click()
    await nextTick()

    expect(tmdbConfigId()).toBeTruthy()
    expect(getByText(root, '已配置')).toBeTruthy()
    expect(input.value).toBe('')
    expect(getByRole<HTMLButtonElement>(root, 'button', { name: '清除 API Read Access Token' }).disabled).toBe(false)

    getByRole(root, 'button', { name: '清除 API Read Access Token' }).click()
    await nextTick()
    expect(tmdbConfigId()).toBeUndefined()
    expect(input.value).toBe('fake-dev-tmdb-token')
    expect(getByText(root, '已配置（开发环境）')).toBeTruthy()
  })
})
