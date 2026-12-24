import { Share } from '@115master/drive115'
import { icons } from '@iconify-json/ion'
import { addCollection } from '@iconify/vue'
import localforage from 'localforage'
import { recordSponsorClick } from '../../src/components/Sponsor/sponsorClick'
import { randomUUID } from '../../src/utils/randomUUID'

const DEFAULT_MOCK_SETTINGS = {
  showPlayerMovieInfo: true,
  player: { preferredCore: 'Native', autoLoadThumbnails: false, autoPlayNext: false },
}

function ensureMockUserSettings() {
  const raw = localStorage.getItem('115Master_user_settings')
  if (!raw) {
    localStorage.setItem('115Master_user_settings', JSON.stringify(DEFAULT_MOCK_SETTINGS))
    return
  }
  try {
    const stored: unknown = JSON.parse(raw)
    if (stored && typeof stored === 'object' && !('showPlayerMovieInfo' in stored))
      localStorage.setItem('115Master_user_settings', JSON.stringify({ ...stored, showPlayerMovieInfo: true }))
  }
  catch {
    localStorage.setItem('115Master_user_settings', JSON.stringify(DEFAULT_MOCK_SETTINGS))
  }
}

const MOCK_ACCOUNT_UID = '100000001'
const MOCK_MEDIA_LIBRARY_SEED_KEY = '115Master_mock_media_library_seeded'

/**
 * 本地演示首次打开时启用影库，让全局搜索能直接展示本机影片与已索引文件。
 * 只写入一次；之后用户在影库开关中的选择会正常持久化。
 */
async function ensureMockMediaLibrary() {
  if (localStorage.getItem(MOCK_MEDIA_LIBRARY_SEED_KEY))
    return
  const { createIdbMediaLibraryStore } = await import('@115master/media-library/idb')
  const store = createIdbMediaLibraryStore({ namespace: MOCK_ACCOUNT_UID })
  try {
    const existing = await store.getSettings()
    if (!existing?.enabled) {
      await store.saveSettings({
        key: 'config',
        enabled: true,
        backgroundPaused: false,
        policyVersion: 0,
        updatedAtMs: Date.now(),
      })
    }
    localStorage.setItem(`115Master_media_library_enabled_${MOCK_ACCOUNT_UID}`, '1')
    localStorage.setItem(MOCK_MEDIA_LIBRARY_SEED_KEY, '1')
  }
  catch (error) {
    console.warn('[mock] 初始化本地影库失败', error)
  }
  finally {
    store.close()
  }
}

async function main() {
  addCollection(icons)

  const prefix = `115master-mock:${randomUUID()}:`
  const databases = new Set<string>()
  const createInstance = localforage.createInstance.bind(localforage)
  localforage.createInstance = (options) => {
    const name = `${prefix}${options.name ?? 'cache'}`
    databases.add(name)
    return createInstance({ ...options, name })
  }
  window.addEventListener('pagehide', () => {
    for (const name of databases)
      void localforage.dropInstance({ name })
  }, { once: true })

  recordSponsorClick()
  if (new URLSearchParams(location.search).has('reset')) {
    localStorage.removeItem('115Master_user_settings')
    const url = new URL(location.href)
    url.searchParams.delete('reset')
    history.replaceState(null, '', url)
  }
  ensureMockUserSettings()
  await ensureMockMediaLibrary()

  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (url.origin === Share.CONSTANT.URL_115.WEB_API && url.pathname === '/files') {
      const query = url.searchParams
      return import('./state').then(({ world }) => Response.json(world.list({
        aid: 1,
        cid: query.get('cid') ?? '0',
        offset: Number(query.get('offset')),
        limit: Number(query.get('limit')),
        o: query.get('o') as Share.Base.Sorter['o'],
        asc: query.get('asc') === '0' ? 0 : 1,
        fc_mix: query.get('fc_mix') === '1' ? 1 : 0,
      })))
    }
    if (url.origin !== location.origin && !['blob:', 'data:'].includes(url.protocol))
      return Promise.reject(new Error(`本地演示禁止外部请求 ${url.origin}${url.pathname}`))
    return nativeFetch(input, init)
  }

  const { prepareResources } = await import('./resources')
  prepareResources()

  const { createMasterApp } = await import('@/app')
  await createMasterApp()
}

void main().catch((error: unknown) => {
  document.body.textContent = error instanceof Error ? error.message : String(error)
  console.error(error)
})
