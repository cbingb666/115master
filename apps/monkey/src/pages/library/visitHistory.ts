import type { LocationQuery, RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { onScopeDispose, shallowRef } from 'vue'
import { trackHistoryPosition } from '@/app/historyPosition'

interface CardAnchor {
  film: string
  offset: number
}

export interface LibraryResultWindow {
  mode: DriveListMode
  size: number
  batch: number
}

export interface LibraryPosition {
  top: number
  viewportSize?: { width: number, height: number }
  anchor?: CardAnchor & { rail?: string }
  home?: { uid: string, picks: string[], recent: string[] }
  rails: Record<string, { left: number, anchor?: CardAnchor }>
  focus?: { film: string, rail?: string, play: boolean } | { control: string }
  results?: LibraryResultWindow
}

interface Visit {
  id: number
  key: string
  position?: LibraryPosition
}

interface Source {
  index: number
  visit: Visit
  path: string
}

interface Navigation {
  path: string
  visit?: Visit
  source?: Source
}

const listKeys = ['q', 'cat', 'genre', 'tag', 'refine', 'sort', 'view', 'profileFrom', 'seriesFor', 'searchFrom'] as const

export function libraryNavigationCategory(query: LocationQuery) {
  if (query.q || query.profileFrom || query.searchFrom)
    return
  if (query.view)
    return query.view === 'favorites' ? 'favorites' : undefined
  if (typeof query.cat === 'string' && ['movie', 'tv', 'anime', 'jav'].includes(query.cat))
    return query.cat
  if (!query.genre && !query.tag && !query.refine)
    return 'all'
}

function listQuery(query: LocationQuery) {
  return Object.fromEntries(listKeys.flatMap(key => typeof query[key] === 'string' ? [[key, query[key]]] : []))
}

export function libraryVisitKey(route: Pick<RouteLocationNormalizedLoaded, 'path' | 'name' | 'query'>) {
  return JSON.stringify([route.path, route.name === 'library' ? listQuery(route.query) : [route.query.from, route.query.file]])
}

const sessions = new WeakMap<Router, ReturnType<typeof createLibraryVisitHistory>>()

export function libraryVisitHistory(router: Router) {
  return sessions.get(router)
}

export function createLibraryVisitHistory(router: Router) {
  const history = router.options.history
  const startupPath = history.location
  const records: Array<Navigation | undefined> = []
  const active = shallowRef<Visit>()
  let cursor = 0
  let nextId = 0
  let capture: (() => LibraryPosition | undefined) | undefined
  const categoryQueries = new Map<string, LocationQuery>()
  let latestList: { visit: Visit, query: LocationQuery, source?: Source } | undefined
  const marker = '115masterLibraryPosition'
  const { position, restore } = trackHistoryPosition(history, marker, records, () => cursor)

  function enter(to: RouteLocationNormalizedLoaded, from?: RouteLocationNormalizedLoaded) {
    const target = position()
    // 浏览器直接改 hash 时，Vue Router 补的历史记录没有影库访问标记。
    if (history.state[marker] === undefined && (to.name === 'library' || to.name === 'library-film'))
      history.replace(to.fullPath, { [marker]: target })
    const previous = records[cursor]
    const travelled = target !== cursor && records[target]?.path === to.fullPath
    let record = travelled ? records[target] : undefined
    if (!record) {
      record = { path: to.fullPath }
      const leaving = previous?.visit ? { index: cursor, visit: previous.visit, path: previous.path } : undefined
      if (to.name === 'library' || to.name === 'library-film') {
        const key = libraryVisitKey(to)
        const sidebar = !records[target] && history.state.librarySidebar === true && to.name === 'library' ? latestList : undefined
        record.visit = previous?.visit?.key === key
          ? previous.visit
          : { id: ++nextId, key, position: sidebar?.visit.key === key ? sidebar.visit.position : undefined }
        if (to.name === 'library-film') {
          record.source = to.query.from === leaving?.path && from?.name === 'library'
            ? leaving
            : previous?.source?.path === to.query.from && from?.name === 'library-film' ? previous?.source : undefined
        }
        else if (to.query.searchFrom && to.query.q) {
          record.source = leaving?.path === to.query.searchFrom
            ? leaving
            : previous?.source?.path === to.query.searchFrom ? previous.source : sidebar?.source
        }
        else if (to.query.profileFrom) {
          record.source = (from?.name === 'library-film' || from?.name === 'library') && to.query.profileFrom === leaving?.path
            ? leaving
            : previous?.source?.path === to.query.profileFrom ? previous?.source : sidebar?.source
        }
        else if (to.query.view) {
          record.source = sidebar?.source
          if (from?.name === 'library') {
            if (!from.query.view)
              record.source = leaving
            else if (from.query.view === to.query.view)
              record.source = previous?.source
          }
        }
      }
      else if (to.name === 'video') {
        record.source = from?.name === 'video' ? previous?.source : history.state.libraryPlayback === true ? leaving : undefined
      }
      else if (to.name === 'drive' && to.query.from === 'library') {
        record.source = to.query.return === leaving?.path && from?.name === 'library-film'
          ? leaving
          : from?.name === 'drive' && to.query.return === previous?.source?.path ? previous?.source : undefined
      }
    }
    // afterEach 此时已确认导航，页面还保留这次访问的 DOM。
    if (active.value && active.value !== record.visit) {
      const snapshot = capture?.()
      if (snapshot)
        active.value.position = snapshot
    }
    if (to.name === 'library' && record.visit) {
      const query = listQuery(to.query)
      latestList = { visit: record.visit, query, source: record.source }
      const category = libraryNavigationCategory(query)
      if (category)
        categoryQueries.set(category, query)
    }
    records[target] = record
    cursor = target
    active.value = record.visit
  }

  function attach(read: () => LibraryPosition | undefined) {
    capture = read
    onScopeDispose(() => {
      if (capture === read)
        capture = undefined
    })
  }

  function backToSource(path?: string) {
    const source = records[cursor]?.source
    if (!source || (path !== undefined && source.path !== path)
      || source.index >= cursor || records[source.index]?.visit !== source.visit) {
      return false
    }
    router.go(source.index - cursor)
    return true
  }

  function sidebarTarget(showResults: boolean) {
    const outsideLibrary = !active.value
    return {
      name: 'library' as const,
      query: {
        ...(outsideLibrary ? latestList?.query : undefined),
        ...(showResults ? { panel: 'results', panelTab: 'issues' } : undefined),
      },
      state: { librarySidebar: outsideLibrary },
    }
  }

  function discardAccountVisits() {
    records.fill(undefined)
    latestList = undefined
    active.value = undefined
    enter(router.currentRoute.value)
    categoryQueries.clear()
  }

  enter(router.currentRoute.value)
  const remove = router.afterEach((to, from, failure) => {
    if (!failure && history.location === to.fullPath)
      enter(to, from)
  })
  const isStartupEntry = (path: string) => cursor === 0 && path === startupPath
  const session = { active, categoryQuery: (category: string) => categoryQueries.get(category), attach, backToSource, sidebarTarget, discardAccountVisits, isStartupEntry }
  sessions.set(router, session)
  onScopeDispose(() => {
    remove()
    restore()
    sessions.delete(router)
  })
  return session
}
