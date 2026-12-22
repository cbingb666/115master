import type { CategorySourceOrders, MovieSourceId, ScrapableMediaCategory } from '@115master/movie-source'
import type { InjectionKey } from 'vue'
import {
  createDefaultCategorySourceOrders,
  DEFAULT_MOVIE_SOURCE_ORDER,
  flattenCategorySourceOrders,
  isMovieSourceId,
  migrateLegacySourceOrderToCategoryOrders,
  normalizeCategorySourceOrders,
  normalizeMovieSourceOrder,
} from '@115master/movie-source'
import { isEqual } from 'lodash'

export type SiteName = MovieSourceId
export type SourceListId = 'NFO' | SiteName
export type { CategorySourceOrders, ScrapableMediaCategory }

export const tmdbAccessKey: InjectionKey<() => string | undefined> = Symbol('tmdbAccess')
export const movieSourceOrderKey: InjectionKey<() => SiteName[]> = Symbol('movieSourceOrder')
export const movieCategoryOrdersKey: InjectionKey<() => CategorySourceOrders> = Symbol('movieCategoryOrders')
export const movieEnabledSourcesKey: InjectionKey<() => SiteName[]> = Symbol('movieEnabledSources')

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
  const order: SiteName[] = rawCategoryOrders
    ? flattenCategorySourceOrders(rawCategoryOrders)
    : Array.isArray(stored.order)
      ? stored.order
      : sites.map(site => site?.name)
  /** 老版本（orderVersion < 2）不限制 NFO，v2 及以后忠实保留用户的显式 NFO 开关 */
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
