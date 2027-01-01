import type { InjectionKey, Ref } from 'vue'
import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { MediaLibraryPanelView } from '@/mediaLibrary'
import { inject, provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const PANEL_QUERY_KEYS = ['panel', 'panelTab', 'panelQ', 'panelPage', 'panelSize'] as const
const PANEL_VIEWS = ['home', 'scope', 'pick', 'results'] as const
const AUDIT_FILTER_TABS = ['all', 'matched', 'unmatched', 'failed', 'issues', 'manual', 'automatic'] as const
export type MediaLibraryAuditTab = (typeof AUDIT_FILTER_TABS)[number]
const AUDIT_PAGE_SIZE_DEFAULT = 200

export interface MediaLibraryPanelRouteState {
  panel: MediaLibraryPanelView | null
  tab: MediaLibraryAuditTab
  q: string
  page: number
  size: number
}

export interface MediaLibraryAuditQueryState {
  tab: Ref<MediaLibraryAuditTab>
  searchInput: Ref<string>
  keyword: Ref<string>
  page: Ref<number>
  pageSize: Ref<number>
  routeRevision: Ref<number>
  routeTabRevision: Ref<number>
}

export interface MediaLibraryPanelRouteStore {
  readonly panelOpen: boolean
  readonly panelView: MediaLibraryPanelView
  openPanel: (view?: MediaLibraryPanelView) => void
  closePanel: () => void
  setPanelView: (view: MediaLibraryPanelView) => void
}

export function createMediaLibraryAuditQueryState(): MediaLibraryAuditQueryState {
  return {
    tab: ref<MediaLibraryAuditTab>('all'),
    searchInput: ref(''),
    keyword: ref(''),
    page: ref(1),
    pageSize: ref(AUDIT_PAGE_SIZE_DEFAULT),
    routeRevision: ref(0),
    routeTabRevision: ref(0),
  }
}

const AUDIT_QUERY_STATE_KEY: InjectionKey<MediaLibraryAuditQueryState> = Symbol('mediaLibraryAuditQueryState')

export function provideMediaLibraryAuditQueryState(state: MediaLibraryAuditQueryState): void {
  provide(AUDIT_QUERY_STATE_KEY, state)
}

export function useMediaLibraryAuditQueryState(): MediaLibraryAuditQueryState {
  return inject(AUDIT_QUERY_STATE_KEY, null) ?? createMediaLibraryAuditQueryState()
}

function readQueryString(query: LocationQuery, key: string): string | undefined {
  const raw = query[key]
  if (Array.isArray(raw)) {
    for (const value of raw) {
      if (typeof value === 'string')
        return value
    }
    return undefined
  }
  return typeof raw === 'string' ? raw : undefined
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw))
    return fallback
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function parsePanelRouteState(query: LocationQuery): MediaLibraryPanelRouteState {
  const rawPanel = readQueryString(query, 'panel')
  const panel = (PANEL_VIEWS as readonly string[]).includes(rawPanel ?? '')
    ? rawPanel as MediaLibraryPanelView
    : null
  if (!panel) {
    return {
      panel: null,
      tab: 'all',
      q: '',
      page: 1,
      size: AUDIT_PAGE_SIZE_DEFAULT,
    }
  }
  const rawTab = readQueryString(query, 'panelTab')
  const tab = rawTab === 'manual' || rawTab === 'automatic'
    ? 'issues'
    : (AUDIT_FILTER_TABS as readonly string[]).includes(rawTab ?? '')
        ? rawTab as MediaLibraryAuditTab
        : 'all'
  return {
    panel,
    tab,
    q: (readQueryString(query, 'panelQ') ?? '').trim(),
    page: parsePositiveInt(readQueryString(query, 'panelPage'), 1),
    size: parsePositiveInt(readQueryString(query, 'panelSize'), AUDIT_PAGE_SIZE_DEFAULT),
  }
}

function serializePanelRouteState(state: MediaLibraryPanelRouteState): LocationQueryRaw {
  if (!state.panel)
    return {}
  const query: LocationQueryRaw = { panel: state.panel }
  if (state.tab !== 'all')
    query.panelTab = state.tab
  const q = state.q.trim()
  if (q)
    query.panelQ = q
  if (state.page > 1)
    query.panelPage = String(state.page)
  if (state.size !== AUDIT_PAGE_SIZE_DEFAULT)
    query.panelSize = String(state.size)
  return query
}

function mergePanelRouteQuery(existing: LocationQuery, state: MediaLibraryPanelRouteState): LocationQueryRaw {
  const next: LocationQueryRaw = {}
  for (const [key, value] of Object.entries(existing)) {
    if ((PANEL_QUERY_KEYS as readonly string[]).includes(key))
      continue
    if (value !== undefined)
      next[key] = value
  }
  Object.assign(next, serializePanelRouteState(state))
  return next
}

function routePanelQueryMatches(query: LocationQuery, desired: LocationQueryRaw): boolean {
  for (const key of PANEL_QUERY_KEYS) {
    const hasKey = Object.prototype.hasOwnProperty.call(query, key)
    const want = desired[key]
    if (want === undefined) {
      if (hasKey)
        return false
      continue
    }
    if (!hasKey)
      return false
    const expected = String(want)
    const actual = query[key]
    if (Array.isArray(actual)) {
      if (actual.length !== 1 || actual[0] !== expected)
        return false
    }
    else if (actual !== expected) {
      return false
    }
  }
  return true
}

