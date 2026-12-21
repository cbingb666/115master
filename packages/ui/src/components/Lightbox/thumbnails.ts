import type { LightboxSlide } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'
import { advanceSpring, createSpring, settleSpring } from './spring'
import { normalizeWheel } from './wheel'

const step = 54
const selectedSpacing = 47
const overscan = 2
const dragMargin = 100
const springTension = {
  center: 160,
  pan: 700,
  coast: 150,
  edge: 380,
  rebound: 200,
}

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
  axis: 'x' | 'y' | undefined
  samples: { x: number, at: number }[]
}

interface Movement {
  kind: keyof typeof springTension
  lastAt: number
}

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
  const position = createSpring(selected * step)
  let range = { first: 0, last: -1 }
  let renderedSelection = -1
  let drag: Drag | undefined
  let browseDirection: Direction = 1
  let suppressClick = false
  let movement: Movement | undefined
  let frame = 0
  let lastWheelAt = -Infinity

  function limit(next: number) {
    return Math.max(0, Math.min(Math.max(0, slides.length - 1) * step, next))
  }

  function createThumbnail(slide: LightboxSlide, index: number): Thumbnail {
    const node = document.createElement('div')
    const button = document.createElement('button')
    const src = slide.thumbnail
    const image = src || options.resolveSource ? document.createElement('img') : undefined
    node.className = 'ui-lightbox-thumbnails__item'
    button.type = 'button'
    if (image) {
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
      const resolved = options.resolveSource?.(index, image) ?? src
      if (resolved)
        image.src = resolved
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
    const first = Math.max(0, Math.ceil(position.value / step - halfSlots))
    const last = Math.min(slides.length - 1, Math.floor(position.value / step + halfSlots))
    const center = (width - 8) / 2
    track.style.translate = `${center + trackOriginIndex * step - position.value}px 0`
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

  function slideTo(kind: Movement['kind'], target: number, velocity = 0) {
    position.target = target
    position.velocity = velocity
    movement = { kind, lastAt: movement?.lastAt ?? performance.now() }
    if (!frame)
      frame = requestAnimationFrame(tick)
  }

  function tick(now: number) {
    const active = movement
    if (!active)
      return
    frame = 0
    const elapsed = Math.max(0, now - active.lastAt) / 1000
    active.lastAt = now
    if (!advanceSpring(position, elapsed, springTension[active.kind], 1, 25)) {
      movement = undefined
      if (active.kind === 'edge' && position.value !== limit(position.value))
        slideTo('rebound', limit(position.value))
    }
    render()
    if (active.kind === 'pan' || active.kind === 'coast' || active.kind === 'edge')
      browse(browseDirection)
    if (movement && !frame)
      frame = requestAnimationFrame(tick)
  }

  function select(index: number) {
    if (selected === index && position.value === index * step && !movement)
      return
    selected = index
    stop()
    const target = limit(index * step)
    if (!reducedMotion.value && position.value !== target && width) {
      slideTo('center', target)
    }
    else {
      position.target = target
      settleSpring(position)
    }
    render()
  }

  function scrollByWheel(event: WheelEvent) {
    const { x, y } = normalizeWheel(event, { width, height: width })
    const delta = Math.abs(x) >= Math.abs(y) ? x : y
    if (!delta)
      return
    const newGesture = event.timeStamp - lastWheelAt >= 300
    lastWheelAt = event.timeStamp
    stop()
    position.target = limit(position.value + delta)
    settleSpring(position)
    render()
    browse(delta < 0 ? -1 : 1, newGesture)
  }

  function insert(at: number, count: number) {
    const anchor = Math.max(0, Math.round(position.value / step))
    const offset = at <= anchor ? count * step : 0
    position.value += offset
    if (at <= range.first)
      trackOriginIndex += count
    if (selected >= at)
      selected += count
    if (movement)
      position.target = movement.kind === 'center' ? selected * step : position.target + offset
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
      axis: undefined,
      samples: [{ x: event.clientX, at: event.timeStamp }],
    }
  }

  function recordSample(drag: Drag, event: PointerEvent) {
    const at = event.timeStamp
    drag.samples = drag.samples.filter(sample => at - sample.at < 100)
    drag.samples.push({ x: event.clientX, at })
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId)
      return
    const touch = event.pointerType === 'touch'
    const delta = drag.lastX - event.clientX
    drag.lastX = event.clientX
    if (!touch || drag.axis)
      recordSample(drag, event)
    if (!drag.axis) {
      const x = Math.abs(event.clientX - drag.startX)
      const y = Math.abs(event.clientY - drag.startY)
      if (Math.max(x, y) <= (touch ? 15 : 5))
        return
      if (touch)
        recordSample(drag, event)
      drag.axis = x >= y ? 'x' : 'y'
      suppressClick = true
      if (drag.axis === 'x') {
        viewport.setPointerCapture(event.pointerId)
        browseDirection = event.clientX > drag.startX ? -1 : 1
        browse(browseDirection, true)
      }
      return
    }
    if (drag.axis !== 'x' || !delta)
      return
    browseDirection = delta < 0 ? -1 : 1
    const target = movement ? position.target : position.value
    const edge = delta < 0 ? 0 : limit(Infinity)
    const overflow = target - edge
    const resistance = overflow * delta >= 0 ? Math.max(0.01, 1 - Math.abs(overflow) / (width + dragMargin)) * 0.2 : 1
    const next = target + delta * resistance
    if (reducedMotion.value) {
      position.value = next
      render()
      browse(browseDirection)
    }
    else {
      slideTo('pan', next, movement ? position.velocity : 0)
    }
  }

  function finishDrag(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId)
      return
    const previous = drag
    drag = undefined
    if (reducedMotion.value) {
      stop()
      position.value = limit(position.value)
      render()
      return
    }
    if (event.type !== 'pointerup') {
      stop()
      if (position.value !== limit(position.value))
        slideTo('rebound', limit(position.value))
      return
    }
    const target = movement ? position.target : position.value
    recordSample(previous, event)
    const first = previous.samples[0]
    const offset = first ? first.x - event.clientX : 0
    const elapsed = first ? event.timeStamp - first.at : 0
    const velocity = previous.axis === 'x' && previous.samples.length > 3 && Math.abs(offset) > 3 && elapsed > 0
      ? offset * 30 / elapsed
      : 0
    const projected = target + velocity * 5
    const bounded = limit(projected)
    const overflow = projected - bounded
    if (overflow && overflow * velocity >= 0) {
      const overshoot = Math.min(Math.abs(overflow), Math.abs(velocity) * 2, (width + dragMargin) * 0.3)
      slideTo('edge', bounded + Math.sign(overflow) * overshoot, velocity)
    }
    else if (Math.abs(velocity) > 10) {
      slideTo('coast', limit(projected), velocity)
    }
  }

  function buttonAtGap(x: number) {
    let previous: { index: number, right: number, button: HTMLButtonElement } | undefined
    for (let index = range.first; index <= range.last; index++) {
      const button = mounted.get(index)?.button
      if (!button)
        continue
      const rect = button.getBoundingClientRect()
      const inset = Number.parseFloat(getComputedStyle(button).getPropertyValue('--ui-lightbox-thumb-inset')) || 0
      const left = rect.left + inset
      if (previous && x >= previous.right && x <= left) {
        if (previous.index === selected)
          return button
        if (index === selected)
          return previous.button
        return x - previous.right < left - x ? previous.button : button
      }
      previous = { index, right: rect.right - inset, button }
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
        ?? (event.detail ? buttonAtGap(event.clientX) : undefined)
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
    if (drag?.axis !== 'x')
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
    position.target = movement.kind === 'center' ? position.target : limit(position.value)
    settleSpring(position)
    stop()
    render()
  }, { flush: 'sync' })
  return {
    measure() {
      width = container.clientWidth
      render()
    },
    select,
    scrollByWheel,
    insert,
    reset(index: number) {
      if (track.matches(':focus-within'))
        options.focusFallback?.focus({ preventScroll: true })
      stop()
      mounted.clear()
      track.replaceChildren()
      selected = trackOriginIndex = index
      position.target = index * step
      settleSpring(position)
      render(true)
    },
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
