import type { CategorySourceOrders, ScrapableMediaCategory } from '@115master/movie-source'
import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import type { GallerySite, SiteName, SourceListId } from './order'
import {
  areCategorySourceOrdersDefault,
  createDefaultCategorySourceOrders,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  DEFAULT_MOVIE_SOURCE_ORDER,
  flattenCategorySourceOrders,
  getEffectiveCategorySources,
  migrateLegacySourceOrderToCategoryOrders,
  normalizeCategorySourceOrders,
  reorderCategoryEnabledSources,
  SCRAPABLE_MEDIA_CATEGORIES,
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
  extractOnlineOrder,
  isPreviousV3DefaultCategoryOrders,
  key,
  normalizeDisplayOrder,
  policy,
  readSelection,
  resolveStoredCategoryOrders,
} from './order'

export type { CategorySourceOrders, GallerySite, ScrapableMediaCategory, SourceListId } from './order'

export type GalleryPermissionChangeKind = 'init' | 'account' | 'revoked' | 'reordered' | 'expanded'

export interface GalleryPreferences {
  nfo: boolean
  online: boolean
  sites: GallerySite[]
  categoryOrders?: CategorySourceOrders
  sourcePolicyVersion?: number
}

export interface GalleryPermission {
  uid?: string
  revision: number
  policyVersion?: number
  changeKind?: GalleryPermissionChangeKind
  affectedCategories?: ScrapableMediaCategory[]
  signal: AbortSignal
  revoked: boolean
  preferences: GalleryPreferences
  invalidate?: (origin: string) => void
}

export interface GalleryApplyOptions {
  nfo?: boolean
  displayOrder?: SourceListId[]
  categoryOrders?: CategorySourceOrders
}