function buildDesiredRouteState(
  open: boolean,
  view: MediaLibraryPanelView,
  auditState: MediaLibraryAuditQueryState,
): MediaLibraryPanelRouteState {
  if (!open) {
    return {
      panel: null,
      tab: 'all',
      q: '',
      page: 1,
      size: AUDIT_PAGE_SIZE_DEFAULT,
    }
  }
  return {
    panel: view,
    tab: auditState.tab.value,
    q: auditState.keyword.value,
    page: auditState.page.value,
    size: auditState.pageSize.value,
  }
}

function resetAuditState(auditState: MediaLibraryAuditQueryState): void {
  if (auditState.tab.value !== 'all') {
    auditState.tab.value = 'all'
    auditState.routeTabRevision.value += 1
  }
  auditState.keyword.value = ''
  auditState.searchInput.value = ''
  auditState.page.value = 1
  auditState.pageSize.value = AUDIT_PAGE_SIZE_DEFAULT
}

/** 将影库面板开合、子视图与匹配记录筛选状态同步到当前路由查询参数。 */
export function useMediaLibraryPanelRoute(
  mediaLibrary: MediaLibraryPanelRouteStore,
  auditState: MediaLibraryAuditQueryState,
  onPanelBack?: () => void,
): void {
  const route = useRoute()
  const router = useRouter()
  let applyingRoute = false
  let syncingToRoute = false
  let syncQueued = false
  let panelPath: string | undefined
  let expectedNavigation: { path: string, hash: string, query: LocationQueryRaw } | undefined

  function applyRouteState(query: LocationQuery) {
    applyingRoute = true
    try {
      const parsed = parsePanelRouteState(query)
      if (parsed.panel) {
        if (!mediaLibrary.panelOpen) {
          mediaLibrary.openPanel(parsed.panel)
          panelPath = route.path
        }
        else {
          panelPath ??= route.path
          if (mediaLibrary.panelView !== parsed.panel)
            mediaLibrary.setPanelView(parsed.panel)
        }
      }
      else if (mediaLibrary.panelOpen) {
        if ((panelPath === undefined || panelPath === route.path) && mediaLibrary.panelView !== 'home' && onPanelBack) {
          onPanelBack()
        }
        else {
          mediaLibrary.closePanel()
          panelPath = undefined
        }
      }

      let auditChanged = false
      if (auditState.tab.value !== parsed.tab) {
        auditState.tab.value = parsed.tab
        auditState.routeTabRevision.value += 1
        auditChanged = true
      }
      if (auditState.keyword.value !== parsed.q) {
        auditState.keyword.value = parsed.q
        auditState.searchInput.value = parsed.q
        auditChanged = true
      }
      if (!parsed.panel && auditState.searchInput.value)
        auditState.searchInput.value = ''
      if (auditState.page.value !== parsed.page) {
        auditState.page.value = parsed.page
        auditChanged = true
      }
      if (auditState.pageSize.value !== parsed.size) {
        auditState.pageSize.value = parsed.size
        auditChanged = true
      }
      if (auditChanged && parsed.panel === 'results')
        auditState.routeRevision.value += 1
    }
    finally {
      applyingRoute = false
    }
  }

  function currentDesiredQuery(): LocationQueryRaw {
    return serializePanelRouteState(buildDesiredRouteState(
      mediaLibrary.panelOpen,
      mediaLibrary.panelView,
      auditState,
    ))
  }

  function syncStateToRoute() {
    syncQueued = false
    const desiredQuery = currentDesiredQuery()
    if (routePanelQueryMatches(route.query, desiredQuery))
      return
    const desired = buildDesiredRouteState(mediaLibrary.panelOpen, mediaLibrary.panelView, auditState)
    const nextQuery = mergePanelRouteQuery(route.query, desired)
    const location = { path: route.path, query: nextQuery, hash: route.hash }
    // 从影库打开的面板单独占用一条历史，关闭时回到原条目，避免重复列表或丢失已选版本。
    if (!desired.panel && (route.name === 'library' || route.name === 'library-film')
      && router.options.history.state.back === router.resolve(location).fullPath) {
      router.back()
      return
    }
    const shouldPush = desired.panel !== null && parsePanelRouteState(route.query).panel === null
    expectedNavigation = { path: location.path, hash: location.hash, query: desiredQuery }
    syncingToRoute = true
    let navigationSucceeded = false
    const navigation = shouldPush ? router.push(location) : router.replace(location)
    void navigation
      .then((failure) => {
        navigationSucceeded = !failure
      })
      .catch(() => {})
      .finally(() => {
        syncingToRoute = false
        expectedNavigation = undefined
        if ((navigationSucceeded || syncQueued)
          && (syncQueued || !routePanelQueryMatches(route.query, currentDesiredQuery()))) {
          scheduleStateSync()
        }
      })
  }

  function scheduleStateSync() {
    if (syncingToRoute) {
      syncQueued = true
      return
    }
    syncStateToRoute()
  }

  watch(
    () => mediaLibrary.panelOpen,
    (open) => {
      if (open)
        panelPath ??= route.path
      else
        panelPath = undefined
    },
  )

  // 关闭后不再监听筛选项，清空筛选不能在浏览器完成后退前再次触发导航。
  watch(
    () => mediaLibrary.panelOpen && [
      mediaLibrary.panelView,
      auditState.tab.value,
      auditState.keyword.value,
      auditState.page.value,
      auditState.pageSize.value,
    ] as const,
    () => {
      if (applyingRoute)
        return
      if (!mediaLibrary.panelOpen)
        resetAuditState(auditState)
      scheduleStateSync()
    },
  )

  watch(
    () => route.query,
    (query) => {
      if (expectedNavigation
        && route.path === expectedNavigation.path
        && route.hash === expectedNavigation.hash
        && routePanelQueryMatches(query, expectedNavigation.query)) {
        return
      }
      applyRouteState(query)
    },
    { flush: 'sync' },
  )

  applyRouteState(route.query)
}
