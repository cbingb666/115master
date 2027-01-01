import { Share } from '@115master/drive115'
import { icons } from '@iconify-json/ion'
import { addCollection } from '@iconify/vue'
import localforage from 'localforage'
import { recordSponsorClick } from '../../src/components/Sponsor/sponsorClick'
import { randomUUID } from '../../src/utils/randomUUID'

const DEFAULT_MOCK_SETTINGS = {
  showPlayerMovieInfo: true,
  driveShortcuts: { legacy: false, actionKeyBindings: {} },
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

  if (!new URLSearchParams(location.search).has('sponsor'))
    recordSponsorClick()
  if (new URLSearchParams(location.search).has('reset')) {
    localStorage.removeItem('115Master_user_settings')
    const url = new URL(location.href)
    url.searchParams.delete('reset')
    history.replaceState(null, '', url)
  }
  ensureMockUserSettings()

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

  // 与 bootstrap115 一致，先载入文件预览样式，再由应用挂载主样式。
  await import('@/components/FileItem/inAppMediaRuntime')
  const { createMasterApp } = await import('@/app')
  await createMasterApp()
}

void main().catch((error: unknown) => {
  document.body.textContent = error instanceof Error ? error.message : String(error)
  console.error(error)
})