export interface GalleryOrderChangeResult {
  saved: boolean
  affectedCategories: ScrapableMediaCategory[]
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

function computeAffectedCategories(
  prevSites: readonly GallerySite[],
  prevOrders: Readonly<CategorySourceOrders>,
  prevNfo: boolean,
  nextSites: readonly GallerySite[],
  nextOrders: Readonly<CategorySourceOrders>,
  nextNfo: boolean,
): ScrapableMediaCategory[] {
  if (prevNfo !== nextNfo)
    return [...SCRAPABLE_MEDIA_CATEGORIES]
  const prevEnabled = new Set(prevSites.map(site => site.name))
  const nextEnabled = new Set(nextSites.map(site => site.name))
  return SCRAPABLE_MEDIA_CATEGORIES.filter((category) => {
    const before = getEffectiveCategorySources(category, prevOrders, prevEnabled)
    const after = getEffectiveCategorySources(category, nextOrders, nextEnabled)
    return before.length !== after.length || before.some((id, index) => id !== after[index])
  })
}

function normalize(
  available: GallerySite[],
  selected: GallerySite[],
  categoryOrders: CategorySourceOrders,
  nfo: boolean,
  displayOrder?: SourceListId[],
  sourcePolicyVersion = 0,
) {
  const normalizedCategoryOrders = normalizeCategorySourceOrders(categoryOrders)
  const flatOrder = flattenCategorySourceOrders(normalizedCategoryOrders)
  const normalized = normalizeAuthorizedSources(
    available.map(toConfiguredSource),
    selected.map(toConfiguredSource),
    flatOrder,
    nfo,
  )
  const nextDisplayOrder = displayOrder
    ? normalizeDisplayOrder(displayOrder, normalized.order)
    : normalizeDisplayOrder(['NFO', ...normalized.order], normalized.order)
  return {
    order: normalized.order,
    categoryOrders: normalizedCategoryOrders,
    displayOrder: nextDisplayOrder,
    preferences: {
      nfo: normalized.preferences.nfo,
      online: normalized.preferences.online,
      sites: normalized.preferences.sources.map(toGallerySite),
      categoryOrders: normalizedCategoryOrders,
      sourcePolicyVersion,
    },
  }
}

type Selection = ReturnType<typeof normalize>

function save(uid: string, selection: Selection) {
  try {
    localStorage.setItem(key(uid), JSON.stringify({
      policy,
      order: selection.order,
      categoryOrders: selection.categoryOrders,
      displayOrder: selection.displayOrder,
      preferences: {
        nfo: selection.preferences.nfo,
        online: selection.preferences.online,
        sites: selection.preferences.sites,
      },
      orderVersion: 3,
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
        const selection = normalize(available, sync ? [] : defaults, createDefaultCategorySourceOrders(), true, defaultDisplayOrder)
        if (sync)
          save(uid, selection)
        return selection
      }
      if (stored) {
        let selected = stored.sites
        let migrated = stored.orderVersion < 3
        let categoryOrders = resolveStoredCategoryOrders(stored)
        if (
          stored.orderVersion >= 3
          && stored.categoryOrders
          && !areCategorySourceOrdersDefault(categoryOrders)
          && isPreviousV3DefaultCategoryOrders(categoryOrders)
        ) {
          categoryOrders = createDefaultCategorySourceOrders()
          migrated = true
        }

        // 老账号平滑迁移（覆盖无版本、v0、v1、v2）：
        // 1) 同 name + origin + configId 的已授权内置源同步最新受信任图床子域（如 JavDB 扩展 c1/c2/tp.jdbstatic.com），防止静默掉授权；
        // 2) 显式关闭优先；仅对从未记录过的新免 Key 来源补开（若用户已全部关闭在线源则尊重关闭），缺凭据源绝不自动开启。
        if (stored.orderVersion < 3) {
          selected = selected.map((existing) => {
            const matched = available.find(site =>
              site.name === existing.name
              && site.origin === existing.origin
              && site.configId === existing.configId,
            )
            if (matched && !isEqual(existing.images, matched.images)) {
              migrated = true
              return matched
            }
            return existing
          })
        }
        /**
         * v3 记录保存了 knownSources：新版本新增的免 Key 源若不在 knownSources 中则补开一次；
         * 无 knownSources 的 v3 旧记录无法区分用户显式关闭，保持原样。
         */
        const knownSet = stored.knownSources
          ? new Set<SiteName>(stored.knownSources)
          : stored.orderVersion < 3 ? LEGACY_V1_SOURCES : undefined
        if (knownSet && stored.sites.length > 0) {
          const added = available.filter(site =>
            KEY_FREE_DEFAULTS.has(site.name)
            && !knownSet.has(site.name)
            && (stored.orderVersion >= 3
              || NEW_KEY_FREE_SOURCES.includes(site.name)
              || !LEGACY_V1_SOURCES.has(site.name))
            && !selected.some(existing => existing.name === site.name),
          )
          if (added.length) {
            selected = [...selected, ...added]
            migrated = true
          }
        }

        const selection = normalize(available, selected, categoryOrders, stored.nfo)
        if (migrated || !isEqual(stored.sites, selection.preferences.sites))
          save(uid, selection)
        return selection
      }
    }
    catch {}
  }
  return normalize(available, [], createDefaultCategorySourceOrders(), !!uid, defaultDisplayOrder)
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
  const categoryOrders = shallowRef<CategorySourceOrders>(initial.categoryOrders)
  const order = computed<SiteName[]>(() => flattenCategorySourceOrders(categoryOrders.value))
  const displayOrder = shallowRef<SourceListId[]>(initial.displayOrder)
  const isDefaultOrder = computed(() => areCategorySourceOrdersDefault(categoryOrders.value))
  let controller = new AbortController()
  const permission = shallowRef<GalleryPermission>({
    uid: uid.value,
    revision: 0,
    policyVersion: 0,
    changeKind: 'init',
    affectedCategories: [],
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
        categoryOrders.value,
        previous.nfo && sites.length !== previous.sites.length,
        displayOrder.value,
        (permission.value.policyVersion ?? 0) + 1,
      )
      if (uid.value)
        save(uid.value, next)
      replace(next)
    }
  }

  function replace(selection: Selection): ScrapableMediaCategory[] {
    const previousPermission = permission.value
    const previous = previousPermission.preferences
    const prevCategoryOrders = previous.categoryOrders ?? createDefaultCategorySourceOrders()
    const sameAccount = uid.value === previousPermission.uid
    const nextCategoryOrders = selection.categoryOrders
    categoryOrders.value = nextCategoryOrders
    displayOrder.value = selection.displayOrder

    const affectedCategories = sameAccount
      ? computeAffectedCategories(
          previous.sites,
          prevCategoryOrders,
          previous.nfo,
          selection.preferences.sites,
          nextCategoryOrders,
          selection.preferences.nfo,
        )
      : [...SCRAPABLE_MEDIA_CATEGORIES]

    const sitesChanged = !isEqual(previous.sites, selection.preferences.sites)
    const nfoChanged = previous.nfo !== selection.preferences.nfo
    const ordersChanged = !isEqual(prevCategoryOrders, nextCategoryOrders)

    if (sameAccount && !sitesChanged && !nfoChanged && !ordersChanged)
      return []

    const revoked = sameAccount && (
      (previous.nfo && !selection.preferences.nfo)
      || previous.sites.some(site => !selection.preferences.sites.some(next => isEqual(site, next)))
    )
    const expanded = sameAccount && !revoked && (
      (!previous.nfo && selection.preferences.nfo)
      || selection.preferences.sites.some(next => !previous.sites.some(site => isEqual(site, next)))
    )

    const changeKind: GalleryPermissionChangeKind = !sameAccount
      ? 'account'
      : revoked
        ? 'revoked'
        : expanded
          ? 'expanded'
          : 'reordered'

    /** 仅在切换账号或撤权时中止旧长廊信号；平滑调序与新增启用保持旧 signal 存活，不清空已完成行！ */
    const shouldAbortOld = !sameAccount || revoked
    const nextPolicyVersion = (previousPermission.policyVersion ?? 0) + 1
    const nextPreferences: GalleryPreferences = {
      ...selection.preferences,
      categoryOrders: nextCategoryOrders,
      sourcePolicyVersion: nextPolicyVersion,
    }

    if (shouldAbortOld) {
      const old = controller
      controller = new AbortController()
      permission.value = {
        uid: uid.value,
        revision: previousPermission.revision + 1,
        policyVersion: nextPolicyVersion,
        changeKind,
        affectedCategories,
        signal: controller.signal,
        revoked,
        preferences: nextPreferences,
        invalidate: invalidateFor(controller.signal),
      }
      old.abort()
    }
    else {
      // 平滑动态调序 / 新增启用：保持 revision 与 signal 不变，递增 policyVersion 通知长廊增量更新
      permission.value = {
        ...previousPermission,
        policyVersion: nextPolicyVersion,
        changeKind,
        affectedCategories,
        revoked: false,
        preferences: nextPreferences,
      }
    }

    return affectedCategories
  }

  function apply(
    sites: GallerySite[],
    revision: number,
    names?: SiteName[],
    options: GalleryApplyOptions = {},
  ) {
    if (!uid.value || revision !== permission.value.revision)
      return false
    const nextNfo = options.nfo ?? permission.value.preferences.nfo
    let nextCategoryOrders = options.categoryOrders
      ? normalizeCategorySourceOrders(options.categoryOrders)
      : categoryOrders.value
    if (!options.categoryOrders) {
      const flatNames = options.displayOrder
        ? extractOnlineOrder(options.displayOrder)
        : names
      if (flatNames && !isEqual(flatNames, order.value))
        nextCategoryOrders = migrateLegacySourceOrderToCategoryOrders(flatNames, { preserveExplicit: true })
    }
    const next = normalize(
      available.value,
      sites,
      nextCategoryOrders,
      nextNfo,
      options.displayOrder,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return false
    replace(next)
    return true
  }

  function setCategoryOrder(
    category: ScrapableMediaCategory,
    nextEnabledOrder: readonly SiteName[],
  ): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const enabledSet = new Set(permission.value.preferences.sites.map(site => site.name))
    const nextCategoryOrders: CategorySourceOrders = {
      ...categoryOrders.value,
      [category]: reorderCategoryEnabledSources(categoryOrders.value[category], enabledSet, nextEnabledOrder),
    }
    const next = normalize(
      available.value,
      permission.value.preferences.sites,
      nextCategoryOrders,
      permission.value.preferences.nfo,
      undefined,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return { saved: false, affectedCategories: [] }
    const affectedCategories = replace(next)
    return { saved: true, affectedCategories }
  }

  function toggleSource(id: SiteName, enabled: boolean): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const site = available.value.find(item => item.name === id)
    if (enabled && (!site || !supportedSite(site)))
      return { saved: false, affectedCategories: [] }
    const current = permission.value.preferences.sites
    const nextSites = enabled
      ? (current.some(item => item.name === id) ? current : [...current, site!])
      : current.filter(item => item.name !== id)
    const next = normalize(
      available.value,
      nextSites,
      categoryOrders.value,
      permission.value.preferences.nfo,
      undefined,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return { saved: false, affectedCategories: [] }
    const affectedCategories = replace(next)
    return { saved: true, affectedCategories }
  }

  function setNfo(enabled: boolean): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const next = normalize(
      available.value,
      permission.value.preferences.sites,
      categoryOrders.value,
      enabled,
      undefined,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return { saved: false, affectedCategories: [] }
    const affectedCategories = replace(next)
    return { saved: true, affectedCategories }
  }

  function resetAllOrders(): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const next = normalize(
      available.value,
      permission.value.preferences.sites,
      createDefaultCategorySourceOrders(),
      permission.value.preferences.nfo,
      defaultDisplayOrder,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return { saved: false, affectedCategories: [] }
    const affectedCategories = replace(next)
    return { saved: true, affectedCategories }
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
      categoryOrders.value,
      previous.nfo,
      displayOrder.value,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (uid.value && !isEqual(next.preferences.sites, previous.sites)) {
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
  return {
    permission,
    available,
    order,
    categoryOrders,
    displayOrder,
    isDefaultOrder,
    apply,
    setCategoryOrder,
    toggleSource,
    setNfo,
    resetAllOrders,
  }
})

export function useGalleryPermission() {
  const settings = useGallerySettings()
  return computed(() => settings.permission)
}
