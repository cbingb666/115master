import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { HistoryNav, NavEntry } from './types'
import { computed, shallowRef } from 'vue'

export interface QueryNavReturn extends HistoryNav {
  dispose: () => void
}

export interface QueryNavOptions {
  defaultCid: string
  onExit?: () => void
}

function key(route: RouteLocationNormalizedLoaded) {
  return JSON.stringify([route.path, Object.entries(route.query)
    .filter(([name]) => name !== '_modal')
    .sort(([a], [b]) => a.localeCompare(b))])
}

/** 弹窗的每次目录访问对应真实 history entry，后退只恢复原页面。 */
export function useQueryNav(router: Router, options: QueryNavOptions): QueryNavReturn {
  let serial = 0
  function create(cid: string): NavEntry {
    return { id: ++serial, cid: shallowRef(cid), area: shallowRef(''), active: shallowRef(false), refresh: shallowRef(0) }
  }
  const initial = create(options.defaultCid)
  initial.active.value = true
  const entries = shallowRef([initial])
  const current = shallowRef<NavEntry | undefined>(initial)
  const cursor = shallowRef(0)
  const records: { route: RouteLocationNormalizedLoaded, entry: NavEntry }[] = []
  const history = router.options.history
  const marker = '115masterFileBrowserPosition'
  const path = router.currentRoute.value.path
  const push = history.push
  const replace = history.replace
  let opening = true
  let disposed = false
  let exited = false
  let restored = false

  function position() {
    const value = history.state[marker]
    return typeof value === 'number' ? value : 0
  }
  replace.call(history, history.location, { ...history.state, [marker]: 0 })
  const pushing: typeof history.push = (to, data) => {
    const target = position() + 1
    records.splice(target)
    push.call(history, to, { ...data, [marker]: target })
  }
  const replacing: typeof history.replace = (to, data) => {
    replace.call(history, to, { ...data, [marker]: position() })
  }
  history.push = pushing
  history.replace = replacing

  function exit() {
    if (exited || disposed)
      return
    exited = true
    if (current.value)
      current.value.active.value = false
    current.value = undefined
    options.onExit?.()
  }

  function enter(route: RouteLocationNormalizedLoaded) {
    if (disposed || exited)
      return
    const target = position()
    const cid = route.query.fb_cid
    if (target <= 0 || route.path !== path || typeof cid !== 'string') {
      exit()
      return
    }
    const previous = current.value
    const record = records[target]
    const travelling = target !== cursor.value && record !== undefined
    const overlay = previous && records[cursor.value]
      && key(records[cursor.value]!.route) === key(route)
      && JSON.stringify(records[cursor.value]!.route.query._modal) !== JSON.stringify(route.query._modal)
    const entry = record?.entry.cid.value === cid
      ? record.entry
      : opening && records.length === 0 && cid === initial.cid.value
        ? initial
        : previous?.cid.value === cid && (target === cursor.value || overlay)
          ? previous
          : create(cid)
    if (previous && previous !== entry)
      previous.active.value = false
    records[target] = { route, entry }
    current.value = entry
    entry.active.value = true
    if (travelling && target > cursor.value && previous !== entry)
      entry.refresh.value++
    cursor.value = target
    entries.value = [...new Set(records.flatMap(record => record ? [record.entry] : []))]
  }

  const remove = router.afterEach((to, _from, failure) => {
    if (!failure && history.location === to.fullPath)
      enter(to)
  })

  function restore() {
    if (restored)
      return
    restored = true
    remove()
    if (history.push === pushing)
      history.push = push
    if (history.replace === replacing)
      history.replace = replace
    const route = router.currentRoute.value
    if (route.path === path && typeof route.query.fb_cid === 'string' && position() > 0)
      router.go(-position())
  }

  const opened = router.push({ query: { ...router.currentRoute.value.query, fb_cid: options.defaultCid }, force: true })
    .then((failure) => {
      opening = false
      if (failure)
        exit()
      if (disposed)
        restore()
    }, () => {
      opening = false
      exit()
      if (disposed)
        restore()
    })

  const cid = computed(() => current.value?.cid.value ?? options.defaultCid)
  const area = computed(() => '')
  const canBack = computed(() => current.value !== undefined && cursor.value > 0)
  const canForward = computed(() => current.value !== undefined && cursor.value < records.length - 1)

  function navigate(target: string) {
    if (!disposed && !exited)
      void router.push({ query: { ...router.currentRoute.value.query, fb_cid: target }, force: true })
  }

  function pushEntry(target: string) {
    if (opening)
      void opened.then(() => navigate(target))
    else
      navigate(target)
  }

  function back() {
    if (canBack.value)
      router.back()
  }

  function forward() {
    if (canForward.value)
      router.forward()
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    entries.value.forEach(entry => entry.active.value = false)
    current.value = undefined
    if (!opening)
      restore()
  }

  function returnTo(target: string) {
    if (disposed || exited || target === cid.value)
      return
    if (opening) {
      void opened.then(() => returnTo(target))
      return
    }
    for (let index = cursor.value - 1; index > 0; index--) {
      const record = records[index]
      if (record?.entry.cid.value === target
        && JSON.stringify(record.route.query._modal) === JSON.stringify(router.currentRoute.value.query._modal)) {
        router.go(index - cursor.value)
        return
      }
    }
    navigate(target)
  }

  return { cid, area, entries, current, push: pushEntry, returnTo, back, forward, canBack, canForward, dispose }
}
