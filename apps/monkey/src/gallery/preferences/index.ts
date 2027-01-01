import type { CategorySourceEnabled, CategorySourceOrders, ScrapableMediaCategory } from '@115master/movie-source'
import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import type { GallerySite, SiteName, SourceListId } from './order'
import {
  areCategorySourceOrdersDefault,
  createCategorySourceEnabledFromIds,
  createDefaultCategorySourceOrders,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  DEFAULT_MOVIE_SOURCE_ORDER,
  flattenCategorySourceOrders,
  getEffectiveCategorySources,
  migrateLegacySourceOrderToCategoryOrders,
  normalizeCategorySourceEnabled,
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
  resolveStoredCategoryEnabled,
  resolveStoredCategoryOrders,
} from './order'

export type { CategorySourceEnabled, CategorySourceOrders, GallerySite, ScrapableMediaCategory, SourceListId } from './order'

export type GalleryPermissionChangeKind = 'init' | 'account' | 'revoked' | 'reordered' | 'expanded'

export interface GalleryPreferences {
  nfo: boolean
  online: boolean
  sites: GallerySite[]
  categoryOrders?: CategorySourceOrders
  categoryEnabled?: CategorySourceEnabled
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
  categoryEnabled?: CategorySourceEnabled
}

export interface GalleryOrderChangeResult {
  saved: boolean
  affectedCategories: ScrapableMediaCategory[]
}

const configPrefix = '115Master_gallery_config_'
const NON_TMDB_SITES: readonly SiteName[] = ['JavBus', 'JavDB', 'StashDB', 'ThePornDB']
export const KEY_SOURCE_NAMES = ['TMDB', 'StashDB', 'ThePornDB'] as const
export type KeySourceName = typeof KEY_SOURCE_NAMES[number]
const keySources = new Set<SiteName>(KEY_SOURCE_NAMES)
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
    if (site.name === 'LibreDMM')
      return false
    // 已配置 Key 的来源默认加入对应分类并启用
    if (!KEY_FREE_DEFAULTS.has(site.name))
      return true
    // 自定义 JavBus / JavDB 镜像域名仍需显式授权，默认仅自动启用官方默认地址与内置免 Key 源
    if (site.name === 'JavBus' || site.name === 'JavDB')
      return site.origin === DEFAULT_JAV_ORIGINS[site.name]
    return true
  })
}

function addSourceToAllCategories(
  enabled: CategorySourceEnabled,
  orders: CategorySourceOrders,
  id: SiteName,
): CategorySourceEnabled {
  const next = { ...enabled } as CategorySourceEnabled
  for (const category of SCRAPABLE_MEDIA_CATEGORIES)
    next[category] = next[category].includes(id) ? next[category] : [...next[category], id]
  return normalizeCategorySourceEnabled(next, orders)
}

function moveSourceToCategoryEnds(orders: CategorySourceOrders, id: SiteName): CategorySourceOrders {
  const next = { ...orders }
  for (const category of SCRAPABLE_MEDIA_CATEGORIES) {
    const order = orders[category]
    if (order.includes(id))
      next[category] = [...order.filter(source => source !== id), id]
  }
  return next
}

function removeSourceFromAllCategories(
  enabled: CategorySourceEnabled,
  orders: CategorySourceOrders,
  id: SiteName,
): CategorySourceEnabled {
  const next = { ...enabled } as CategorySourceEnabled
  for (const category of SCRAPABLE_MEDIA_CATEGORIES)
    next[category] = next[category].filter(sourceId => sourceId !== id)
  return normalizeCategorySourceEnabled(next, orders)
}

function sanitizeCategoryEnabled(
  enabled: CategorySourceEnabled,
  orders: CategorySourceOrders,
  authorizedIds: ReadonlySet<SiteName>,
): CategorySourceEnabled {
  const normalized = normalizeCategorySourceEnabled(enabled, orders)
  const sanitized = {} as CategorySourceEnabled
  for (const category of SCRAPABLE_MEDIA_CATEGORIES)
    sanitized[category] = normalized[category].filter(id => authorizedIds.has(id))
  return sanitized
}

