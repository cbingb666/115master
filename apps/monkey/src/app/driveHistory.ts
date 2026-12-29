import type { InjectionKey, ShallowRef } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { FileAnchor } from '@/components/FileList/anchor'
import { computed, onScopeDispose, shallowRef } from 'vue'
import { trackHistoryPosition } from './historyPosition'
import { isSpaceRoute } from './routes'

export const MAX_ACTIVE_DRIVE_ENTRIES = 4
export const MAX_BACKGROUND_DRIVE_ENTRIES = 2

export interface DriveEntry {
  id: number
  route: ShallowRef<RouteLocationNormalizedLoaded>
  active: ShallowRef<boolean>
  refresh: ShallowRef<number>
  restoreScrollTop?: number
  anchor?: FileAnchor
  strips?: Map<string, number>
}

export interface CreateDriveHistoryOptions {
  maxActive?: number
  maxBackground?: number
}

interface HistoryRecord {
  route: RouteLocationNormalizedLoaded
  visitId?: number
  scrollTop: number
  anchor?: FileAnchor
  strips?: Map<string, number>
  entry?: DriveEntry
}

function key(route: RouteLocationNormalizedLoaded) {
  return JSON.stringify([route.path, Object.entries(route.query)
    .filter(([name]) => name !== '_modal' && name !== 'fb_cid')
    .sort(([a], [b]) => a.localeCompare(b))])
}

