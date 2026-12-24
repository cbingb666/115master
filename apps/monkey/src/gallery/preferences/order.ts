import type { CategorySourceEnabled, CategorySourceOrders, MovieSourceId, ScrapableMediaCategory } from '@115master/movie-source'
import type { InjectionKey } from 'vue'
import {
  createCategorySourceEnabledFromIds,
  createDefaultCategorySourceOrders,
  DEFAULT_MOVIE_SOURCE_ORDER,
  flattenCategorySourceOrders,
  isMovieSourceId,
  migrateLegacySourceOrderToCategoryOrders,
  normalizeCategorySourceEnabled,
  normalizeCategorySourceOrders,
  normalizeMovieSourceOrder,
} from '@115master/movie-source'
import { isEqual } from 'lodash'

export type SiteName = MovieSourceId
export type SourceListId = 'NFO' | SiteName
export type { CategorySourceEnabled, CategorySourceOrders, ScrapableMediaCategory }

export const tmdbAccessKey: InjectionKey<() => string | undefined> = Symbol('tmdbAccess')
export const movieSourceOrderKey: InjectionKey<() => SiteName[]> = Symbol('movieSourceOrder')
export const movieCategoryOrdersKey: InjectionKey<() => CategorySourceOrders> = Symbol('movieCategoryOrders')
export const movieEnabledSourcesKey: InjectionKey<() => SiteName[]> = Symbol('movieEnabledSources')
export const movieCategoryEnabledKey: InjectionKey<() => CategorySourceEnabled> = Symbol('movieCategoryEnabled')

export const defaultOrder: SiteName[] = [...DEFAULT_MOVIE_SOURCE_ORDER]
export const defaultDisplayOrder: SourceListId[] = ['NFO', ...DEFAULT_MOVIE_SOURCE_ORDER]
export const defaultCategoryOrders: CategorySourceOrders = createDefaultCategorySourceOrders()

export interface GallerySite {
  name: SiteName
  origin: string
  images: string[]
  configId?: string
}

export interface StoredGallerySelection {
  sites: GallerySite[]
  order: SiteName[]
  categoryOrders?: CategorySourceOrders
  categoryEnabled?: CategorySourceEnabled
  nfo: boolean
  displayOrder: SourceListId[]
  orderVersion: number
  knownSources?: SiteName[]
}

export const policy = {
  version: 1,
  nfo: ['cid', 'pagination', 'sort', 'pickcode'],
  online: ['movieCode', 'detailId', 'imagePath'],
  playback: ['pickcode', 'playlist', 'segments'],
}

const prefix = '115Master_gallery_'

export function key(uid: string) {
  return prefix + uid
}

export function hasSavedSelection() {
  return Object.keys(localStorage).some(name => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
}

export function normalizeOrder(order: readonly SiteName[]) {
  return normalizeMovieSourceOrder(order)
}

export function isSourceListId(value: unknown): value is SourceListId {
  return value === 'NFO' || isMovieSourceId(value)
}

export function normalizeDisplayOrder(order: readonly unknown[], fallbackOnlineOrder: readonly SiteName[] = defaultOrder): SourceListId[] {
  const valid = order.filter(isSourceListId)
  const fallback: SourceListId[] = ['NFO', ...normalizeOrder(fallbackOnlineOrder)]
  return [...new Set([...valid, ...fallback])]
}

export function extractOnlineOrder(displayOrder: readonly SourceListId[]): SiteName[] {
  return normalizeOrder(displayOrder.filter((id): id is SiteName => id !== 'NFO'))
}

export function readSelection(uid: string): StoredGallerySelection | null | undefined {
  const raw = localStorage.getItem(key(uid))
  if (raw === null)
    return null
  const stored = JSON.parse(raw)
  if (!isEqual(stored?.policy, policy) || !Array.isArray(stored.preferences?.sites))
    return undefined
  const sites: GallerySite[] = stored.preferences.sites
  const orderVersion = typeof stored.orderVersion === 'number' ? stored.orderVersion : 0
  const rawCategoryOrders = stored.categoryOrders && typeof stored.categoryOrders === 'object'
    ? normalizeCategorySourceOrders(stored.categoryOrders as Partial<Record<ScrapableMediaCategory, readonly unknown[]>>)
    : undefined
  const rawCategoryEnabled = stored.categoryEnabled && typeof stored.categoryEnabled === 'object'
    ? normalizeCategorySourceEnabled(
        stored.categoryEnabled as Partial<Record<ScrapableMediaCategory, readonly unknown[]>>,
        rawCategoryOrders,
      )
    : undefined
  const order: SiteName[] = rawCategoryOrders
    ? flattenCategorySourceOrders(rawCategoryOrders)
    : Array.isArray(stored.order)
      ? stored.order
      : sites.map(site => site?.name)
  const nfo = orderVersion >= 2 && typeof stored.preferences?.nfo === 'boolean'
    ? stored.preferences.nfo
    : true
  const displayOrder = Array.isArray(stored.displayOrder)
    ? normalizeDisplayOrder(stored.displayOrder, order)
    : normalizeDisplayOrder(['NFO', ...order], order)
  const knownSources = Array.isArray(stored.knownSources)
    ? stored.knownSources.filter(isMovieSourceId)
    : undefined
  return {
    sites,
    order,
    categoryOrders: rawCategoryOrders,
    categoryEnabled: rawCategoryEnabled,
    nfo,
    displayOrder,
    orderVersion,
    knownSources,
  }
}

export function resolveStoredCategoryOrders(stored: StoredGallerySelection): CategorySourceOrders {
  if (stored.orderVersion >= 3 && stored.categoryOrders)
    return normalizeCategorySourceOrders(stored.categoryOrders)
  const rawLegacy = stored.orderVersion === 2 && stored.displayOrder?.length
    ? stored.displayOrder.filter((id): id is SiteName => id !== 'NFO')
    : stored.order
  return migrateLegacySourceOrderToCategoryOrders(rawLegacy)
}

export function resolveStoredCategoryEnabled(
  stored: StoredGallerySelection,
  orders: CategorySourceOrders,
): CategorySourceEnabled {
  if (stored.orderVersion >= 4 && stored.categoryEnabled)
    return normalizeCategorySourceEnabled(stored.categoryEnabled, orders)
  return createCategorySourceEnabledFromIds(
    orders,
    stored.sites.map(site => site?.name).filter(isMovieSourceId),
  )
}

const PREVIOUS_V3_DEFAULT_CATEGORY_ORDERS: CategorySourceOrders = {
  movie: ['Douban', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'],
  tv_episode: ['Douban', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'],
  anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'],
  jav_code: ['JavDB', 'JavBus', 'StashDB', 'ThePornDB'],
}

/** v3 默认顺位（新增免 Key 源前）；命中时可直接升级到新默认顺位而非把新源追加到末尾。 */
export function isPreviousV3DefaultCategoryOrders(orders: CategorySourceOrders): boolean {
  return (Object.keys(PREVIOUS_V3_DEFAULT_CATEGORY_ORDERS) as (keyof CategorySourceOrders)[])
    .every((category) => {
      const previous = PREVIOUS_V3_DEFAULT_CATEGORY_ORDERS[category]
      const previousSet = new Set(previous)
      const current = orders[category]
      const retained = current.filter(id => previousSet.has(id))
      return retained.length === previous.length && retained.every((id, index) => id === previous[index])
    })
}
