import type { ObjectDirective } from 'vue'

export type ScrollFade = boolean | 'standard' | 'compact' | 'media'

const edgeTolerance = 1
const attribute = 'data-ui-scroll-fade'
const startProperty = '--ui-scroll-fade-start'
const endProperty = '--ui-scroll-fade-end'
const instances = new WeakMap<HTMLElement, () => void>()

function strength(distance: number, fadeDistance: number) {
  const progress = Math.min(1, Math.max(0, (distance - edgeTolerance) / fadeDistance))
  return progress * progress * (3 - 2 * progress)
}

function detach(element: HTMLElement) {
  instances.get(element)?.()
  instances.delete(element)
}

function attach(element: HTMLElement, value?: ScrollFade) {
  if (value === false)
    return

  const profile = typeof value === 'string' ? value : 'standard'
  const fadeDistance = profile === 'media' ? 48 : 24
  let start: number | undefined
  let end: number | undefined

  let frame = 0
  function clearMask() {
    element.removeAttribute(attribute)
    element.style.removeProperty(startProperty)
    element.style.removeProperty(endProperty)
    start = end = undefined
  }

  function update() {
    const height = element.clientHeight
    const range = Math.max(0, element.scrollHeight - height)
    const offset = Math.min(range, Math.max(0, element.scrollTop))
    const nextStart = height > 0 ? strength(offset, fadeDistance) : 0
    const nextEnd = height > 0 ? strength(range - offset, fadeDistance) : 0
    if (start === nextStart && end === nextEnd)
      return

    if (!nextStart && !nextEnd) {
      if (start !== undefined)
        clearMask()
      return
    }

    if (start === undefined)
      element.setAttribute(attribute, profile)
    if (start !== nextStart) {
      element.style.setProperty(startProperty, String(nextStart))
      start = nextStart
    }
    if (end !== nextEnd) {
      element.style.setProperty(endProperty, String(nextEnd))
      end = nextEnd
    }
  }

  const view = element.ownerDocument.defaultView
  function scheduleUpdate() {
    if (frame)
      return
    frame = view?.requestAnimationFrame?.(() => {
      frame = 0
      update()
    }) ?? 0
    if (!frame)
      update()
  }
  const resize = view?.ResizeObserver ? new view.ResizeObserver(update) : undefined
  const mutations = view?.MutationObserver
    ? new view.MutationObserver((records) => {
        for (const record of records) {
          record.removedNodes.forEach((node) => {
            if (node instanceof view.Element)
              resize?.unobserve(node)
          })
          record.addedNodes.forEach((node) => {
            if (node instanceof view.Element && node.parentElement === element)
              resize?.observe(node, { box: 'border-box' })
          })
        }
        scheduleUpdate()
      })
    : undefined
  resize?.observe(element)
  for (const child of element.children)
    resize?.observe(child, { box: 'border-box' })
  mutations?.observe(element, { childList: true })
  element.addEventListener('scroll', update, { passive: true })
  update()

  instances.set(element, () => {
    element.removeEventListener('scroll', update)
    if (frame)
      view?.cancelAnimationFrame(frame)
    resize?.disconnect()
    mutations?.disconnect()
    clearMask()
  })
}

/** Apply vertical scroll fades to an existing native scrollport. */
export const vScrollFade: ObjectDirective<HTMLElement, ScrollFade | undefined> = {
  mounted(element, { value }) {
    attach(element, value)
  },
  updated(element, { value, oldValue }) {
    if (value !== oldValue) {
      detach(element)
      attach(element, value)
    }
  },
  beforeUnmount: detach,
}
