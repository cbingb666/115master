// @vitest-environment jsdom

import type { KeySourceName } from '@/gallery/preferences'
import { ModalHost, PopupHost } from '@115master/ui'
import { fireEvent, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { GM_setValue } from 'vite-plugin-monkey/dist/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { createLocalizedModalService } from '@/app/modal'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { useGallerySettings } from '@/gallery/preferences'
import { key } from '@/gallery/preferences/order'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
import { readThePornDB } from '@/preferences/thePornDB'
import { getEffectiveTmdbConfig, saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { userSettings } from '@/utils/userSettings'
import SourceKeyPreferences from '../SourceKeyPreferences'

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))

const apps: ReturnType<typeof createApp>[] = []
let pinia: ReturnType<typeof createPinia>

function mount(source: KeySourceName) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, { default: () => h(SourceKeyPreferences, { source }) }),
    }),
  })
  app.use(pinia)
  app.mount(root)
  apps.push(app)
  return root
}

function stashKey(apiKey: string) {
  return userSettings.saveStashDB(userSettings.readStashDB()!, { ...DEFAULT_STASHDB_CONFIG, apiKey })
}

function deferredConnection() {
  let complete!: (value: 'connected') => void
  vi.mocked(hostMovieService.testConnection).mockImplementationOnce(() => new Promise(resolve => complete = resolve))
  return () => complete('connected')
}

function button(root: HTMLElement, name: string) {
  return getByRole<HTMLButtonElement>(root, 'button', { name })
}

async function enter(root: HTMLElement, value: string, label = 'API Key') {
  fireEvent.input(getByLabelText(root, label), { target: { value } })
  await nextTick()
}

