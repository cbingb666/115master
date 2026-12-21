import type { GallerySite, SiteName } from './order'
import {
  DEFAULT_JAV_ORIGINS,
  MOVIE_SOURCE_REGISTRY,
  resolveSourceImageOrigins,
  THE_PORN_DB_API_ORIGIN,
  TMDB_API_ORIGIN,
} from '@115master/movie-source'
import { isEqual } from 'lodash'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { historyAccount, historySessionSignal } from '@/pages/video/data/historyAccount'
import { normalizeJavOrigin } from '@/preferences/jav'
import { readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { tmdbConfigId, watchTmdb } from '@/preferences/tmdb'
import { useUserAqStore } from '@/store/userAq'
import { randomUUID } from '@/utils/randomUUID'
import { userSettings } from '@/utils/userSettings'
import { defaultOrder, key, normalizeOrder, policy, readSelection } from './order'

export type { GallerySite } from './order'

export interface GalleryPreferences {
  nfo: boolean
  online: boolean
  sites: GallerySite[]
}

export interface GalleryPermission {
  uid?: string
  revision: number
  signal: AbortSignal
  revoked: boolean
  preferences: GalleryPreferences
  invalidate?: (origin: string) => void
}

const configPrefix = '115Master_gallery_config_'

function configuredSites(): GallerySite[] {
  const origins = userSettings.value.javOrigins
  const sites: GallerySite[] = []
  for (const entry of MOVIE_SOURCE_REGISTRY) {
    if (entry.id === 'JavBus' || entry.id === 'JavDB') {
      const origin = origins[entry.id]
      sites.push({ name: entry.id, origin, images: resolveSourceImageOrigins(entry.id, origin) })
    }
    else if (entry.id === 'StashDB') {
      const stash = userSettings.value.stashDB
      if (stash.apiKey && stash.endpoint.startsWith('https://')) {
        const { origin } = new URL(stash.endpoint)
        sites.push({ name: 'StashDB', origin, images: resolveSourceImageOrigins('StashDB', origin) })
      }
    }
    else if (entry.id === 'ThePornDB') {
      if (readThePornDB()?.apiKey) {
        sites.push({
          name: 'ThePornDB',
          origin: THE_PORN_DB_API_ORIGIN,
          images: resolveSourceImageOrigins('ThePornDB', THE_PORN_DB_API_ORIGIN),
        })
      }
    }
  }
  try {
    for (const site of sites) {
      const configId = localStorage.getItem(configPrefix + site.name)
      if (configId)
        site.configId = configId
    }
  }
  catch {
    return []
  }
  const configId = tmdbConfigId()
  if (configId)
    sites.push({ name: 'TMDB', origin: TMDB_API_ORIGIN, images: resolveSourceImageOrigins('TMDB', TMDB_API_ORIGIN), configId })
  return sites
}

export function supportedSite(site: GallerySite) {
  return site.origin.startsWith('https://') && normalizeJavOrigin(site.origin) === site.origin
}

function normalize(available: GallerySite[], selected: GallerySite[], order: SiteName[], nfo: boolean) {
  const names = normalizeOrder(order)
  const sites = names.flatMap(name => available.filter(site =>
    site.name === name && supportedSite(site) && selected.some(item => isEqual(item, site))))
  return { order: names, preferences: { nfo, online: sites.length > 0, sites } }
}

type Selection = ReturnType<typeof normalize>

function save(uid: string, selection: Selection) {
  try {
    localStorage.setItem(key(uid), JSON.stringify({ policy, ...selection, orderVersion: 1 }))
    return true
  }
  catch {
    return false
  }
}

function load(uid: string | undefined, available: GallerySite[], sync = false) {
  if (uid) {
    try {
      const stored = readSelection(uid)
      if (stored === null) {
        const defaults = available.filter(site => (site.name === 'JavBus' || site.name === 'JavDB')
          && site.origin === DEFAULT_JAV_ORIGINS[site.name])
        const selection = normalize(available, sync ? [] : defaults, defaultOrder, true)
        if (sync)
          save(uid, selection)
        return selection
      }
      if (stored) {
        const { sites: selected, order } = stored
        const selection = normalize(available, selected, order, true)
        if (!isEqual(selected, selection.preferences.sites))
          save(uid, selection)
        return selection
      }
    }
    catch {}
  }
  return normalize(available, [], defaultOrder, !!uid)
}

export const useGallerySettings = defineStore('gallerySettings', () => {
  const user = useUserAqStore()
  const invalidated = shallowRef(false)
  watch(() => user.state, () => {
    invalidated.value = false
  }, { flush: 'sync' })
  watch(historySessionSignal, () => {
    invalidated.value = true
  }, { flush: 'sync' })
  const uid = computed(() => {
    const id = String(user.state?.data?.uid ?? '')
    if ((invalidated.value && !historyAccount.value) || (historyAccount.value && id !== historyAccount.value.uid))
      return
    return /^[1-9]\d*$/.test(id) ? id : undefined
  })
  const available = shallowRef(configuredSites())
  const initial = load(uid.value, available.value)
  const order = shallowRef(initial.order)
  let controller = new AbortController()
  const permission = shallowRef<GalleryPermission>({
    uid: uid.value,
    revision: 0,
    signal: controller.signal,
    revoked: false,
    preferences: initial.preferences,
    invalidate: invalidateFor(controller.signal),
  })

  function invalidateFor(signal: AbortSignal) {
    return (origin: string) => {
      if (signal !== permission.value.signal || signal.aborted)
        return
      const previous = permission.value.preferences
      const sites = previous.sites.filter(site => site.origin !== origin && !site.images.includes(origin))
      const next = normalize(available.value, sites, order.value, previous.nfo && sites.length !== previous.sites.length)
      if (uid.value)
        save(uid.value, next)
      replace(next)
    }
  }

  function replace(selection: Selection) {
    const { preferences } = selection
    order.value = selection.order
    if (uid.value === permission.value.uid && isEqual(preferences, permission.value.preferences))
      return
    const previous = permission.value.preferences
    const revoked = uid.value === permission.value.uid && (
      (previous.nfo && !preferences.nfo)
      || previous.sites.some(site => !preferences.sites.some(next => isEqual(site, next)))
    )
    const old = controller
    controller = new AbortController()
    permission.value = { uid: uid.value, revision: permission.value.revision + 1, signal: controller.signal, revoked, preferences, invalidate: invalidateFor(controller.signal) }
    old.abort()
  }

  function apply(sites: GallerySite[], revision: number, names = order.value) {
    if (!uid.value || revision !== permission.value.revision)
      return false
    const next = normalize(available.value, sites, names, permission.value.preferences.nfo)
    if (!save(uid.value, next))
      return false
    replace(next)
    return true
  }

  watch(uid, id => replace(load(id, available.value)), { flush: 'sync' })
  function refresh(...changed: SiteName[]) {
    try {
      for (const name of changed)
        localStorage.setItem(configPrefix + name, randomUUID())
    }
    catch {}
    available.value = configuredSites()
    const previous = permission.value.preferences
    const next = normalize(available.value.filter(site => !changed.includes(site.name)), previous.sites, order.value, previous.nfo)
    if (uid.value && !isEqual(next.preferences, previous)) {
      save(uid.value, next)
      replace(next)
    }
  }
  onScopeDispose(userSettings.watch('javOrigins', (previous, next) => {
    refresh(...(['JavBus', 'JavDB'] as const).filter(name => previous[name] !== next[name]))
  }))
  onScopeDispose(userSettings.watch('stashDB', (previous, next) => {
    if (!isEqual(previous, next))
      refresh('StashDB')
  }))
  onScopeDispose(watchThePornDB(() => refresh('ThePornDB')))
  onScopeDispose(watchTmdb(() => refresh()))
  function sync(event: StorageEvent) {
    if (event.key?.startsWith(configPrefix))
      refresh()
    if (uid.value && (event.key === null || event.key === key(uid.value)))
      replace(load(uid.value, available.value, true))
  }
  window.addEventListener('storage', sync)
  onScopeDispose(() => {
    controller.abort()
    window.removeEventListener('storage', sync)
  })
  return { permission, available, order, apply }
})

export function useGalleryPermission() {
  const settings = useGallerySettings()
  return computed(() => settings.permission)
}
