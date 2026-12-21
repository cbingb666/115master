import type { JavOrigins } from '@/preferences/jav'
import { isEqual } from 'lodash'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { historyAccount, historySessionSignal } from '@/pages/video/data/historyAccount'
import { DEFAULT_JAV_ORIGINS, normalizeJavOrigin } from '@/preferences/jav'
import { readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { useUserAqStore } from '@/store/userAq'
import { userSettings } from '@/utils/userSettings'

export interface GallerySite {
  name: keyof JavOrigins | 'StashDB' | 'ThePornDB'
  origin: string
  images: string[]
}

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

const policy = {
  version: 1,
  nfo: ['cid', 'pagination', 'sort', 'pickcode'],
  online: ['movieCode', 'detailId', 'imagePath'],
  playback: ['pickcode', 'playlist', 'segments'],
}

function key(uid: string) {
  return `115Master_gallery_${uid}`
}

function configuredSites(): GallerySite[] {
  const origins = userSettings.value.javOrigins
  const sites: GallerySite[] = (['JavBus', 'JavDB'] as const).map((name) => {
    const origin = origins[name]
    return { name, origin, images: name === 'JavDB' ? [origin, 'https://c0.jdbstatic.com'] : [origin] }
  })
  const stash = userSettings.value.stashDB
  if (stash.apiKey && stash.endpoint.startsWith('https://')) {
    const { origin } = new URL(stash.endpoint)
    const images = origin === 'https://stashdb.org' ? [origin, 'https://cdn.stashdb.org'] : [origin]
    sites.push({ name: 'StashDB', origin, images })
  }
  if (readThePornDB()?.apiKey) {
    sites.push({
      name: 'ThePornDB',
      origin: 'https://api.theporndb.net',
      images: ['https://theporndb.net', 'https://cdn.theporndb.net', 'https://thumb.theporndb.net'],
    })
  }
  return sites
}

export function supportedSite(site: GallerySite) {
  return site.origin.startsWith('https://') && normalizeJavOrigin(site.origin) === site.origin
}

function normalize(input: Partial<GalleryPreferences> | undefined, available: GallerySite[]): GalleryPreferences {
  const sites: GallerySite[] = []
  if (input?.online === true && Array.isArray(input.sites)) {
    for (const candidate of input.sites) {
      const site = available.find(item => isEqual(candidate, item))
      if (site && supportedSite(site) && !sites.includes(site))
        sites.push(site)
    }
  }
  return {
    nfo: input?.nfo === true,
    online: sites.length > 0,
    sites,
  }
}

function load(uid: string | undefined, available: GallerySite[]) {
  if (uid) {
    try {
      const stored = JSON.parse(localStorage.getItem(key(uid)) ?? 'null')
      if (isEqual(stored?.policy, policy)) {
        const preferences = normalize(stored.preferences, available)
        /** 旧版没有排序标记，只迁移两个默认站点都获准且沿用旧顺序的配置。 */
        const [db, bus] = preferences.sites
        if (!stored.orderVersion && preferences.sites.length === 2
          && db?.name === 'JavDB' && db.origin === DEFAULT_JAV_ORIGINS.JavDB
          && bus?.name === 'JavBus' && bus.origin === DEFAULT_JAV_ORIGINS.JavBus) {
          preferences.sites.reverse()
        }
        return preferences
      }
    }
    catch {}
  }
  return normalize(undefined, available)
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
  let controller = new AbortController()
  const permission = shallowRef<GalleryPermission>({
    uid: uid.value,
    revision: 0,
    signal: controller.signal,
    revoked: false,
    preferences: load(uid.value, available.value),
    invalidate: invalidateFor(controller.signal),
  })

  function invalidateFor(signal: AbortSignal) {
    return (origin: string) => {
      if (signal !== permission.value.signal || signal.aborted)
        return
      const previous = permission.value.preferences
      const sites = previous.sites.filter(site => site.origin !== origin && !site.images.includes(origin))
      const next = sites.length === previous.sites.length
        ? { ...previous, nfo: false }
        : { ...previous, online: sites.length > 0, sites }
      if (!apply(next, permission.value.revision))
        replace(next)
    }
  }

  function replace(preferences: GalleryPreferences) {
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

  function apply(draft: GalleryPreferences, revision: number) {
    if (!uid.value || revision !== permission.value.revision)
      return false
    const preferences = normalize(draft, available.value)
    try {
      localStorage.setItem(key(uid.value), JSON.stringify({ policy, preferences, orderVersion: 1 }))
    }
    catch {
      return false
    }
    replace(preferences)
    return true
  }

  watch(uid, id => replace(load(id, available.value)), { flush: 'sync' })
  function refresh(changed?: GallerySite['name']) {
    available.value = configuredSites()
    const next = normalize(permission.value.preferences, available.value.filter(site => site.name !== changed))
    if (!isEqual(next, permission.value.preferences) && !apply(next, permission.value.revision))
      replace(next)
  }
  onScopeDispose(userSettings.watch('javOrigins', () => refresh()))
  onScopeDispose(userSettings.watch('stashDB', (previous, next) => {
    if (!isEqual(previous, next))
      refresh('StashDB')
  }))
  onScopeDispose(watchThePornDB(() => refresh('ThePornDB')))
  function sync(event: StorageEvent) {
    if (uid.value && (event.key === null || event.key === key(uid.value)))
      replace(load(uid.value, available.value))
  }
  window.addEventListener('storage', sync)
  onScopeDispose(() => {
    controller.abort()
    window.removeEventListener('storage', sync)
  })
  return { permission, available, apply }
})

export function useGalleryPermission() {
  const settings = useGallerySettings()
  return computed(() => settings.permission)
}
