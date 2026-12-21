import type { MovieSourceId } from '@115master/movie-source'
import type { InjectionKey } from 'vue'
import { DEFAULT_MOVIE_SOURCE_ORDER, normalizeMovieSourceOrder } from '@115master/movie-source'
import { isEqual } from 'lodash'

export type SiteName = MovieSourceId
export const tmdbAccessKey: InjectionKey<() => string | undefined> = Symbol('tmdbAccess')
export const movieSourceOrderKey: InjectionKey<() => SiteName[]> = Symbol('movieSourceOrder')
export const defaultOrder: SiteName[] = [...DEFAULT_MOVIE_SOURCE_ORDER]

export interface GallerySite {
  name: SiteName
  origin: string
  images: string[]
  configId?: string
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

export function normalizeOrder(order: SiteName[]) {
  return normalizeMovieSourceOrder(order)
}

export function readSelection(uid: string) {
  const raw = localStorage.getItem(key(uid))
  if (raw === null)
    return null
  const stored = JSON.parse(raw)
  if (!isEqual(stored?.policy, policy) || !Array.isArray(stored.preferences?.sites))
    return
  const sites: GallerySite[] = stored.preferences.sites
  const order: SiteName[] = Array.isArray(stored.order) ? stored.order : sites.map(site => site?.name)
  return { sites, order }
}
