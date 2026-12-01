import type { LightboxSlide } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'

const step = 54
const selectedSpacing = 47
const overscan = 2

type Direction = -1 | 1

interface Thumbnail {
  slide: HTMLDivElement
  button: HTMLButtonElement
  image: HTMLImageElement | undefined
}

interface Drag {
  pointer: number
  startX: number
  startY: number
  lastX: number
  lastAt: number
  velocity: number
  direction: Direction | undefined
}

type Movement
  = | { kind: 'center', from: number, to: number, started: number }
    | { kind: 'coast', direction: Direction, velocity: number, lastAt: number }

export function mountLightboxThumbnails(container: HTMLElement, slides: readonly LightboxSlide[], selected: number, options: {
  onSelect: (index: number) => void
  onBrowse: (first: number, last: number, direction: Direction, newGesture?: boolean) => void
  focusFallback?: HTMLElement
  resolveSource?: (index: number, image: HTMLImageElement) => string | undefined
}) {
  const reducedMotion = useReducedMotion()
  const lifetime = new AbortController()
  const eventOptions = { signal: lifetime.signal }
  const viewport = document.createElement('div')
  const track = document.createElement('div')
  const mounted = new Map<number, Thumbnail>()
  container.classList.add('ui-lightbox-thumbnails')
  viewport.className = 'ui-lightbox-thumbnails__viewport'
  track.className = 'ui-lightbox-thumbnails__track'
  viewport.append(track)
  container.append(viewport)

  let width = 0
  let trackOriginIndex = selected
  let position = selected * step
  let range = { first: 0, last: -1 }
  let renderedSelection = -1
  let drag: Drag | undefined
  let suppressClick = false
  let movement: Movement | undefined
  let frame = 0

  function limit(next: number) {
    return Math.max(0, Math.min(Math.max(0, slides.length - 1) * step, next))
  }

  function createThumbnail(slide: LightboxSlide, index: number): Thumbnail {
    const node = document.createElement('div')
    const button = document.createElement('button')
    const src = slide.thumbnail
    const image = src ? document.createElement('img') : undefined
    node.className = 'ui-lightbox-thumbnails__item'
    button.type = 'button'
    if (image && src) {
      image.draggable = false
      image.decoding = 'async'
      image.className = 'is-lazyloading'
      let revision = 0
      function reflectThumbnail() {
        if (!image || !image.complete || !image.getAttribute('src'))
          return
        const token = ++revision
        const url = image.src
        const complete = (loaded: boolean) => {
          if (token !== revision || image.src !== url)
            return
          image.classList.remove('is-lazyloading')
          image.classList.toggle('is-lazyloaded', loaded)
          image.classList.toggle('has-lazyerror', !loaded)
        }
        if (image.naturalWidth) {
          void image.decode().then(() => complete(true), () => {
            if (image.complete && !image.naturalWidth)
              complete(false)
          })
        }
        else {
          complete(false)
        }
      }
      image.addEventListener('load', reflectThumbnail)
      image.addEventListener('error', reflectThumbnail)
      image.src = options.resolveSource?.(index, image) ?? src
      button.append(image)
    }
    node.append(button)
    return { slide: node, button, image }
  }

  function render(force = false) {
    container.hidden = slides.length < 2
    if (container.hidden || !width)
      return
    const halfSlots = width / (2 * step) + overscan
    const first = Math.max(0, Math.ceil(position / step - halfSlots))
    const last = Math.min(slides.length - 1, Math.floor(position / step + halfSlots))
    const center = (width - 8) / 2
    track.style.translate = `${center + trackOriginIndex * step - position}px 0`
    if (!force && first === range.first && last === range.last && selected === renderedSelection)
      return
    range = { first, last }
    renderedSelection = selected
    const root = container.getRootNode()
    const activeElement = root instanceof Document || root instanceof ShadowRoot ? root.activeElement : null
    let moveFocus = false
    for (const [index, thumb] of mounted) {
      if (index >= first && index <= last)
        continue
      moveFocus ||= thumb.button === activeElement
      thumb.slide.remove()
      mounted.delete(index)
    }
    /** Retain images that stay visible when the window moves or a page is prepended. */
    let next: HTMLElement | null = null
    for (let index = last; index >= first; index--) {
      const item = slides[index]
      if (!item)
        continue
      let thumb = mounted.get(index)
      if (!thumb) {
        thumb = createThumbnail(item, index)
        mounted.set(index, thumb)
        track.insertBefore(thumb.slide, next)
      }
      const active = index === selected
      const labelNumber = index + 1
      thumb.slide.style.setProperty('--ui-lightbox-thumb-shift', `${Math.sign(index - selected) * selectedSpacing}px`)
      if (thumb.button.dataset.index !== String(index)) {
        thumb.slide.style.left = `${(index - trackOriginIndex) * step}px`
        thumb.button.dataset.index = String(index)
        thumb.button.setAttribute('aria-label', `Slide to #${labelNumber}`)
        if (thumb.image)
          thumb.image.alt = `Thumbnail #${labelNumber}`
      }
      if (active !== thumb.slide.classList.contains('is-selected')) {
        thumb.slide.classList.toggle('is-selected', active)
        if (active)
          thumb.button.setAttribute('aria-current', 'true')
        else
          thumb.button.removeAttribute('aria-current')
      }
      next = thumb.slide
    }
    if (moveFocus) {
      const target = mounted.get(selected)?.button ?? options.focusFallback
      target?.focus({ preventScroll: true })
    }
  }

  function browse(direction: Direction, newGesture = false) {
    if (range.first <= range.last)
      options.onBrowse(range.first, range.last, direction, newGesture)
  }

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    movement = undefined
  }

  function tick(now: number) {
    const active = movement
    if (!active)
      return
    frame = 0
    if (active.kind === 'center') {
      const progress = Math.min(1, (now - active.started) / 280)
      position = active.to + (active.from - active.to) * (1 - progress) ** 3
      if (progress === 1)
        movement = undefined
      render()
    }
    else {
      const elapsed = Math.min(32, now - active.lastAt)
      const resistance = Math.exp(-elapsed / 130)
      const next = position + active.velocity * 130 * (1 - resistance)
      const bounded = limit(next)
      active.velocity *= resistance
      active.lastAt = now
      position = bounded
      if (next !== bounded || Math.abs(active.velocity) < 0.02)
        movement = undefined
      render()
      browse(active.direction)
    }
    if (movement && !frame)
      frame = requestAnimationFrame(tick)
  }

  function select(index: number) {
    if (selected === index && position === index * step)
      return
    selected = index
    stop()
    const target = limit(index * step)
    if (!reducedMotion.value && position !== target && width) {
      movement = { kind: 'center', from: position, to: target, started: performance.now() }
      frame = requestAnimationFrame(tick)
    }
    else {
      position = target
    }
    render()
  }

  function insert(at: number, count: number) {
    const anchor = Math.max(0, Math.round(position / step))
    const offset = at <= anchor ? count * step : 0
    position += offset
    if (at <= range.first)
      trackOriginIndex += count
    if (selected >= at)
      selected += count
    if (movement?.kind === 'center') {
      movement.from += offset
      movement.to = selected * step
    }
    const shifted = [...mounted.entries()].filter(([index]) => index >= at)
    for (const [index] of shifted)
      mounted.delete(index)
    for (const [index, thumbnail] of shifted)
      mounted.set(index + count, thumbnail)
    render(true)
  }

  function startDrag(event: PointerEvent) {
    if (event.button !== 0 || drag)
      return
    stop()
    suppressClick = false
    drag = {
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastAt: event.timeStamp,
      velocity: 0,
      direction: undefined,
    }
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId)
      return
    const delta = drag.lastX - event.clientX
    const direction = delta < 0 ? -1 : 1
    const newGesture = !drag.direction
    if (newGesture) {
      const x = Math.abs(event.clientX - drag.startX)
      const y = Math.abs(event.clientY - drag.startY)
      if (x < 6 || x <= y)
        return
      viewport.setPointerCapture(event.pointerId)
      suppressClick = true
    }
    if (!delta)
      return
    const now = event.timeStamp
    const velocity = delta / Math.max(8, now - drag.lastAt)
    drag.velocity = Math.max(-2, Math.min(2, velocity))
    drag.lastAt = now
    drag.lastX = event.clientX
    drag.direction = direction
    const next = position + delta
    const bounded = limit(next)
    position = bounded + (next - bounded) * 0.28
    render()
    browse(direction, newGesture)
  }

  function finishDrag(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId)
      return
    const previous = drag
    drag = undefined
    const bounded = limit(position)
    if (previous.direction && event.type === 'pointerup' && !reducedMotion.value && event.timeStamp - previous.lastAt < 90 && position === bounded && Math.abs(previous.velocity) >= 0.02) {
      movement = { kind: 'coast', direction: previous.direction, velocity: previous.velocity, lastAt: performance.now() }
      frame = requestAnimationFrame(tick)
    }
    else if (position !== bounded) {
      if (reducedMotion.value) {
        position = bounded
        render()
      }
      else {
        movement = { kind: 'center', from: position, to: bounded, started: performance.now() }
        frame = requestAnimationFrame(tick)
      }
    }
  }

  function click(event: MouseEvent) {
    if (suppressClick && event.detail) {
      suppressClick = false
      event.preventDefault()
      return
    }
    if (event.target instanceof Element) {
      const button = event.target.closest<HTMLButtonElement>('button[data-index]')
      if (button && viewport.contains(button)) {
        button.focus({ preventScroll: true })
        const index = Number(button.dataset.index)
        if (index === selected)
          select(index)
        options.onSelect(index)
      }
    }
  }

  viewport.addEventListener('click', click, eventOptions)
  viewport.addEventListener('pointerdown', startDrag, eventOptions)
  viewport.addEventListener('pointermove', moveDrag, eventOptions)
  viewport.addEventListener('pointerup', finishDrag, eventOptions)
  viewport.addEventListener('pointercancel', finishDrag, eventOptions)
  viewport.addEventListener('lostpointercapture', (event) => {
    if (event.target === viewport)
      finishDrag(event)
  }, eventOptions)
  viewport.addEventListener('pointerleave', (event) => {
    if (!drag?.direction)
      finishDrag(event)
  }, eventOptions)
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      width = entry.contentRect.width
      render()
    }
  })
  observer.observe(container)
  const stopMotion = watch(reducedMotion, (value) => {
    if (!value || !movement)
      return
    position = movement.kind === 'center' ? movement.to : limit(position)
    stop()
    render()
  }, { flush: 'sync' })
  return {
    measure() {
      width = container.clientWidth
      render()
    },
    select,
    insert,
    getImage: (index: number) => mounted.get(index)?.image,
    destroy() {
      stop()
      stopMotion()
      observer.disconnect()
      lifetime.abort()
      if (drag && viewport.hasPointerCapture(drag.pointer))
        viewport.releasePointerCapture(drag.pointer)
      mounted.clear()
      viewport.remove()
    },
  }
}
