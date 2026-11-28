import type { MaybeComputedElementRef } from '@vueuse/core'
import { unrefElement, useResizeObserver } from '@vueuse/core'
import { nextTick, onMounted, shallowRef, watch } from 'vue'

/** 测量脱离滚动流的固定头部高度；失活隐藏期间保留上次测量值，避免历史返回跳动。 */
export function useFixedHeaderHeight(
  target: MaybeComputedElementRef,
  active: () => boolean,
) {
  const height = shallowRef<number>()

  function read(entries?: readonly ResizeObserverEntry[]) {
    if (!active())
      return
    const blockSize = entries?.[0]?.borderBoxSize?.[0]?.blockSize
    const element = unrefElement(target)
    const next = blockSize && blockSize > 0
      ? blockSize
      : element instanceof HTMLElement
        ? element.offsetHeight
        : 0
    if (next > 0)
      height.value = next
  }

  onMounted(() => read())
  useResizeObserver(target, read, { box: 'border-box' })
  watch(active, (isActive) => {
    if (isActive)
      void nextTick(() => read())
  })

  return height
}