beforeEach(() => {
  vi.stubEnv('TMDB_API_KEY', '')
  vi.stubEnv('STASHDB_API_KEY', '')
  vi.stubEnv('THEPORNDB_API_KEY', '')
  localStorage.clear()
  user.state.data.uid = '101'
  stashKey('')
  saveTmdb(tmdbConfigId(), '')
  GM_setValue(GM_VALUE_KEY.THEPORNDB_API_KEY, '')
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
  apps.splice(0).forEach(app => app.unmount())
  disposePinia(pinia)
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each([
  {
    source: 'TMDB',
    label: 'API Read Access Token',
    write: (key: string) => saveTmdb(tmdbConfigId(), key),
    read: () => getEffectiveTmdbConfig().token,
    category: 'movie',
  },
  {
    source: 'StashDB',
    label: 'API Key',
    write: stashKey,
    read: () => userSettings.readStashDB()?.apiKey,
    category: 'jav_code',
  },
  {
    source: 'ThePornDB',
    label: 'API Key',
    write: (key: string) => GM_setValue(GM_VALUE_KEY.THEPORNDB_API_KEY, key),
    read: () => readThePornDB()?.apiKey,
    category: 'jav_code',
  },
] as const)('$source preserves a legacy key after validation fails and replaces it only after success', async ({ source, label, write, read, category }) => {
  write('fixture-old-key')
  const settings = useGallerySettings(pinia)
  settings.toggleCategorySource(category, source, false)
  const root = mount(source)
  expect(hostMovieService.testConnection).not.toHaveBeenCalled()
  expect(root.innerHTML).not.toContain('fixture-old-key')
  button(root, '更换密钥').click()
  await enter(root, 'fixture-replacement', label)

  vi.mocked(hostMovieService.testConnection).mockResolvedValueOnce('unauthorized')
  button(root, '验证并更换').click()
  await vi.waitFor(() => expect(getByRole(root, 'alert').textContent).toContain('原有配置仍在使用'))
  expect(read()).toBe('fixture-old-key')
  expect(settings.categoryEnabled[category]).not.toContain(source)

  const resolve = deferredConnection()
  button(root, '验证并更换').click()
  expect(read()).toBe('fixture-old-key')
  resolve()
  await vi.waitFor(() => expect(read()).toBe('fixture-replacement'))
  expect(settings.categoryEnabled[category]).not.toContain(source)
  expect(queryByRole(root, 'alert')).toBeNull()
})

it('keeps a newer key written during validation', async () => {
  const root = mount('TMDB')
  await enter(root, 'fixture-stale-key', 'API Read Access Token')
  const resolve = deferredConnection()
  button(root, '验证并配置').click()
  saveTmdb(tmdbConfigId(), 'fixture-newer-key')
  resolve()
  await vi.waitFor(() => expect(getByRole(root, 'alert').textContent).toContain('配置已在别处更新'))
  expect(getEffectiveTmdbConfig().token).toBe('fixture-newer-key')
})

it('aborts pending validation on account change and on leaving the editor', async () => {
  for (const leave of [() => user.state.data.uid = '102', () => apps.pop()?.unmount()]) {
    const root = mount('TMDB')
    await enter(root, 'fixture-unfinished-key', 'API Read Access Token')
    const resolve = deferredConnection()
    button(root, '验证并配置').click()
    const calls = vi.mocked(hostMovieService.testConnection).mock.calls
    const signal = calls[calls.length - 1]![2]
    leave()
    expect(signal.aborted).toBe(true)
    resolve()
    await nextTick()
    expect(getEffectiveTmdbConfig().token).toBe('')
    apps.splice(0).forEach(app => app.unmount())
    root.remove()
  }
})

it('appends a first key in applicable categories and keeps independent order after changing it', () => {
  const settings = useGallerySettings(pinia)
  settings.setCategoryOrder('movie', ['IMDb', 'Douban', 'Cinemeta', 'Bangumi', 'JustWatch'])
  saveTmdb(undefined, 'fixture-first-key')
  expect(settings.categoryEnabled.movie).toEqual(['IMDb', 'Douban', 'Cinemeta', 'Bangumi', 'JustWatch', 'TMDB'])
  settings.setCategoryOrder('movie', ['TMDB', ...settings.categoryEnabled.movie.filter(id => id !== 'TMDB')])
  settings.toggleCategorySource('tv_episode', 'TMDB', false)

  saveTmdb(tmdbConfigId(), 'fixture-second-key')
  expect(settings.categoryEnabled.movie[0]).toBe('TMDB')
  expect(settings.categoryEnabled.tv_episode).not.toContain('TMDB')
  expect(settings.categoryEnabled.anime).toContain('TMDB')
  expect(settings.categoryEnabled.jav_code).not.toContain('TMDB')

  saveTmdb(tmdbConfigId(), '')
  expect(settings.categoryEnabled.movie[0]).toBe('IMDb')
  expect(settings.categorySources.tv_episode.available).not.toContain('TMDB')
  expect(settings.onlineSourceCount).toBe(10)
  saveTmdb(undefined, 'fixture-third-key')
  expect(settings.categoryEnabled.movie.slice(-1)).toEqual(['TMDB'])
  expect(settings.categoryEnabled.tv_episode).toContain('TMDB')
})

it('keeps category changes already committed by another tab while verification is pending', () => {
  const settings = useGallerySettings(pinia)
  saveTmdb(undefined, 'fixture-first-key')

  const selectionKey = key('101')
  const selection = JSON.parse(localStorage.getItem(selectionKey)!)
  selection.categoryOrders.movie = ['TMDB', 'IMDb', 'Douban', 'Cinemeta', 'Bangumi', 'JustWatch']
  selection.categoryEnabled.tv_episode = selection.categoryEnabled.tv_episode.filter((id: string) => id !== 'TMDB')
  localStorage.setItem(selectionKey, JSON.stringify(selection))

  saveTmdb(tmdbConfigId(), 'fixture-replacement')
  expect(settings.categoryEnabled.movie.slice(0, 2)).toEqual(['TMDB', 'IMDb'])
  expect(settings.categoryEnabled.tv_episode).not.toContain('TMDB')
})
