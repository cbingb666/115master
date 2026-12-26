import type { LocationQuery, LocationQueryRaw, LocationQueryValue, Router } from 'vue-router'
import type { LibrarySort } from './model'
import { LIBRARY_SORT_OPTIONS } from './model'
import { libraryVisitHistory } from './visitHistory'

export type LibraryViewAllRail = 'cw' | 'all' | 'top'

export interface LibraryRouteState {
  query: string
  category: string
  genre: string
  tag: string
  sort: LibrarySort
  view: LibraryViewAllRail | null
}

export const DEFAULT_LIBRARY_ROUTE_STATE: Readonly<LibraryRouteState> = {
  query: '',
  category: 'all',
  genre: 'all',
  tag: 'all',
  sort: 'added',
  view: null,
}

const LIBRARY_SORTS = new Set<string>(LIBRARY_SORT_OPTIONS.map(option => option.value))
const LIBRARY_VIEW_ALL_RAILS = new Set<string>(['cw', 'all', 'top'])
const LIBRARY_CATEGORIES = new Set<string>(['movie', 'tv', 'anime', 'jav'])

function readQueryString(value: LocationQueryValue | LocationQueryValue[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function normalizeLibraryRouteState(state: LibraryRouteState): LibraryRouteState {
  return {
    query: state.query,
    category: LIBRARY_CATEGORIES.has(state.category) ? state.category : DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: state.genre && state.genre !== 'all' ? state.genre : DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: state.tag && state.tag !== 'all' ? state.tag : DEFAULT_LIBRARY_ROUTE_STATE.tag,
    sort: LIBRARY_SORTS.has(state.sort) ? state.sort : DEFAULT_LIBRARY_ROUTE_STATE.sort,
    view: state.view && LIBRARY_VIEW_ALL_RAILS.has(state.view) ? state.view : null,
  }
}

export function readLibraryRouteState(route: { query: LocationQuery }): LibraryRouteState {
  return normalizeLibraryRouteState({
    query: readQueryString(route.query.q) ?? DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: readQueryString(route.query.cat) ?? DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: readQueryString(route.query.genre) ?? DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: readQueryString(route.query.tag) ?? DEFAULT_LIBRARY_ROUTE_STATE.tag,
    sort: (readQueryString(route.query.sort) ?? DEFAULT_LIBRARY_ROUTE_STATE.sort) as LibrarySort,
    view: (readQueryString(route.query.view) ?? DEFAULT_LIBRARY_ROUTE_STATE.view) as LibraryViewAllRail | null,
  })
}

export function buildLibraryRouteQuery(currentQuery: LocationQuery, state: LibraryRouteState): LocationQueryRaw {
  const normalized = normalizeLibraryRouteState(state)
  const next: LocationQueryRaw = { ...currentQuery }
  delete next.q
  delete next.cat
  delete next.genre
  delete next.tag
  delete next.sort
  delete next.view
  if (normalized.query)
    next.q = normalized.query
  if (normalized.category !== DEFAULT_LIBRARY_ROUTE_STATE.category)
    next.cat = normalized.category
  if (normalized.genre !== DEFAULT_LIBRARY_ROUTE_STATE.genre)
    next.genre = normalized.genre
  if (normalized.tag !== DEFAULT_LIBRARY_ROUTE_STATE.tag)
    next.tag = normalized.tag
  if (normalized.sort !== DEFAULT_LIBRARY_ROUTE_STATE.sort)
    next.sort = normalized.sort
  if (normalized.view)
    next.view = normalized.view
  return next
}

async function commitLibraryRoute(router: Router, state: LibraryRouteState, mode: 'push' | 'replace'): Promise<void> {
  const route = router.currentRoute.value
  const query = buildLibraryRouteQuery(route.query, state)
  const location = { path: route.path, query, hash: route.hash }
  const navigation = mode === 'replace' ? router.replace(location) : router.push(location)
  await navigation.then(() => undefined, () => undefined)
}

function currentLibraryRouteState(router: Router): LibraryRouteState {
  return readLibraryRouteState(router.currentRoute.value)
}

export function setLibraryRouteFilter(
  router: Router,
  patch: Partial<Pick<LibraryRouteState, 'query' | 'category' | 'genre' | 'tag'>>,
  options: { replace?: boolean } = {},
): Promise<void> {
  const next: LibraryRouteState = {
    ...currentLibraryRouteState(router),
    ...patch,
    view: null,
  }
  return commitLibraryRoute(router, next, options.replace ? 'replace' : 'push')
}

export function setLibraryRouteSearch(router: Router, query: string): Promise<void> {
  return setLibraryRouteFilter(router, { query }, { replace: true })
}

const viewAllNavigations = new WeakMap<Router, { source: string, openedPath: string }>()

export function setLibraryRouteSort(router: Router, sort: LibrarySort): Promise<void> {
  const next: LibraryRouteState = { ...currentLibraryRouteState(router), sort }
  const tracked = viewAllNavigations.get(router)
  const isTracked = tracked?.openedPath === router.currentRoute.value.fullPath
  return commitLibraryRoute(router, next, next.view ? 'replace' : 'push').then(() => {
    if (next.view && tracked && isTracked)
      tracked.openedPath = router.currentRoute.value.fullPath
  })
}

export async function openLibraryRouteViewAll(router: Router, rail: string): Promise<void> {
  if (!LIBRARY_VIEW_ALL_RAILS.has(rail))
    return
  const source = router.currentRoute.value.fullPath
  const next: LibraryRouteState = {
    ...currentLibraryRouteState(router),
    query: DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: DEFAULT_LIBRARY_ROUTE_STATE.tag,
    view: rail as LibraryViewAllRail,
  }
  await commitLibraryRoute(router, next, 'push')
  viewAllNavigations.set(router, {
    source,
    openedPath: router.currentRoute.value.fullPath,
  })
}

export function resolveLibraryReturnPath(router: Router, value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//'))
    return
  const path = value.split(/[?#]/, 1)[0]!
  if ([...path].some(char => char.charCodeAt(0) <= 32 || char === '\\') || /%(?:2f|5c)/i.test(path))
    return
  const target = router.resolve(value)
  const routes = ['library', 'library-film', 'drive', 'home', 'tags', 'trash']
  if (typeof target.name === 'string' && routes.includes(target.name))
    return target.fullPath
}

export function hasLibrarySeriesReturn(router: Router): boolean {
  const { state } = router.options.history
  const back = resolveLibraryReturnPath(router, state.librarySeriesFrom)
  return Boolean(back && back === state.back && router.resolve(back).name === 'library-film')
}

export function returnFromLibraryDetail(router: Router, from: unknown) {
  if (hasLibrarySeriesReturn(router)) {
    router.back()
    return
  }
  const source = resolveLibraryReturnPath(router, from)
  if (source && libraryVisitHistory(router)?.backToSource(source))
    return
  const back = router.options.history.state?.back
  if ((source && back === source) || (!source && isLibraryHomePath(back))) {
    router.back()
    return
  }
  void router.push(source ?? { name: 'library' }).catch(() => {})
}

export function isLibraryHomePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/'))
    return false
  const path = value.split('#')[0]!.split('?')[0]!
  return path === '/library'
}

function libraryPathHasView(value: string): boolean {
  const query = value.split('#')[0]!.split('?')[1] ?? ''
  return new URLSearchParams(query).has('view')
}

export function closeLibraryRouteViewAll(router: Router): Promise<void> {
  if (libraryVisitHistory(router)?.backToSource()) {
    viewAllNavigations.delete(router)
    return Promise.resolve()
  }
  const back = (router.options.history.state as { back?: unknown } | undefined)?.back
  if (isLibraryHomePath(back) && !libraryPathHasView(back)) {
    viewAllNavigations.delete(router)
    router.back()
    return Promise.resolve()
  }
  /** Memory history in tests does not expose a `back` pointer; only reuse back when the view-all route is still exactly the entry opened from library home. */
  const tracked = viewAllNavigations.get(router)
  if (!back && tracked && router.currentRoute.value.fullPath === tracked.openedPath && isLibraryHomePath(tracked.source)) {
    viewAllNavigations.delete(router)
    router.back()
    return Promise.resolve()
  }
  viewAllNavigations.delete(router)
  const next: LibraryRouteState = { ...currentLibraryRouteState(router), view: null }
  return commitLibraryRoute(router, next, 'replace')
}

export function clearLibraryRouteFilters(router: Router): Promise<void> {
  const next: LibraryRouteState = {
    ...currentLibraryRouteState(router),
    query: DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: DEFAULT_LIBRARY_ROUTE_STATE.tag,
    view: null,
  }
  return commitLibraryRoute(router, next, 'replace')
}
