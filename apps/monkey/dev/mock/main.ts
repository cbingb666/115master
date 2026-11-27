import { icons } from '@iconify-json/ion'
import { addCollection } from '@iconify/vue'
import localforage from 'localforage'
import { randomUUID } from '../../src/utils/randomUUID'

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

  localStorage.setItem('115master_sponsor_shown', 'true')
  if (new URLSearchParams(location.search).has('reset')) {
    localStorage.removeItem('115Master_user_settings')
    const url = new URL(location.href)
    url.searchParams.delete('reset')
    history.replaceState(null, '', url)
  }
  const rawSettings = localStorage.getItem('115Master_user_settings')
  if (!rawSettings) {
    localStorage.setItem('115Master_user_settings', JSON.stringify({ showPlayerMovieInfo: true, player: { preferredCore: 'Native', autoLoadThumbnails: false, autoPlayNext: false } }))
  }
  else {
    try {
      const parsed: unknown = JSON.parse(rawSettings)
      if (parsed && typeof parsed === 'object' && !('showPlayerMovieInfo' in parsed))
        localStorage.setItem('115Master_user_settings', JSON.stringify({ ...parsed, showPlayerMovieInfo: true }))
    }
    catch {}
  }

  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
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