function computeAffectedCategories(
  prevOrders: Readonly<CategorySourceOrders>,
  prevEnabled: CategorySourceEnabled,
  prevNfo: boolean,
  nextOrders: Readonly<CategorySourceOrders>,
  nextEnabled: CategorySourceEnabled,
  nextNfo: boolean,
): ScrapableMediaCategory[] {
  if (prevNfo !== nextNfo)
    return [...SCRAPABLE_MEDIA_CATEGORIES]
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
  categoryEnabled: CategorySourceEnabled,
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
  const sites = normalized.preferences.sources.map(toGallerySite)
  const normalizedCategoryEnabled = sanitizeCategoryEnabled(
    categoryEnabled,
    normalizedCategoryOrders,
    new Set(sites.map(site => site.name)),
  )
  const online = SCRAPABLE_MEDIA_CATEGORIES.some(category => normalizedCategoryEnabled[category].length > 0)
  const nextDisplayOrder = displayOrder
    ? normalizeDisplayOrder(displayOrder, normalized.order)
    : normalizeDisplayOrder(['NFO', ...normalized.order], normalized.order)
  return {
    order: normalized.order,
    categoryOrders: normalizedCategoryOrders,
    categoryEnabled: normalizedCategoryEnabled,
    displayOrder: nextDisplayOrder,
    preferences: {
      nfo: normalized.preferences.nfo,
      online,
      sites,
      categoryOrders: normalizedCategoryOrders,
      categoryEnabled: normalizedCategoryEnabled,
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
      categoryEnabled: selection.categoryEnabled,
      displayOrder: selection.displayOrder,
      preferences: {
        nfo: selection.preferences.nfo,
        online: selection.preferences.online,
        sites: selection.preferences.sites,
      },
      orderVersion: 4,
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
        const defaultOrders = createDefaultCategorySourceOrders()
        const defaultEnabled = createCategorySourceEnabledFromIds(defaultOrders, defaults.map(site => site.name))
        const selection = normalize(
          available,
          sync ? [] : defaults,
          defaultOrders,
          sync ? normalizeCategorySourceEnabled(undefined, defaultOrders) : defaultEnabled,
          true,
          defaultDisplayOrder,
        )
        if (sync)
          save(uid, selection)
        return selection
      }
      if (stored) {
        let selected = stored.sites
        let migrated = stored.orderVersion < 4
        let categoryOrders = resolveStoredCategoryOrders(stored)
        if (
          stored.orderVersion >= 3
          && stored.orderVersion < 4
          && stored.categoryOrders
          && !areCategorySourceOrdersDefault(categoryOrders)
          && isPreviousV3DefaultCategoryOrders(categoryOrders)
        ) {
          categoryOrders = createDefaultCategorySourceOrders()
          migrated = true
        }
        let categoryEnabled = resolveStoredCategoryEnabled(stored, categoryOrders)

        selected = selected.map((existing) => {
          const matched = available.find(site =>
            site.name === existing.name
            && (keySources.has(site.name) || (site.origin === existing.origin && site.configId === existing.configId)),
          )
          if (matched && !isEqual(existing, matched)) {
            migrated = true
            return matched
          }
          return existing
        })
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
            for (const site of added)
              categoryEnabled = addSourceToAllCategories(categoryEnabled, categoryOrders, site.name)
            migrated = true
          }
        }

        const selection = normalize(available, selected, categoryOrders, categoryEnabled, stored.nfo)
        if (
          migrated
          || !isEqual(stored.sites, selection.preferences.sites)
          || !isEqual(stored.categoryEnabled, selection.categoryEnabled)
        ) {
          save(uid, selection)
        }
        return selection
      }
    }
    catch {}
  }
  const emptyOrders = createDefaultCategorySourceOrders()
  return normalize(
    available,
    [],
    emptyOrders,
    normalizeCategorySourceEnabled(undefined, emptyOrders),
    !!uid,
    defaultDisplayOrder,
  )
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
  const categoryEnabled = computed<CategorySourceEnabled>(() => {
    if (permission.value.preferences.categoryEnabled)
      return permission.value.preferences.categoryEnabled
    return createCategorySourceEnabledFromIds(
      categoryOrders.value,
      permission.value.preferences.sites.map(site => site.name),
    )
  })

  const categorySources = computed(() => Object.fromEntries(
    SCRAPABLE_MEDIA_CATEGORIES.map(category => [category, {
      available: categoryOrders.value[category].filter(id => available.value.some(site => site.name === id)),
      enabled: getEffectiveCategorySources(category, categoryOrders.value, categoryEnabled.value),
    }]),
  ) as Record<ScrapableMediaCategory, { available: SiteName[], enabled: SiteName[] }>)
  const onlineSourceCount = computed(() => new Set(
    SCRAPABLE_MEDIA_CATEGORIES.flatMap(category => categorySources.value[category].enabled),
  ).size)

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
        categoryEnabled.value,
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
    const prevCategoryEnabled = previous.categoryEnabled ?? createCategorySourceEnabledFromIds(
      prevCategoryOrders,
      previous.sites.map(site => site.name),
    )
    const sameAccount = uid.value === previousPermission.uid
    const nextCategoryOrders = selection.categoryOrders
    const nextCategoryEnabled = selection.categoryEnabled
    categoryOrders.value = nextCategoryOrders
    displayOrder.value = selection.displayOrder

    const affectedCategories = sameAccount
      ? computeAffectedCategories(
          prevCategoryOrders,
          prevCategoryEnabled,
          previous.nfo,
          nextCategoryOrders,
          nextCategoryEnabled,
          selection.preferences.nfo,
        )
      : [...SCRAPABLE_MEDIA_CATEGORIES]

    const sitesChanged = !isEqual(previous.sites, selection.preferences.sites)
    const nfoChanged = previous.nfo !== selection.preferences.nfo
    const ordersChanged = !isEqual(prevCategoryOrders, nextCategoryOrders)
    const enabledChanged = !isEqual(prevCategoryEnabled, nextCategoryEnabled)

    if (sameAccount && !sitesChanged && !nfoChanged && !ordersChanged && !enabledChanged)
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
    const nextCategoryEnabled = options.categoryEnabled
      ?? createCategorySourceEnabledFromIds(nextCategoryOrders, sites.map(site => site.name))
    const next = normalize(
      available.value,
      sites,
      nextCategoryOrders,
      nextCategoryEnabled,
      nextNfo,
      options.displayOrder,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return false
    replace(next)
    return true
  }

  function commit(
    nextSites: GallerySite[],
    nextOrders: CategorySourceOrders,
    nextEnabled: CategorySourceEnabled,
    nextNfo: boolean,
    nextDisplayOrder?: SourceListId[],
  ): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const next = normalize(
      available.value,
      nextSites,
      nextOrders,
      nextEnabled,
      nextNfo,
      nextDisplayOrder,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (!save(uid.value, next))
      return { saved: false, affectedCategories: [] }
    const affectedCategories = replace(next)
    return { saved: true, affectedCategories }
  }

  function setCategoryOrder(
    category: ScrapableMediaCategory,
    nextEnabledOrder: readonly SiteName[],
  ): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const enabledSet = new Set(categoryEnabled.value[category])
    const nextCategoryOrders: CategorySourceOrders = {
      ...categoryOrders.value,
      [category]: reorderCategoryEnabledSources(categoryOrders.value[category], enabledSet, nextEnabledOrder),
    }
    return commit(
      permission.value.preferences.sites,
      nextCategoryOrders,
      categoryEnabled.value,
      permission.value.preferences.nfo,
    )
  }

  function resetCategoryOrder(category: ScrapableMediaCategory): GalleryOrderChangeResult {
    const nextCategoryOrders: CategorySourceOrders = {
      ...categoryOrders.value,
      [category]: [...DEFAULT_CATEGORY_SOURCE_ORDERS[category]],
    }
    return commit(
      permission.value.preferences.sites,
      nextCategoryOrders,
      categoryEnabled.value,
      permission.value.preferences.nfo,
    )
  }

  function isCategoryOrderDefault(category: ScrapableMediaCategory) {
    const current = categorySources.value[category].available
    const fallback = DEFAULT_CATEGORY_SOURCE_ORDERS[category].filter(id => current.includes(id))
    return current.length === fallback.length && current.every((id, index) => id === fallback[index])
  }

  function toggleCategorySource(
    category: ScrapableMediaCategory,
    id: SiteName,
    enabled: boolean,
  ): GalleryOrderChangeResult {
    if (!uid.value)
      return { saved: false, affectedCategories: [] }
    const site = available.value.find(item => item.name === id)
    if (!site || !supportedSite(site))
      return { saved: false, affectedCategories: [] }
    const currentSites = permission.value.preferences.sites
    const nextSites = enabled
      ? (currentSites.some(item => item.name === id) ? currentSites : [...currentSites, site])
      : currentSites
    const nextEnabled = normalizeCategorySourceEnabled(
      {
        ...categoryEnabled.value,
        [category]: enabled
          ? [...categoryEnabled.value[category], id]
          : categoryEnabled.value[category].filter(sourceId => sourceId !== id),
      },
      categoryOrders.value,
    )
    return commit(
      nextSites,
      categoryOrders.value,
      nextEnabled,
      permission.value.preferences.nfo,
    )
  }

  /** 兼容旧调用的全局开关：同时修改所有适用分类并维护站点授权，新 UI 使用 toggleCategorySource。 */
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
    const nextEnabled = enabled
      ? addSourceToAllCategories(categoryEnabled.value, categoryOrders.value, id)
      : removeSourceFromAllCategories(categoryEnabled.value, categoryOrders.value, id)
    return commit(nextSites, categoryOrders.value, nextEnabled, permission.value.preferences.nfo)
  }

  function setNfo(enabled: boolean): GalleryOrderChangeResult {
    return commit(
      permission.value.preferences.sites,
      categoryOrders.value,
      categoryEnabled.value,
      enabled,
    )
  }

  function resetAllOrders(): GalleryOrderChangeResult {
    return commit(
      permission.value.preferences.sites,
      createDefaultCategorySourceOrders(),
      categoryEnabled.value,
      permission.value.preferences.nfo,
    )
  }

  watch(uid, id => replace(load(id, available.value)), { flush: 'sync' })
  function refresh(...changed: SiteName[]) {
    try {
      for (const name of changed)
        localStorage.setItem(configPrefix + name, randomUUID())
    }
    catch {}
    const previouslyConfigured = new Set(available.value.map(site => site.name))
    available.value = configuredSites()
    const previous = permission.value.preferences
    const previousEnabled = categoryEnabled.value
    let stored: ReturnType<typeof readSelection>
    try {
      if (uid.value && changed.some(name => keySources.has(name)))
        stored = readSelection(uid.value)
    }
    catch {}
    let nextOrders = stored ? resolveStoredCategoryOrders(stored) : categoryOrders.value
    let nextSites = stored?.sites ?? previous.sites
    let nextEnabled = stored ? resolveStoredCategoryEnabled(stored, nextOrders) : previousEnabled
    for (const name of changed) {
      const nextSite = available.value.find(site => site.name === name && supportedSite(site))
      if (keySources.has(name)) {
        if (nextSite) {
          const wasAuthorized = nextSites.some(site => site.name === name)
          const firstConfiguration = !wasAuthorized && !previouslyConfigured.has(name)
          if (wasAuthorized || firstConfiguration)
            nextSites = [...nextSites.filter(site => site.name !== name), nextSite]
          if (firstConfiguration) {
            nextOrders = moveSourceToCategoryEnds(nextOrders, name)
            nextEnabled = addSourceToAllCategories(nextEnabled, nextOrders, name)
          }
        }
        else {
          nextSites = nextSites.filter(site => site.name !== name)
          nextOrders = moveSourceToCategoryEnds(nextOrders, name)
          nextEnabled = removeSourceFromAllCategories(nextEnabled, nextOrders, name)
        }
      }
      else {
        // JavDB / JavBus 主站变更使旧地址授权失效，新地址需用户重新显式启用
        nextSites = nextSites.filter(site => site.name !== name)
        nextEnabled = removeSourceFromAllCategories(nextEnabled, categoryOrders.value, name)
      }
    }
    const next = normalize(
      available.value,
      nextSites,
      nextOrders,
      nextEnabled,
      stored?.nfo ?? previous.nfo,
      stored?.displayOrder ?? displayOrder.value,
      (permission.value.policyVersion ?? 0) + 1,
    )
    if (uid.value && (
      !isEqual(next.preferences.sites, previous.sites)
      || !isEqual(next.preferences.categoryEnabled, previousEnabled)
      || !isEqual(nextOrders, categoryOrders.value)
      || next.preferences.nfo !== previous.nfo
    )) {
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
  onScopeDispose(watchTmdb(() => refresh('TMDB')))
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
    categoryEnabled,
    categorySources,
    onlineSourceCount,
    displayOrder,
    isDefaultOrder,
    isCategoryOrderDefault,
    apply,
    setCategoryOrder,
    resetCategoryOrder,
    toggleCategorySource,
    toggleSource,
    setNfo,
    resetAllOrders,
  }
})

export function useGalleryPermission() {
  const settings = useGallerySettings()
  return computed(() => settings.permission)
}
