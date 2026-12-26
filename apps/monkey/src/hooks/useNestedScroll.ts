import { nextTick, watch } from 'vue'

/** 同一个滚动容器切换子页时，只保留当前路径上各级父页的位置。 */
export function useNestedScroll(
  depth: () => number,
  container: () => HTMLElement | null | undefined,
  ready: () => boolean = () => true,
) {
  const positions: number[] = []
  let pending: number | undefined

  watch(depth, (next, previous) => {
    if (next > previous)
      positions[previous] = container()?.scrollTop ?? 0
    pending = positions[next] ?? 0
    positions.length = next
  })

  watch([depth, ready], async ([level, loaded]) => {
    if (!loaded || pending === undefined)
      return
    // 影库横排挂载后才测量翻页按钮，此时滚动区域可能还没有撑开。
    await nextTick()
    if (level !== depth() || !ready() || pending === undefined)
      return
    const element = container()
    if (element)
      element.scrollTop = pending
    pending = undefined
  }, { flush: 'post' })
}
