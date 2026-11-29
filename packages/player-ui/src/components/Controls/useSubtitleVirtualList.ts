import type { Range } from '@tanstack/vue-virtual'
import type { ComponentPublicInstance, Ref } from 'vue'
import { defaultRangeExtractor, observeElementRect, useVirtualizer } from '@tanstack/vue-virtual'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, shallowRef, watch } from 'vue'

/** 虚拟列表与实际滚动容器之间可能还有搜索状态或其他内容。 */
export function useSubtitleVirtualList<T>(items: Ref<readonly T[]>, scroll: Ref<HTMLElement | null | undefined>, track: Ref<HTMLElement | null | undefined>, key: (item: T) => string) {
  const margin = shallowRef(0)
  const focused = shallowRef<number>()
  let movingFocus = false
  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
    count: items.value.length,
    getScrollElement: () => scroll.value ?? null,
    getItemKey: index => key(items.value[index]!),
    estimateSize: () => 68,
    measureElement: element => element.offsetHeight || 68,
    useAnimationFrameWithResizeObserver: true,
    observeElementRect: (instance, callback) => observeElementRect(instance, (rect) => {
      if (rect.height)
        callback(rect)
    }),
    overscan: 5,
    scrollMargin: margin.value,
    rangeExtractor: (range: Range) => {
      const visible = defaultRangeExtractor(range)
      const index = focused.value
      return index !== undefined && index < items.value.length && !visible.includes(index)
        ? [...visible, index].sort((a, b) => a - b)
        : visible
    },
  })))
  function updateMargin() {
    if (!track.value || !scroll.value)
      return
    function offsetTop(element: HTMLElement) {
      let top = 0
      for (let current: HTMLElement | null = element; current; current = current.offsetParent as HTMLElement | null)
        top += current.offsetTop
      return top
    }
    margin.value = offsetTop(track.value) - offsetTop(scroll.value) - scroll.value.clientTop
  }
  watch([scroll, track], () => void nextTick(updateMargin), { flush: 'post' })
  useResizeObserver(scroll, updateMargin)
  function measure(element: Element | ComponentPublicInstance | null) {
    if (element instanceof HTMLElement)
      virtualizer.value.measureElement(element)
  }
  function onFocusIn(event: FocusEvent) {
    const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('li[data-index]')
    focused.value = row ? Number(row.dataset.index) : undefined
  }
  function onFocusOut(event: FocusEvent) {
    if (!movingFocus && !track.value?.contains(event.relatedTarget as Node | null))
      focused.value = undefined
  }
  async function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey)
      return
    const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('li[data-index]')
    if (!row)
      return
    const buttons = [...row.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    if (event.target !== (event.shiftKey ? buttons[0] : buttons[buttons.length - 1]))
      return
    const index = Number(row.dataset.index) + (event.shiftKey ? -1 : 1)
    if (index < 0 || index >= items.value.length)
      return
    event.preventDefault()
    movingFocus = true
    focused.value = index
    virtualizer.value.scrollToIndex(index, { align: 'auto', behavior: 'auto' })
    await nextTick()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const next = track.value?.querySelector<HTMLElement>(`li[data-index="${index}"]`)
    const actions = [...next?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []]
    ;(event.shiftKey ? actions[actions.length - 1] : actions[0])?.focus({ preventScroll: true })
    movingFocus = false
  }
  return { virtualizer, margin, focused, measure, updateMargin, onFocusIn, onFocusOut, onKeydown }
}
