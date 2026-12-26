import type { Ref } from 'vue'
import { onBeforeUnmount, ref, watch } from 'vue'

type VisibilityListener = (entry: IntersectionObserverEntry) => void

const listeners = new Map<Element, VisibilityListener>()
let observer: IntersectionObserver | undefined

function getObserver() {
  if (typeof IntersectionObserver === 'undefined')
    return undefined

  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries)
      listeners.get(entry.target)?.(entry)
  }, { threshold: [0, Number.EPSILON] })

  return observer
}

function release(element: Element) {
  observer?.unobserve(element)
  listeners.delete(element)

  if (listeners.size === 0) {
    observer?.disconnect()
    observer = undefined
  }
}

/**
 * 使用单个 IntersectionObserver 跟踪所有调用方，避免长列表为每一项创建 observer。
 * 需要实际可见面积时，缺少 IntersectionObserver 按不可见处理。
 */
export function useViewportVisibility(target: Ref<HTMLElement | undefined>, requireArea = false) {
  const visible = ref(!requireArea && typeof IntersectionObserver === 'undefined')
  let observed: HTMLElement | undefined

  function observe(element: HTMLElement | undefined) {
    if (observed === element)
      return

    if (observed)
      release(observed)

    observed = element
    if (!element)
      return

    const sharedObserver = getObserver()
    if (!sharedObserver) {
      visible.value = !requireArea
      return
    }

    visible.value = false
    listeners.set(element, (entry) => {
      visible.value = entry.isIntersecting && (!requireArea || entry.intersectionRatio > 0)
    })
    sharedObserver.observe(element)
  }

  watch(target, observe, { flush: 'post', immediate: true })
  onBeforeUnmount(() => {
    if (observed)
      release(observed)
  })

  return visible
}
