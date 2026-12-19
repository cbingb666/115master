import type { DriveEntry } from '@/app/driveHistory'
import { useEventListener } from '@vueuse/core'
import { nextTick, watch } from 'vue'

export interface UseRestoreDriveScrollOptions {
  entry: () => DriveEntry | undefined
  active: () => boolean
  ready: () => boolean
  scroll: () => HTMLElement | undefined
  disabled?: () => boolean
}

export function useRestoreDriveScroll(options: UseRestoreDriveScrollOptions) {
  let done = false
  let pending = false

  function consume() {
    const entry = options.entry()
    if (!entry)
      return undefined
    const top = entry.restoreScrollTop
    entry.restoreScrollTop = undefined
    return top
  }

  useEventListener(() => options.scroll(), ['wheel', 'pointerdown', 'touchmove'], () => {
    done = true
    consume()
  }, { passive: true })

  watch(
    () => [options.active(), options.ready(), options.disabled?.() ?? false, options.scroll()] as const,
    async ([active, ready, disabled, el]) => {
      if (done || pending)
        return
      if (disabled) {
        done = true
        consume()
        return
      }
      if (!active || !ready || !el)
        return
      const target = options.entry()?.restoreScrollTop
      if (!target || target <= 0) {
        done = true
        return
      }
      pending = true
      try {
        await nextTick()
        await nextTick()
        if (done || !options.active() || options.disabled?.() || options.scroll() !== el)
          return
        const top = consume()
        done = true
        if (!top || top <= 0 || el.scrollTop !== 0)
          return
        el.scrollTop = top
      }
      finally {
        pending = false
      }
    },
    { immediate: true, flush: 'post' },
  )
}
