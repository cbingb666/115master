import type { Ref } from 'vue'
import { watch } from 'vue'

export interface DragScrollOptions {
  threshold?: number
  suppressClickMs?: number
  ignoreInteractive?: boolean
  enabled?: () => boolean
}

const BASE_IGNORE_SELECTOR = 'input, select, textarea, [contenteditable="true"], [data-no-drag-scroll]'
const INTERACTIVE_SELECTOR = `button, a, ${BASE_IGNORE_SELECTOR}`

export function useDragScroll(target: Ref<HTMLElement | null | undefined>, options: DragScrollOptions = {}) {
  const threshold = options.threshold ?? 4
  const suppressClickMs = options.suppressClickMs ?? 140
  const ignoreSelector = options.ignoreInteractive === false ? BASE_IGNORE_SELECTOR : INTERACTIVE_SELECTOR
  const isEnabled = (): boolean => options.enabled ? options.enabled() : true

  watch(
    [target, isEnabled],
    ([el, active], _, onCleanup) => {
      if (!el || !active)
        return
      const root = el

      let pressed = false
      let dragging = false
      let pointerId: number | null = null
      let startX = 0
      let startScroll = 0
      let suppressClickUntil = 0

      function onLostPointerCapture(event: PointerEvent) {
        if (event.target === root)
          finish()
      }

      function finish() {
        if (!pressed)
          return
        const wasDragging = dragging
        const id = pointerId
        pressed = false
        dragging = false
        pointerId = null
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
        root.removeEventListener('lostpointercapture', onLostPointerCapture)
        root.classList.remove('is-dragging')
        document.body.classList.remove('is-drag-scrolling')
        if (id !== null) {
          try {
            if (root.hasPointerCapture?.(id))
              root.releasePointerCapture(id)
          }
          catch {}
        }
        if (wasDragging)
          suppressClickUntil = performance.now() + suppressClickMs
      }

      function onPointerMove(event: PointerEvent) {
        if (!pressed || event.pointerId !== pointerId)
          return
        const dx = event.clientX - startX
        if (!dragging) {
          if (Math.abs(dx) < threshold)
            return
          dragging = true
          try {
            root.setPointerCapture?.(event.pointerId)
          }
          catch {}
          root.addEventListener('lostpointercapture', onLostPointerCapture)
          root.classList.add('is-dragging')
          document.body.classList.add('is-drag-scrolling')
        }
        root.scrollLeft = startScroll - dx
        event.preventDefault()
      }

      function onPointerDown(event: PointerEvent) {
        if (event.pointerType !== 'mouse' || event.button !== 0)
          return
        if (event.target instanceof Element && event.target.closest(ignoreSelector))
          return
        if (root.scrollWidth <= root.clientWidth + 1)
          return
        pressed = true
        dragging = false
        pointerId = event.pointerId
        startX = event.clientX
        startScroll = root.scrollLeft
        window.addEventListener('pointermove', onPointerMove)
        window.addEventListener('pointerup', onPointerUp)
        window.addEventListener('pointercancel', onPointerUp)
      }

      function onPointerUp(event: PointerEvent) {
        if (!pressed || event.pointerId !== pointerId)
          return
        finish()
      }

      function onDragStart(event: DragEvent) {
        event.preventDefault()
      }

      function onClickCapture(event: MouseEvent) {
        if (performance.now() < suppressClickUntil) {
          suppressClickUntil = 0
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      }

      root.addEventListener('pointerdown', onPointerDown)
      root.addEventListener('dragstart', onDragStart)
      root.addEventListener('click', onClickCapture, true)

      onCleanup(() => {
        finish()
        root.removeEventListener('pointerdown', onPointerDown)
        root.removeEventListener('dragstart', onDragStart)
        root.removeEventListener('click', onClickCapture, true)
      })
    },
    { flush: 'post' },
  )
}
