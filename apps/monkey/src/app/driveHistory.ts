import type { InjectionKey, ShallowRef } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import { computed, onScopeDispose, shallowRef } from 'vue'

export interface DriveEntry {
  id: number
  route: ShallowRef<RouteLocationNormalizedLoaded>
  active: ShallowRef<boolean>
  refresh: ShallowRef<number>
}

function key(route: RouteLocationNormalizedLoaded) {
  return JSON.stringify([route.path, Object.entries(route.query)
    .filter(([name]) => name !== '_modal' && name !== 'fb_cid')
    .sort(([a], [b]) => a.localeCompare(b))])
}

/** 浏览历史拥有页面会话；弹窗历史共享底层会话，后退不发布数据更新。 */
export function createDriveHistory(router: Router) {
  const entries = shallowRef<DriveEntry[]>([])
  const current = shallowRef<DriveEntry>()
  const records: { route: RouteLocationNormalizedLoaded, entry?: DriveEntry }[] = []
  const cursor = shallowRef(0)
  let serial = 0
  const history = router.options.history
  const marker = '115masterDrivePosition'
  const push = history.push
  const replace = history.replace
  function position() {
    const value = history.state[marker]
    return typeof value === 'number' ? value : cursor.value
  }
  // 每个真实 history entry 带自己的位置；被取消的导航不能覆盖另一场 pop。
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

  function enter(route: RouteLocationNormalizedLoaded) {
    const target = position()
    const previous = current.value
    const record = records[target]
    const travelling = target !== cursor.value && record !== undefined
    const retained = record?.entry && key(record.entry.route.value) === key(route)
      ? record.entry
      : previous && (key(previous.route.value) === key(route)
        || (target === cursor.value && previous.route.value.path === route.path && records.filter(record => record.entry === previous).length === 1))
        ? previous
        : undefined
    const entry = route.name === 'drive'
      ? retained ?? { id: ++serial, route: shallowRef(route), active: shallowRef(false), refresh: shallowRef(0) }
      : undefined
    records[target] = { route, entry }
    if (previous !== entry && previous)
      previous.active.value = false
    current.value = entry
    if (entry) {
      entry.active.value = true
      if (!travelling)
        entry.route.value = route
      if (travelling && target > cursor.value && previous !== entry)
        entry.refresh.value++
    }
    cursor.value = target
    entries.value = [...new Set(records.flatMap(record => record.entry ? [record.entry] : []))]
  }

  enter(router.currentRoute.value)
  const remove = router.afterEach((to, _from, failure) => {
    if (!failure && history.location === to.fullPath)
      enter(to)
  })
  onScopeDispose(() => {
    remove()
    if (history.push === pushing)
      history.push = push
    if (history.replace === replacing)
      history.replace = replace
    entries.value.forEach(entry => entry.active.value = false)
  })

  const previous = computed(() => records.slice(0, cursor.value).reduce((found, record, index) => record.entry && record.entry !== current.value && !record.route.query._modal && !record.route.query.fb_cid ? index : found, -1))
  const canBack = computed(() => previous.value >= 0)

  function back() {
    const index = previous.value
    if (index < 0)
      return false
    router.go(index - cursor.value)
    return true
  }

  return { entries, current, canBack, back }
}

export type DriveHistory = ReturnType<typeof createDriveHistory>
export const driveHistoryKey: InjectionKey<DriveHistory> = Symbol('driveHistory')
