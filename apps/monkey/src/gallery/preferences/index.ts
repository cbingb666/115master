import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import type { GallerySite, SiteName, SourceListId } from './order'
import {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  DEFAULT_MOVIE_SOURCE_ORDER,
} from '@115master/movie-source'
import {
  isSupportedHttpsOrigin,
  normalizeAuthorizedSources,
  resolveConfiguredSources,
} from '@115master/movie-source/service'
import { isEqual } from 'lodash'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { monkeyMovieConfigPort } from '@/adapters/movieSource'
import { historyAccount, historySessionSignal } from '@/pages/video/data/historyAccount'
import { watchThePornDB } from '@/preferences/thePornDB'
import { watchTmdb } from '@/preferences/tmdb'
import { useUserAqStore } from '@/store/userAq'
import { randomUUID } from '@/utils/randomUUID'
import { userSettings } from '@/utils/userSettings'
import {
  defaultDisplayOrder,
  defaultOrder,
  extractOnlineOrder,
  key,
  normalizeDisplayOrder,
  policy,
  readSelection,
} from './order'

export type { GallerySite, SourceListId } from './order'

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

export interface GalleryApplyOptions {
  nfo?: boolean
  displayOrder?: SourceListId[]
}

const configPrefix = '115Master_gallery_config_'
const NON_TMDB_SITES: readonly SiteName[] = ['JavBus', 'JavDB', 'StashDB', 'ThePornDB']
const KEY_FREE_DEFAULTS = new Set<SiteName>(DEFAULT_KEY_FREE_MOVIE_SOURCES)
const LEGACY_V1_SOURCES = new Set<SiteName>(['JavBus', 'JavDB', 'StashDB', 'ThePornDB', 'TMDB'])
const NEW_KEY_FREE_SOURCES: readonly SiteName[] = DEFAULT_KEY_FREE_MOVIE_SOURCES.filter(id => !LEGACY_V1_SOURCES.has(id))

export function toGallerySite(source: ConfiguredMovieSource): GallerySite {
  return source.configId
    ? { name: source.id, origin: source.origin, images: [...source.allowedImageOrigins], configId: source.configId }
    : { name: source.id, origin: source.origin, images: [...source.allowedImageOrigins] }
}

export function toConfiguredSource(site: GallerySite): ConfiguredMovieSource {
  return site.configId
    ? { id: site.name, origin: site.origin, allowedImageOrigins: site.images, configId: site.configId }
    : { id: site.name, origin: site.origin, allowedImageOrigins: site.images }
}

function configuredSites(): GallerySite[] {
  const sourceConfigIds: Partial<Record<SiteName, string>> = {}
  try {
    for (const name of NON_TMDB_SITES) {
      const configId = localStorage.getItem(configPrefix + name)
      if (configId)
        sourceConfigIds[name] = configId
    }
  }
  catch {
    return []
  }
  return resolveConfiguredSources({
    ...monkeyMovieConfigPort.getSnapshot(),
    sourceConfigIds,
  }).map(toGallerySite)
}

export function supportedSite(site: GallerySite) {
  return isSupportedHttpsOrigin(site.origin)
}

function defaultEnabledSites(available: readonly GallerySite[]): GallerySite[] {
  return available.filter((site) => {
    if (!KEY_FREE_DEFAULTS.has(site.name))
      return false
    // 自定义 JavBus / JavDB 镜像域名仍需显式授权，默认仅自动启用官方默认地址与内置免 Key 源
    if (site.name === 'JavBus' || site.name === 'JavDB')
      return site.origin === DEFAULT_JAV_ORIGINS[site.name]
    return true
  })
}

function normalize(
  available: GallerySite[],
  selected: GallerySite[],
  order: SiteName[],
  nfo: boolean,
  displayOrder?: SourceListId[],
) {
  const normalized = normalizeAuthorizedSources(
    available.map(toConfiguredSource),
    selected.map(toConfiguredSource),
    order,
    nfo,
  )
  const nextDisplayOrder = displayOrder
    ? normalizeDisplayOrder(displayOrder, normalized.order)
    : normalizeDisplayOrder(['NFO', ...normalized.order], normalized.order)
  return {
    order: normalized.order,
    displayOrder: nextDisplayOrder,
    preferences: {
      nfo: normalized.preferences.nfo,
      online: normalized.preferences.online,
      sites: normalized.preferences.sources.map(toGallerySite),
    },
  }
}

type Selection = ReturnType<typeof normalize>

function save(uid: string, selection: Selection) {
  try {
    localStorage.setItem(key(uid), JSON.stringify({
      policy,
      ...selection,
      orderVersion: 2,
      knownSources: [...DEFAULT_MOVIE_SOURCE_ORDER],
    }))
    return true
  }
  catch {
    return false
  }
}

function load(uid: string | undefined, available: GallerySite[], sync = false): Selection {
  if (uid) {
    try {
      const stored = readSelection(uid)
      if (stored === null) {
        const defaults = defaultEnabledSites(available)
        const selection = normalize(available, sync ? [] : defaults, defaultOrder, true, defaultDisplayOrder)
        if (sync)
          save(uid, selection)
        return selection
      }
      if (stored) {
        let selected = stored.sites
        let migrated = false
        // 老用户平滑迁移：保留已有显式关闭、排序、自定义主站与已配 Key 源；
        // 仅当老版未记录新免 Key 源且在线功能未全部关闭时，按推荐顺序补入新增免 Key 源。
        if (!stored.knownSources && stored.orderVersion === 1 && stored.sites.length > 0) {
          const added = available.filter(site =>
            NEW_KEY_FREE_SOURCES.includes(site.name)
            && !selected.some(existing => existing.name === site.name),
          )
          if (added.length) {
            selected = [...selected, ...added]
            migrated = true
          }
        }
        const selection = normalize(available, selected, stored.order, stored.nfo, stored.displayOrder)
        if (migrated || !isEqual(stored.sites, selection.preferences.sites))
          save(uid, selection)
        return selection
      }
    }
    catch {}
  }
  return normalize(available, [], defaultOrder, !!uid, defaultDisplayOrder)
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
  const displayOrder = shallowRef(initial.displayOrder)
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
      const next = normalize(
        available.value,
        sites,
        order.value,
        previous.nfo && sites.length !== previous.sites.length,
        displayOrder.value,
      )
      if (uid.value)
        save(uid.value, next)
      replace(next)
    }
  }

  function replace(selection: Selection) {
    const { preferences } = selection
    order.value = selection.order
    displayOrder.value = selection.displayOrder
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

  function apply(
    sites: GallerySite[],
    revision: number,
    names: SiteName[] = order.value,
    options: GalleryApplyOptions = {},
  ) {
    if (!uid.value || revision !== permission.value.revision)
      return false
    const nextNfo = options.nfo ?? permission.value.preferences.nfo
    const nextDisplayOrder = options.displayOrder
      ? normalizeDisplayOrder(options.displayOrder, names)
      : undefined
    const nextOnlineOrder = nextDisplayOrder ? extractOnlineOrder(nextDisplayOrder) : names
    const next = normalize(available.value, sites, nextOnlineOrder, nextNfo, nextDisplayOrder)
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
    const next = normalize(
      available.value.filter(site => !changed.includes(site.name)),
      previous.sites,
      order.value,
      previous.nfo,
      displayOrder.value,
    )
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
  return { permission, available, order, displayOrder, apply }
})

export function useGalleryPermission() {
  const settings = useGallerySettings()
  return computed(() => settings.permission)
}