/** 浏览历史拥有页面会话；弹窗历史共享底层会话，后退不发布数据更新。 */
export function createDriveHistory(router: Router, options: CreateDriveHistoryOptions = {}) {
  const maxActive = Math.max(1, options.maxActive ?? MAX_ACTIVE_DRIVE_ENTRIES)
  const maxBackground = Math.max(0, options.maxBackground ?? MAX_BACKGROUND_DRIVE_ENTRIES)
  const entries = shallowRef<DriveEntry[]>([])
  const current = shallowRef<DriveEntry>()
  const records: HistoryRecord[] = []
  const lru = new Set<DriveEntry>()
  const cursor = shallowRef(0)
  let serial = 0
  let visitSerial = 0
  const history = router.options.history
  const { position, restore } = trackHistoryPosition(history, '115masterDrivePosition', records, () => cursor.value)

  function touch(entry: DriveEntry) {
    lru.delete(entry)
    lru.add(entry)
  }

  function evict(entry: DriveEntry) {
    entry.active.value = false
    lru.delete(entry)
    for (const record of records) {
      if (record.entry !== entry)
        continue
      if (entry.restoreScrollTop && entry.restoreScrollTop > 0 && record.scrollTop === 0)
        record.scrollTop = entry.restoreScrollTop
      record.anchor = entry.anchor
      record.strips = entry.strips
      record.entry = undefined
    }
  }

  function reconcileLru() {
    const live = new Set(records.flatMap(record => record.entry ? [record.entry] : []))
    for (const entry of [...lru]) {
      if (!live.has(entry)) {
        entry.active.value = false
        lru.delete(entry)
      }
    }
  }

  function evictSupersededRoute(activeEntry: DriveEntry, route: RouteLocationNormalizedLoaded) {
    const targetKey = key(route)
    for (const entry of [...lru]) {
      if (entry !== activeEntry && key(entry.route.value) === targetKey)
        evict(entry)
    }
  }

  function prune(limit: number) {
    while (lru.size > limit) {
      let victim: DriveEntry | undefined
      for (const entry of lru) {
        if (entry !== current.value) {
          victim = entry
          break
        }
      }
      if (!victim)
        break
      evict(victim)
    }
  }

  function syncEntries() {
    entries.value = [...new Set(records.flatMap(record => record.entry ? [record.entry] : []))]
  }

  function saveScroll(entry: DriveEntry, scrollTop: number) {
    const normalized = Number.isFinite(scrollTop) && scrollTop > 0 ? scrollTop : 0
    for (const record of records) {
      if (record.entry === entry)
        record.scrollTop = normalized
    }
  }

  function enter(route: RouteLocationNormalizedLoaded) {
    const target = position()
    const previous = current.value
    const record = records[target]
    const travelling = target !== cursor.value && record !== undefined
    const sameVisit = !travelling || (record.visitId !== undefined && record.visitId === records[cursor.value]?.visitId)
    const retained = record?.entry && key(record.entry.route.value) === key(route)
      ? record.entry
      : sameVisit && previous && (key(previous.route.value) === key(route)
        || (target === cursor.value && previous.route.value.path === route.path && records.filter(record => record.entry === previous).length === 1))
        ? previous
        : undefined
    const visitId = route.name === 'drive'
      ? retained
        ? (record?.visitId ?? records[cursor.value]?.visitId ?? ++visitSerial)
        : travelling && record?.visitId !== undefined
          ? record.visitId
          : ++visitSerial
      : undefined
    const restoreScrollTop = !retained && travelling && record && record.scrollTop > 0
      ? record.scrollTop
      : undefined
    const entry = route.name === 'drive'
      ? retained ?? {
        id: ++serial,
        route: shallowRef(route),
        active: shallowRef(false),
        refresh: shallowRef(0),
        restoreScrollTop,
        anchor: travelling ? record.anchor : undefined,
        strips: travelling ? record.strips : undefined,
      }
      : undefined
    if (previous !== entry && previous)
      previous.active.value = false
    const scrollTop = travelling && record
      ? record.scrollTop
      : retained
        ? records[cursor.value]?.scrollTop ?? 0
        : 0
    records[target] = { route, visitId, scrollTop, entry }
    current.value = entry
    if (entry) {
      entry.active.value = true
      if (!travelling)
        entry.route.value = route
      const favorite = 'area' in route.params && route.params.area === 'star'
      if (travelling && retained && target > cursor.value && previous !== entry && !favorite)
        entry.refresh.value++
      touch(entry)
      evictSupersededRoute(entry, route)
    }
    cursor.value = target
    reconcileLru()
    prune(isSpaceRoute(route.name) ? maxActive : maxBackground)
    syncEntries()
  }

  enter(router.currentRoute.value)
  const remove = router.afterEach((to, _from, failure) => {
    if (!failure && history.location === to.fullPath)
      enter(to)
  })
  onScopeDispose(() => {
    remove()
    restore()
    entries.value.forEach(entry => entry.active.value = false)
    lru.clear()
    records.length = 0
    entries.value = []
    current.value = undefined
  })

  const previous = computed(() => {
    void entries.value
    const activeVisitId = records[cursor.value]?.visitId
    return records.slice(0, cursor.value).reduce((found, record, index) => (
      record.visitId !== undefined
      && record.visitId !== activeVisitId
      && !record.route.query._modal
      && !record.route.query.fb_cid
        ? index
        : found
    ), -1)
  })
  const canBack = computed(() => previous.value >= 0)

  function discardAccountVisits() {
    const active = current.value
    const route = active?.route.value
    const keep = route?.name === 'drive' && route.params.area === 'recent' ? active : undefined
    for (const record of records) {
      if (!keep || record.entry !== keep) {
        if (record.entry)
          record.entry.active.value = false
        record.entry = undefined
        record.visitId = undefined
        record.scrollTop = 0
        record.anchor = undefined
        record.strips = undefined
      }
    }
    lru.clear()
    if (keep)
      lru.add(keep)
    if (active && !keep) {
      active.active.value = false
      current.value = undefined
      enter(router.currentRoute.value)
    }
    else {
      entries.value = keep ? [keep] : []
    }
  }

  function back() {
    const index = previous.value
    if (index < 0)
      return false
    router.go(index - cursor.value)
    return true
  }

  /** 删除后父目录会带定位参数重新打开，后退时也不能复用删除前的列表。 */
  function discardDirectory(cid: string) {
    for (const entry of entries.value) {
      const { path } = entry.route.value
      if (!entry.active.value && (path === `/drive/${cid}` || (cid === '0' && path === '/drive')))
        evict(entry)
    }
    syncEntries()
  }

  function backToDirectory(cid: string) {
    for (let index = cursor.value - 1; index >= 0; index--) {
      const record = records[index]
      if (record?.visitId === undefined)
        continue
      const { path, query } = record.route
      if (path !== `/drive/${cid}` && !(cid === '0' && path === '/drive'))
        continue
      if (Object.keys(query).some(key => key !== 'page'))
        continue
      router.go(index - cursor.value)
      return true
    }
    return false
  }

  return { entries, current, canBack, back, backToDirectory, discardDirectory, saveScroll, discardAccountVisits }
}

export type DriveHistory = ReturnType<typeof createDriveHistory>
export const driveHistoryKey: InjectionKey<DriveHistory> = Symbol('driveHistory')
