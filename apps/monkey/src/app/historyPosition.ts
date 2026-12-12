import type { RouterHistory } from 'vue-router'

interface Tracker {
  marker: string
  records: unknown[]
  position: () => number
}

/** 同一个 history 只安装一层代理，各调用者可按任意顺序卸载。 */
const tracked = new WeakMap<RouterHistory, ReturnType<typeof install>>()

function install(history: RouterHistory) {
  const trackers = new Set<Tracker>()
  const push = history.push
  const replace = history.replace
  const pushing: typeof push = (to, data) => {
    const next = { ...data }
    for (const tracker of trackers) {
      const target = tracker.position() + 1
      tracker.records.splice(target)
      next[tracker.marker] = target
    }
    push.call(history, to, next)
  }
  const replacing: typeof replace = (to, data) => {
    const next = { ...data }
    for (const tracker of trackers)
      next[tracker.marker] = tracker.position()
    replace.call(history, to, next)
  }
  history.push = pushing
  history.replace = replacing

  function remove(tracker: Tracker) {
    if (!trackers.delete(tracker) || trackers.size)
      return
    if (history.push === pushing)
      history.push = push
    if (history.replace === replacing)
      history.replace = replace
    tracked.delete(history)
  }

  return { trackers, remove }
}

/** 为真实 history entry 标记位置，push 时裁剪当前会话的前进分支。 */
export function trackHistoryPosition(history: RouterHistory, marker: string, records: unknown[], fallback = () => 0) {
  function position(): number {
    const value = history.state[marker]
    return typeof value === 'number' ? value : fallback()
  }

  history.replace(history.location, { ...history.state, [marker]: 0 })
  const state = tracked.get(history) ?? install(history)
  tracked.set(history, state)
  const tracker = { marker, records, position }
  state.trackers.add(tracker)
  return { position, restore: () => state.remove(tracker) }
}
