// @vitest-environment jsdom

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { getEffectiveHostMovieConfigSnapshot, monkeyMovieConfigPort } from '@/adapters/movieSource'
import { useGallerySettings } from '@/gallery/preferences'
import {
  DEV_TMDB_CONFIG_ID,
  getEffectiveTmdbConfig,
  getEffectiveTmdbConfigId,
  getEffectiveTmdbToken,
  saveTmdb,
  tmdbConfigId,
} from '@/preferences/tmdb'

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))

let pinia: ReturnType<typeof createPinia>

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
  disposePinia(pinia)
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('tmdb dev fallback', () => {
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
})
