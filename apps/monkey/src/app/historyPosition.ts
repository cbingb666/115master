import type { RouterHistory } from 'vue-router'

/** 为真实 history entry 标记位置，push 时裁剪当前会话的前进分支。 */
export function trackHistoryPosition(history: RouterHistory, marker: string, records: unknown[], fallback = () => 0) {
  const push = history.push
  const replace = history.replace

  function position(): number {
    const value = history.state[marker]
    return typeof value === 'number' ? value : fallback()
  }

  replace.call(history, history.location, { ...history.state, [marker]: 0 })
  const pushing: typeof push = (to, data) => {
    const target = position() + 1
    records.splice(target)
    push.call(history, to, { ...data, [marker]: target })
  }
  const replacing: typeof replace = (to, data) => {
    replace.call(history, to, { ...data, [marker]: position() })
  }
  history.push = pushing
  history.replace = replacing

  function restore() {
    if (history.push === pushing)
      history.push = push
    if (history.replace === replacing)
      history.replace = replace
  }

  return { position, restore }
}
