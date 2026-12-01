import type { LightboxImage, LightboxSlide } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'

interface Point {
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

type Gesture = 'candidate' | 'navigate' | 'dismiss' | 'pan' | 'pinch'

interface Drag {
  origin: Point
  last: Point
  bounds: DOMRect
  gesture: Gesture
  samples: (Point & { time: number })[]
}

interface Spring {
  value: number
  target: number
  velocity: number
}

function advanceSpring(spring: Spring, seconds: number, stiffness: number, precision: number) {
  const remaining = spring.target - spring.value
  spring.velocity += (remaining * stiffness - spring.velocity * 17) * seconds
  const step = spring.velocity * seconds
  if (Math.abs(remaining) <= precision || (Math.sign(step) === Math.sign(remaining) && Math.abs(step) >= Math.abs(remaining))) {
    spring.value = spring.target
    spring.velocity = 0
  }
  else {
    spring.value += step
  }
  return spring.value !== spring.target
}

function point(event: MouseEvent): Point {
  if (event instanceof PointerEvent && event.pointerType === 'mouse')
    return { x: Math.floor(event.clientX), y: Math.floor(event.clientY) }
  return { x: event.clientX, y: event.clientY }
}

function distance(first: Point, second: Point) {
  return Math.hypot(second.x - first.x, second.y - first.y)
}

function center(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
}

export function mountLightboxImage(container: HTMLElement, slide: Extract<LightboxSlide, { kind: 'image' }>, options: {
  upscaleImagesFrom?: number
  onZoom: (zoomed: boolean) => void
  onNavigate: (direction: -1 | 1) => void
  onDismiss: () => void
  onDrag?: (offsetX: number) => void
  onDismissDrag?: (opacity: number) => void
}): LightboxImage & { destroy: () => void } {
  const reducedMotion = useReducedMotion()
  const lifetime = new AbortController()
  const eventOptions = { signal: lifetime.signal }
  const wrapper = document.createElement('div')
  const viewport = document.createElement('div')
  const element = document.createElement('img')
  const spinner = document.createElement('div')
  const error = document.createElement('div')
  container.classList.add('ui-lightbox-image')
  wrapper.className = 'ui-lightbox-image__wrapper'
  viewport.className = 'ui-lightbox-image__viewport'
  element.className = 'ui-lightbox-image__content'
  element.alt = slide.alt ?? ''
  element.decoding = 'async'
  element.draggable = false
  spinner.className = 'ui-lightbox-image__spinner'
  spinner.setAttribute('role', 'status')
  spinner.setAttribute('aria-label', '正在加载图片')
  error.className = 'ui-lightbox-image__error'
  error.setAttribute('role', 'status')
  error.append('This image couldn\'t be loaded.', document.createElement('br'), 'Please try again later.')
  viewport.append(element)
  wrapper.append(viewport)
  container.append(wrapper, spinner, error)

  const waiters = new Set<() => void>()
  const pointers = new Map<number, Point>()
  let state: LightboxImage['state'] = 'loading'
  let request = 0
  let areaWidth = 0
  let areaHeight = 0
  let fitted: Size = { width: 0, height: 0 }
  let imageWidth = 0
  let imageHeight = 0
  let logical: Size = { width: 0, height: 0 }
  let aspect = 1
  let drawn: (Size & Point) | undefined
  let scale = 1
  let fullScale = 1
  const position = { x: 0, y: 0 }
  let offsetX = 0
  const dismissDistance: Spring = { value: 0, target: 0, velocity: 0 }
  const dismissScale: Spring = { value: 1, target: 1, velocity: 0 }
  let dismissFrame = 0
  let previousDismissFrame: number | undefined
  let drag: Drag | undefined
  let suppressClick = false
  let zoomed = false
  let animation: Animation | undefined
  let coasting = false
  let lastWheel = -Infinity

  function setState(next: LightboxImage['state']) {
    state = next
    container.dataset.imageState = next
    wrapper.hidden = next !== 'ready'
    spinner.hidden = next !== 'loading'
    error.hidden = next !== 'error'
    waiters.forEach(notify => notify())
  }

  function whenReady(signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      function settle() {
        if (state === 'loading' && !signal.aborted)
          return
        waiters.delete(settle)
        signal.removeEventListener('abort', settle)
        if (signal.aborted)
          reject(signal.reason)
        else if (state === 'destroyed')
          reject(new DOMException('图片预览已取消', 'AbortError'))
        else if (state === 'error')
          reject(new Error('图片无法显示'))
        else
          resolve()
      }
      waiters.add(settle)
      signal.addEventListener('abort', settle, { once: true })
      settle()
    })
  }

  function dimensions(aspect: number) {
    const width = Math.min(fitted.width, fitted.height * aspect)
    return { width, height: width / aspect }
  }

  function constrain() {
    const size = dimensions(aspect)
    const limitX = Math.max(0, (size.width * scale - areaWidth) / 2)
    const limitY = Math.max(0, (size.height * scale - areaHeight) / 2)
    position.x = Math.min(limitX, Math.max(-limitX, position.x))
    position.y = Math.min(limitY, Math.max(-limitY, position.y))
  }

  function updateCursor() {
    wrapper.classList.toggle('will-zoom-in', scale === 1 && scale < fullScale)
    wrapper.classList.toggle('is-dragging', drag?.gesture === 'pan' || drag?.gesture === 'pinch')
  }

  function render(duration = 0) {
    const ready = dimensions(aspect)
    const width = ready.width * scale * dismissScale.value
    const height = ready.height * scale * dismissScale.value
    if (!width || !height)
      return
    const previous = drawn
    const x = (fitted.width - width) / 2 + position.x + offsetX
    const y = (fitted.height - height) / 2 + position.y + dismissDistance.value
    drawn = { width, height, x, y }
    const transform = `translate(${x.toFixed(4)}px, ${y.toFixed(4)}px)`
    animation?.cancel()
    coasting = false
    if (previous?.width !== width)
      viewport.style.width = `${width}px`
    if (previous?.height !== height)
      viewport.style.height = `${height}px`
    viewport.style.transform = transform
    if (duration && previous && !reducedMotion.value && typeof viewport.animate === 'function') {
      const easing = getComputedStyle(container).getPropertyValue('--ui-ease-settle').trim() || 'ease-out'
      animation = viewport.animate([
        { transform: `translate(${previous.x}px, ${previous.y}px) scale(${previous.width / width}, ${previous.height / height})` },
        { transform },
      ], { duration, easing })
    }
    const nextZoomed = scale > 1.01
    updateCursor()
    if (nextZoomed !== zoomed) {
      zoomed = nextZoomed
      options.onZoom(zoomed)
    }
  }

  function paintDismiss() {
    const opacity = Math.max(0, 1 - 2 * Math.abs(dismissDistance.value) / (areaHeight || 1))
    options.onDismissDrag?.(opacity)
    render()
  }

  function stopDismissFrames() {
    cancelAnimationFrame(dismissFrame)
    dismissFrame = 0
    previousDismissFrame = undefined
  }

  function advanceDismiss(now: number) {
    const seconds = previousDismissFrame === undefined ? 1 / 60 : Math.min(0.05, (now - previousDismissFrame) / 1000)
    previousDismissFrame = now
    const moving = advanceSpring(dismissDistance, seconds, dismissDistance.target === 0 ? 140 : 960, 0.1)
    const scaling = advanceSpring(dismissScale, seconds, 170, 0.001)
    paintDismiss()
    if (moving || scaling)
      dismissFrame = requestAnimationFrame(advanceDismiss)
    else
      stopDismissFrames()
  }

  function aimDismiss(distance: number) {
    const sampledDistance = Math.abs(dismissDistance.value)
    if (logical.width && logical.height)
      aspect = logical.width / logical.height
    dismissDistance.target = distance
    dismissDistance.velocity = 0
    /** Shrink toward the last painted displacement while the slide follows the pointer. */
    dismissScale.target = distance ? Math.max(0.3, 1 - 0.23 * sampledDistance / (0.33 * areaHeight || 1)) : 1
    if (reducedMotion.value) {
      dismissDistance.value = distance
      dismissScale.value = dismissScale.target = 1
      paintDismiss()
    }
    else if (!dismissFrame) {
      dismissFrame = requestAnimationFrame(advanceDismiss)
    }
  }

  function stopCoasting() {
    if (!coasting || animation?.playState !== 'running' || !drawn)
      return
    const current = new DOMMatrix(getComputedStyle(viewport).transform)
    position.x += current.m41 - drawn.x
    position.y += current.m42 - drawn.y
    constrain()
    render()
  }

  function updateZoomRange() {
    if (!fitted.width || !fitted.height || !logical.width || !logical.height)
      return
    fullScale = Math.max(1, logical.width / dimensions(logical.width / logical.height).width)
    updateCursor()
  }

  function updateControls() {
    if (!drawn)
      return
    /** An upgrade preserves the current preview geometry until the next transform. */
    logical = {
      width: Math.max(element.naturalWidth, Math.round(drawn.width)),
      height: Math.max(element.naturalHeight, Math.round(drawn.height)),
    }
    updateZoomRange()
  }

  function measureArea() {
    if (!areaWidth || !areaHeight) {
      areaWidth = container.clientWidth
      areaHeight = container.clientHeight
    }
  }

  function fit() {
    if (!imageWidth || !imageHeight)
      return
    measureArea()
    if (!areaWidth || !areaHeight)
      return
    const canFill = Math.max(imageWidth, imageHeight) >= (options.upscaleImagesFrom ?? Infinity)
    const ratio = Math.min(areaWidth / imageWidth, areaHeight / imageHeight, canFill ? Infinity : 1)
    const width = imageWidth * ratio
    const height = imageHeight * ratio
    wrapper.style.width = `${width}px`
    wrapper.style.height = `${height}px`
    const measured = wrapper.getBoundingClientRect()
    fitted = { width: measured.width, height: measured.height }
    aspect = imageWidth / imageHeight
    const logicalRatio = Math.ceil(Math.max(1, ratio))
    if (logical.width < width || logical.height < height) {
      logical = {
        width: Math.max(element.naturalWidth, logical.width, imageWidth * logicalRatio),
        height: Math.max(element.naturalHeight, logical.height, imageHeight * logicalRatio),
      }
    }
    updateZoomRange()
    constrain()
    render()
  }

  function load(src: string) {
    const attempt = ++request
    setState('loading')
    // Firefox may keep the previous image request active through decode().
    if (attempt > 1)
      element.removeAttribute('src')
    element.src = src
    void element.decode().then(() => {
      if (attempt !== request)
        return
      imageWidth = element.naturalWidth
      imageHeight = element.naturalHeight
      setState('ready')
      fit()
    }).catch(() => {
      if (attempt === request)
        setState('error')
    })
  }

  function setPendingImage(src: string) {
    if (state !== 'loading' && state !== 'error')
      return false
    if (state === 'error' || element.getAttribute('src') !== src)
      load(src)
    return true
  }

  const observer = new ResizeObserver(([entry]) => {
    if (!entry || state === 'destroyed')
      return
    const { width, height } = entry.contentRect
    if (areaWidth === width && areaHeight === height)
      return
    areaWidth = width
    areaHeight = height
    fit()
  })
  observer.observe(container)
  const stopMotion = watch(reducedMotion, (reduced) => {
    if (reduced) {
      animation?.cancel()
      if (dismissFrame) {
        stopDismissFrames()
        aimDismiss(dismissDistance.target)
      }
    }
  }, { flush: 'sync' })

  function zoomAt(next: number, anchor: Point, previous: Point, rect: DOMRect, animate = false) {
    const target = Math.max(1, Math.min(fullScale * 4, next))
    if (logical.width && logical.height)
      aspect = logical.width / logical.height
    const ratio = target / scale
    const x = rect.left + areaWidth / 2
    const y = rect.top + areaHeight / 2
    position.x = anchor.x - x - (previous.x - x - position.x) * ratio
    position.y = anchor.y - y - (previous.y - y - position.y) * ratio
    scale = target
    constrain()
    render(animate ? 260 : 0)
  }

  function handleClick(event: MouseEvent) {
    if (suppressClick && event.detail) {
      suppressClick = false
      event.preventDefault()
      return
    }
    if (state !== 'ready' || !(event.target instanceof Node) || !wrapper.contains(event.target)) {
      if (event.target === container || event.target === spinner)
        options.onDismiss()
      return
    }
    const anchor = point(event)
    const target = scale < fullScale ? fullScale : 1
    zoomAt(target, anchor, anchor, container.getBoundingClientRect(), true)
  }

  function handleWheel(event: WheelEvent) {
    if (state !== 'ready' || !(event.target instanceof Node) || !wrapper.contains(event.target))
      return
    const direction = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
    if (!direction)
      return
    event.preventDefault()
    const interval = Math.abs(direction) < 100 ? 200 : 45
    if (event.timeStamp - lastWheel < interval)
      return
    lastWheel = event.timeStamp
    stopCoasting()
    const anchor = point(event)
    zoomAt(scale * (direction < 0 ? 1.5 : 0.5), anchor, anchor, container.getBoundingClientRect(), true)
  }

  function startDrag(event: PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2 || (pointers.size && event.pointerType === 'mouse'))
      return
    const next = point(event)
    pointers.set(event.pointerId, next)
    if (!drag) {
      measureArea()
      stopCoasting()
      suppressClick = false
      drag = {
        origin: next,
        last: next,
        bounds: container.getBoundingClientRect(),
        gesture: 'candidate',
        samples: [{ ...next, time: event.timeStamp }],
      }
    }
    else if (pointers.size === 2 && state === 'ready') {
      if (drag.gesture === 'navigate')
        options.onDrag?.(0)
      if (drag.gesture === 'dismiss')
        aimDismiss(0)
      offsetX = 0
      drag.gesture = 'pinch'
      drag.samples.length = 0
      suppressClick = true
      render()
    }
  }

  function moveDrag(event: PointerEvent) {
    const previous = pointers.get(event.pointerId)
    if (!drag || !previous)
      return
    const next = point(event)
    pointers.set(event.pointerId, next)
    let dx = next.x - drag.origin.x
    let dy = next.y - drag.origin.y
    const peer = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1]
    if (drag.gesture === 'pinch' && peer) {
      const oldDistance = distance(peer, previous)
      if (oldDistance)
        zoomAt(scale * distance(peer, next) / oldDistance, center(peer, next), center(peer, previous), drag.bounds)
      container.setPointerCapture(event.pointerId)
      return
    }
    if (drag.gesture === 'candidate') {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6)
        return
      suppressClick = true
      drag.gesture = scale > 1 ? 'pan' : Math.abs(dx) >= Math.abs(dy) ? 'navigate' : 'dismiss'
      drag.origin = drag.last = next
      dx = dy = 0
      container.setPointerCapture(event.pointerId)
    }
    if (drag.gesture === 'pan') {
      position.x += next.x - drag.last.x
      position.y += next.y - drag.last.y
      constrain()
    }
    else if (drag.gesture === 'navigate') {
      if (options.onDrag)
        options.onDrag(dx)
      else
        offsetX = dx / 2
    }
    else if (drag.gesture === 'dismiss') {
      aimDismiss(Math.max(-areaHeight, Math.min(areaHeight, dy)))
    }
    if (drag.gesture !== 'pinch') {
      drag.samples = drag.samples.filter(sample => sample.time > event.timeStamp - 100)
      drag.samples.push({ ...next, time: event.timeStamp })
    }
    drag.last = next
    render()
  }

  function finishDrag(event: PointerEvent) {
    if (!pointers.delete(event.pointerId) || !drag)
      return
    if (pointers.size) {
      const remaining = pointers.values().next().value
      if (pointers.size === 1 && remaining) {
        drag.origin = drag.last = remaining
        drag.gesture = 'pan'
        drag.samples.length = 0
      }
      return
    }
    const { gesture, origin, last, samples } = drag
    drag = undefined
    const dx = last.x - origin.x
    const recent = samples.filter(sample => sample.time > event.timeStamp - 100)
    const firstRecent = recent.length >= 3 ? recent[0] : undefined
    const lastRecent = recent[recent.length - 1]
    const elapsed = firstRecent && lastRecent ? lastRecent.time - firstRecent.time : 0
    const velocityX = firstRecent && elapsed ? (last.x - firstRecent.x) / elapsed : 0
    const velocityY = firstRecent && elapsed ? (last.y - firstRecent.y) / elapsed : 0
    if (gesture === 'dismiss') {
      if (event.type === 'pointerup' && (Math.abs(dismissDistance.value) > 50 || Math.abs(velocityY) > 1 / 6)) {
        stopDismissFrames()
        if (!reducedMotion.value) {
          dismissDistance.value += velocityY > 0 ? 150 : -150
          render(200)
        }
        options.onDismiss()
      }
      else {
        aimDismiss(0)
      }
      return
    }
    if (gesture === 'pan' && event.type === 'pointerup' && !reducedMotion.value && Math.max(Math.abs(velocityX), Math.abs(velocityY)) > 1 / 6) {
      const glide = (velocity: number) => Math.sign(velocity) * Math.min(1000, (Math.abs(velocity) * 30) ** 1.5)
      position.x += glide(velocityX)
      position.y += glide(velocityY)
      constrain()
      render(260)
      coasting = true
      return
    }
    offsetX = 0
    render(gesture === 'navigate' ? 260 : 0)
    if (gesture === 'navigate') {
      const projected = dx + velocityX * 30
      if (event.type === 'pointerup') {
        if (Math.abs(projected) >= (areaWidth + 17) / 2)
          options.onNavigate(projected < 0 ? 1 : -1)
        else if (Math.abs(velocityX) > 1 / 3)
          options.onNavigate(velocityX < 0 ? 1 : -1)
      }
      options.onDrag?.(0)
    }
  }

  container.addEventListener('click', handleClick, eventOptions)
  container.addEventListener('wheel', handleWheel, { ...eventOptions, passive: false })
  container.addEventListener('pointerdown', startDrag, eventOptions)
  container.addEventListener('pointermove', moveDrag, eventOptions)
  container.addEventListener('pointerup', finishDrag, eventOptions)
  container.addEventListener('pointercancel', finishDrag, eventOptions)
  container.addEventListener('lostpointercapture', (event) => {
    if (event.target === container)
      finishDrag(event)
  }, eventOptions)
  container.addEventListener('pointerleave', (event) => {
    if (drag?.gesture === 'candidate')
      finishDrag(event)
  }, eventOptions)
  load(slide.src)

  return {
    element,
    viewport,
    get state() { return state },
    whenReady,
    setPendingImage,
    updateControls,
    destroy() {
      ++request
      setState('destroyed')
      lifetime.abort()
      observer.disconnect()
      stopMotion()
      stopDismissFrames()
      if (dismissDistance.value)
        options.onDismissDrag?.(1)
      animation?.cancel()
      for (const pointer of pointers.keys()) {
        if (container.hasPointerCapture(pointer))
          container.releasePointerCapture(pointer)
      }
      pointers.clear()
      element.removeAttribute('src')
      wrapper.remove()
      spinner.remove()
      error.remove()
    },
  }
}
