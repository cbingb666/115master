import type { LocationQuery, LocationQueryRaw, LocationQueryValue, RouteLocationNormalizedLoaded, RouteLocationRaw, Router } from 'vue-router'
import type { LibraryFilm, LibrarySort } from './model'
import type { DetailCredit, LibraryRefinements } from './profileFilters'
import { LIBRARY_SORT_OPTIONS } from './model'
import { LIBRARY_PROFILE_FIELDS } from './profileFilters'
import { libraryVisitHistory } from './visitHistory'

export type LibraryViewAllRail = 'cw' | 'all' | 'top' | 'favorites'

export interface LibraryRouteState {
  query: string
  category: string
  genre: string
  tag: string
  refinements?: LibraryRefinements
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
const LIBRARY_VIEW_ALL_RAILS = new Set<string>(['cw', 'all', 'top', 'favorites'])
const LIBRARY_CATEGORIES = new Set<string>(['movie', 'tv', 'anime', 'jav'])

function defaultSort(view: string | null): LibrarySort {
  return view === 'top' ? 'rating' : DEFAULT_LIBRARY_ROUTE_STATE.sort
}

function readQueryString(value: LocationQueryValue | LocationQueryValue[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function normalizeRefinements(input: unknown): LibraryRefinements | undefined {
  if (!input || typeof input !== 'object')
    return
  const raw = input as Record<string, unknown>
  const result: LibraryRefinements = {}
  for (const field of ['genres', ...LIBRARY_PROFILE_FIELDS] as const) {
    const values = raw[field]
    if (!Array.isArray(values))
      continue
    const choices = [...new Set(values.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())))].sort()
    if (choices.length)
      result[field] = choices
  }
  if (raw.genreMatch === 'all' && (result.genres?.length ?? 0) > 1)
    result.genreMatch = 'all'
  return Object.keys(result).length ? result : undefined
}

function readRefinements(value: string | undefined): LibraryRefinements | undefined {
  if (!value)
    return
  try {
    return normalizeRefinements(JSON.parse(value))
  }
  catch {}
}

export function normalizeLibraryRouteState(state: LibraryRouteState): LibraryRouteState {
  const refinements = normalizeRefinements(state.refinements)
  return {
    query: state.query,
    category: LIBRARY_CATEGORIES.has(state.category) ? state.category : DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: !refinements?.genres?.length && state.genre && state.genre !== 'all' ? state.genre : DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: state.tag && state.tag !== 'all' ? state.tag : DEFAULT_LIBRARY_ROUTE_STATE.tag,
    ...(refinements ? { refinements } : {}),
    sort: LIBRARY_SORTS.has(state.sort) ? state.sort : defaultSort(state.view),
    view: state.view && LIBRARY_VIEW_ALL_RAILS.has(state.view) ? state.view : null,
  }
}

export function readLibraryRouteState(route: { query: LocationQuery }): LibraryRouteState {
  const view = (readQueryString(route.query.view) ?? DEFAULT_LIBRARY_ROUTE_STATE.view) as LibraryViewAllRail | null
  return normalizeLibraryRouteState({
    query: readQueryString(route.query.q) ?? DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: readQueryString(route.query.cat) ?? DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: readQueryString(route.query.genre) ?? DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: readQueryString(route.query.tag) ?? DEFAULT_LIBRARY_ROUTE_STATE.tag,
    refinements: readRefinements(readQueryString(route.query.refine)),
    sort: (readQueryString(route.query.sort) ?? defaultSort(view)) as LibrarySort,
    view,
  })
}

export function buildLibraryRouteQuery(currentQuery: LocationQuery, state: LibraryRouteState): LocationQueryRaw {
  const normalized = normalizeLibraryRouteState(state)
  const next: LocationQueryRaw = { ...currentQuery }
  delete next.q
  if (!normalized.query)
    delete next.searchFrom
  delete next.cat
  delete next.genre
  delete next.tag
  delete next.refine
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
  if (normalized.refinements)
    next.refine = JSON.stringify(normalized.refinements)
  if (normalized.sort !== defaultSort(normalized.view))
    next.sort = normalized.sort
  if (normalized.view)
    next.view = normalized.view
  return next
}

async function commitLibraryRoute(router: Router, state: LibraryRouteState, mode: 'push' | 'replace'): Promise<void> {
  const route = router.currentRoute.value
  const query = buildLibraryRouteQuery(route.query, state)
  const location = { path: route.path, query, hash: route.hash }
  const navigation = mode === 'replace' || route.query.profileFrom ? router.replace(location) : router.push(location)
  await navigation.then(() => undefined, () => undefined)
}

function currentLibraryRouteState(router: Router): LibraryRouteState {
  return readLibraryRouteState(router.currentRoute.value)
}

export function setLibraryRouteFilter(
  router: Router,
  patch: Partial<Pick<LibraryRouteState, 'query' | 'category' | 'genre' | 'tag' | 'refinements'>>,
  options: { replace?: boolean, keepView?: boolean } = {},
): Promise<void> {
  const current = currentLibraryRouteState(router)
  const next: LibraryRouteState = {
    ...current,
    ...patch,
    ...(patch.genre !== undefined && !('refinements' in patch)
      ? { refinements: { ...current.refinements, genres: undefined, genreMatch: undefined } }
      : {}),
    view: options.keepView ? current.view : null,
  }
  return commitLibraryRoute(router, next, options.replace ? 'replace' : 'push')
}

export function setLibraryRouteSearch(router: Router, query: string): Promise<void> {
  const route = router.currentRoute.value
  const source = resolveLibraryReturnPath(router, route.query.searchFrom)
  if (route.name === 'library-film' && query.trim())
    return router.push({ name: 'library', query: { q: query, searchFrom: route.fullPath } }).then(() => undefined)
  if (!query.trim() && source && (isLibraryHomePath(source) || router.resolve(source).name === 'library-film')) {
    if (libraryVisitHistory(router)?.backToSource(source))
      return Promise.resolve()
    return router.replace(source).then(() => undefined)
  }
  if (route.query.q || !query.trim())
    return setLibraryRouteFilter(router, { query: query.trim() ? query : '' }, { replace: true })

  const next = buildLibraryRouteQuery(route.query, { ...DEFAULT_LIBRARY_ROUTE_STATE, query })
  delete next.profileFrom
  delete next.seriesFor
  return router.push({ path: route.path, query: { ...next, searchFrom: route.fullPath } }).then(() => undefined)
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
  const current = currentLibraryRouteState(router)
  const next: LibraryRouteState = {
    ...current,
    sort: current.sort === DEFAULT_LIBRARY_ROUTE_STATE.sort ? defaultSort(rail) : current.sort,
    query: DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: DEFAULT_LIBRARY_ROUTE_STATE.tag,
    refinements: undefined,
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

export function hasPreviousLibraryDetail(router: Router): boolean {
  const { state } = router.options.history
  const back = resolveLibraryReturnPath(router, state.libraryDetailFrom ?? state.librarySeriesFrom)
  return Boolean(back && back === state.back && router.resolve(back).name === 'library-film')
}

export function returnFromLibraryDetail(router: Router, from: unknown) {
  if (hasPreviousLibraryDetail(router)) {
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
  const current = currentLibraryRouteState(router)
  const next: LibraryRouteState = {
    ...current,
    view: null,
    sort: current.sort === defaultSort(current.view) ? DEFAULT_LIBRARY_ROUTE_STATE.sort : current.sort,
  }
  return commitLibraryRoute(router, next, 'replace')
}

export function clearLibraryRouteFilters(router: Router, keepCategory = false): Promise<void> {
  const next: LibraryRouteState = {
    ...currentLibraryRouteState(router),
    query: DEFAULT_LIBRARY_ROUTE_STATE.query,
    category: keepCategory ? currentLibraryRouteState(router).category : DEFAULT_LIBRARY_ROUTE_STATE.category,
    genre: DEFAULT_LIBRARY_ROUTE_STATE.genre,
    tag: DEFAULT_LIBRARY_ROUTE_STATE.tag,
    refinements: undefined,
    view: null,
  }
  return commitLibraryRoute(router, next, 'replace')
}

export function libraryGenreTarget(route: Pick<RouteLocationNormalizedLoaded, 'fullPath' | 'query'>, category: string, genre: string): RouteLocationRaw {
  const query = buildLibraryRouteQuery({ profileFrom: route.fullPath }, {
    ...DEFAULT_LIBRARY_ROUTE_STATE,
    sort: readLibraryRouteState(route).sort,
    category,
    genre,
  })
  return { name: 'library', query }
}

export function openLibrarySeries(router: Router, film: { mediaKey: string, mediaType: string }): Promise<void> {
  const route = router.currentRoute.value
  const query = buildLibraryRouteQuery({ profileFrom: route.fullPath, seriesFor: film.mediaKey }, {
    ...DEFAULT_LIBRARY_ROUTE_STATE,
    category: film.mediaType,
  })
  return router.push({ name: 'library', query }).then(() => undefined, () => undefined)
}

export function libraryProfileTarget(route: Pick<RouteLocationNormalizedLoaded, 'fullPath'>, category: LibraryFilm['mediaType'], field: DetailCredit, value: string): RouteLocationRaw {
  const query = buildLibraryRouteQuery({ profileFrom: route.fullPath }, {
    ...DEFAULT_LIBRARY_ROUTE_STATE,
    category,
    refinements: { [field]: [value] },
  })
  return { name: 'library', query }
}

export function returnFromLibraryProfile(router: Router, from: unknown) {
  const source = resolveLibraryReturnPath(router, from)
  if (!source || !['library', 'library-film'].includes(String(router.resolve(source).name)))
    return
  if (libraryVisitHistory(router)?.backToSource(source))
    return
  if (router.options.history.state?.back === source)
    router.back()
  else
    void router.push(source).catch(() => {})
}

export function libraryFilmTarget(mediaKey: string, from: string, fileUid?: string): RouteLocationRaw {
  return {
    name: 'library-film',
    params: { mediaKey },
    query: { from, ...(fileUid ? { file: fileUid } : {}) },
  }
}
