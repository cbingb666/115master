import type { Point, PointerMotion } from './pointerDrag'
import type { LightboxImage, LightboxSlide } from './types'
import type { createLightboxWheel } from './wheel'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'
import { dragIntent, recordPointerMotion, releaseNavigationDirection, releaseVelocity, shouldDismiss } from './pointerDrag'
import { advanceSpring, createSpring, settleSpring } from './spring'

interface Size {
  width: number
  height: number
}

const viewTension = { zoom: 170, drag: 900, glide: 94 } as const
const zoomEpsilon = 0.001
const mouseReleaseGraceMs = 50

type Gesture = 'candidate' | 'navigate' | 'dismiss' | 'pan' | 'pinch'

interface Drag {
  origin: Point
  last: Point
  bounds: DOMRect
  gesture: Gesture
  pointerType: string
  motion: PointerMotion
  suppressClick: boolean
}

function point(event: MouseEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

function distance(first: Point, second: Point) {
  return Math.hypot(second.x - first.x, second.y - first.y)
}

function center(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
}

function constrainPan(offset: number, size: number, area: number) {
  const limit = Math.max(0, (size - area) / 2)
  return Math.min(limit, Math.max(-limit, offset))
}

export function mountLightboxImage(container: HTMLElement, slide: Extract<LightboxSlide, { kind: 'image' }>, options: {
  source?: { image: HTMLImageElement, decoded: boolean }
  gestureTarget: HTMLElement
  readWheel: ReturnType<typeof createLightboxWheel>
  upscaleImagesFrom?: number
  onZoom: (zoomed: boolean) => void
  onDrag: (offsetX: number) => void
  onDragEnd: (direction?: -1 | 1, velocity?: number) => void
  dragGeometry: () => { startOffset: number, pageDistance: number }
  onDismiss: () => void
  onDismissDrag?: (opacity: number) => void
}): LightboxImage & {
  destroy: () => void
  reload: (src: string) => void
  settleOriginal: () => void
  handleWheel: (event: WheelEvent) => -1 | 1 | undefined
} {
  const reducedMotion = useReducedMotion()
  const lifetime = new AbortController()
  const eventOptions = { signal: lifetime.signal }
  const wrapper = document.createElement('div')
  const viewport = document.createElement('div')
  const element = options.source?.image ?? document.createElement('img')
  const { gestureTarget } = options
  const ownerWindow = gestureTarget.ownerDocument.defaultView ?? window
  const spinner = document.createElement('div')
  const error = document.createElement('div')
  container.classList.add('ui-lightbox-image')
  wrapper.className = 'ui-lightbox-image__wrapper'
  viewport.className = 'ui-lightbox-image__viewport'
  element.className = 'ui-lightbox-image__content'
  element.hidden = false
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
  let natural: Size = { width: 0, height: 0 }
  let drawn: Size | undefined
  let viewportTransform = ''
  const zoom = createSpring(1)
  let fullScale = 1
  const panX = createSpring(0)
  const panY = createSpring(0)
  const dismissDistance = createSpring(0)
  const dismissScale = createSpring(1)
  const springs = [panX, panY, zoom, dismissDistance, dismissScale]
  let frame = 0
  let lastFrame = 0
  let viewMotion: keyof typeof viewTension = 'zoom'
  let dismissOpacity = 1
  let drag: Drag | undefined
  let activeDrag: AbortController | undefined
  let mouseReleaseTimer: ReturnType<typeof setTimeout> | undefined
  let clickGuard: { pointerId: number, controller: AbortController } | undefined
  let zoomed = false
  let originalZoom: { anchor?: Point } | undefined = slide.originalSrc === undefined ? undefined : {}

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

  function constrain() {
    panX.target = constrainPan(panX.target, fitted.width * zoom.target, areaWidth)
    panY.target = constrainPan(panY.target, fitted.height * zoom.target, areaHeight)
  }

  function panBy(deltaX: number, deltaY: number) {
    panX.target += deltaX
    panY.target += deltaY
    constrain()
    panX.value = constrainPan(panX.value + deltaX, fitted.width * zoom.value, areaWidth)
    panY.value = constrainPan(panY.value + deltaY, fitted.height * zoom.value, areaHeight)
  }

  function updateTransforming() {
    wrapper.classList.toggle('is-transforming', !!drag || frame !== 0)
  }

  function updateCursor() {
    wrapper.classList.toggle('will-zoom-in', zoom.target === 1 && (originalZoom !== undefined || fullScale > 1 + zoomEpsilon))
    wrapper.classList.toggle('is-dragging', drag?.gesture === 'pan' || drag?.gesture === 'pinch')
  }

  function render() {
    const width = fitted.width * zoom.target
    const height = fitted.height * zoom.target
    if (!width || !height)
      return
    /** Rasterize at the destination resolution and transform those pixels between frames. */
    const factor = zoom.value / zoom.target * dismissScale.value
    const x = (fitted.width - width * factor) / 2 + panX.value
    const y = (fitted.height - height * factor) / 2 + panY.value + dismissDistance.value
    if (drawn?.width !== width)
      viewport.style.width = `${width}px`
    if (drawn?.height !== height)
      viewport.style.height = `${height}px`
    drawn = { width, height }
    const transform = `translate(${x.toFixed(4)}px, ${y.toFixed(4)}px) scale(${factor})`
    if (transform !== viewportTransform) {
      viewportTransform = transform
      viewport.style.transform = transform
    }
    const fadeDistance = Math.min(areaHeight * 0.5 || 1, 280)
    const opacity = Math.max(0, 1 - Math.abs(dismissDistance.value) / fadeDistance)
    if (opacity !== dismissOpacity) {
      dismissOpacity = opacity
      options.onDismissDrag?.(opacity)
    }
    const nextZoomed = zoom.value > 1.01
    updateCursor()
    updateTransforming()
    if (nextZoomed !== zoomed) {
      zoomed = nextZoomed
      options.onZoom(zoomed)
    }
  }

  function advance(now: number) {
    const seconds = (now - lastFrame) / 1000
    lastFrame = now
    advanceSpring(panX, seconds, viewTension[viewMotion], 0.01)
    advanceSpring(panY, seconds, viewTension[viewMotion], 0.01)
    advanceSpring(zoom, seconds, viewTension[viewMotion], 0.0001)
    advanceSpring(dismissDistance, seconds, dismissDistance.target === 0 ? 140 : 960, 0.1)
    advanceSpring(dismissScale, seconds, 170, 0.001)
    render()
    frame = springs.some(s => s.target !== s.value) ? requestAnimationFrame(advance) : 0
    updateTransforming()
  }

  function paintMotion() {
    if (reducedMotion.value) {
      cancelAnimationFrame(frame)
      frame = 0
      springs.forEach(settleSpring)
      render()
    }
    else if (!frame) {
      lastFrame = performance.now()
      frame = requestAnimationFrame(advance)
    }
    updateTransforming()
  }

  function grabView() {
    for (const axis of [panX, panY, zoom]) {
      axis.target = axis.value
      axis.velocity = 0
    }
  }

  function aimDismiss(distance: number, followPointer = false) {
    dismissDistance.target = distance
    if (followPointer)
      settleSpring(dismissDistance)
    const scaleDistance = Math.min(areaHeight * 0.33 || 1, 220)
    dismissScale.target = reducedMotion.value ? 1 : Math.max(0.3, 1 - 0.23 * Math.abs(distance) / scaleDistance)
    paintMotion()
  }

  function updateControls() {
    if (state === 'ready' && element.naturalWidth && element.naturalHeight)
      fit({ width: element.naturalWidth, height: element.naturalHeight })
  }

  function measureArea() {
    if (!areaWidth || !areaHeight) {
      areaWidth = container.clientWidth
      areaHeight = container.clientHeight
    }
  }

  function gestureAnchor(): Point {
    if (drag?.gesture !== 'pinch' && drag?.gesture !== 'pan')
      return { x: 0, y: 0 }
    const [first, second] = pointers.values()
    const point = drag.gesture === 'pinch' && first && second ? center(first, second) : first ?? drag.last
    const bounds = container.getBoundingClientRect()
    return { x: point.x - bounds.left - areaWidth / 2, y: point.y - bounds.top - areaHeight / 2 }
  }

  function fit(decoded?: Size) {
    const previous = fitted
    natural = decoded ?? natural
    if (!natural.width || !natural.height)
      return
    measureArea()
    if (!areaWidth || !areaHeight)
      return
    const canFill = Math.max(natural.width, natural.height) >= (options.upscaleImagesFrom ?? Infinity)
    const ratio = Math.min(areaWidth / natural.width, areaHeight / natural.height, canFill ? Infinity : 1)
    fitted = { width: natural.width * ratio, height: natural.height * ratio }
    fullScale = Math.max(1, Math.ceil(ratio)) / ratio
    const previousZoom = { value: zoom.value, target: zoom.target }
    const maxZoom = fullScale * 4
    zoom.target = Math.min(zoom.target, maxZoom)
    const sizeChanged = previous.width !== fitted.width || previous.height !== fitted.height
    const refitting = decoded && previous.width > 0 && previous.height > 0
    const keepPaintedSize = refitting && sizeChanged && originalZoom?.anchor !== undefined
    if (keepPaintedSize) {
      // The original was contained in the old viewport. Start the click zoom at that painted size.
      zoom.value *= Math.min(previous.width / fitted.width, previous.height / fitted.height)
      grabView()
    }
    else if (refitting && (sizeChanged || previousZoom.target !== zoom.target)) {
      if (sizeChanged && zoom.value > maxZoom) {
        zoom.value = maxZoom
        zoom.velocity = 0
      }
      /** Keep the same point of the image under the active gesture or viewer center. */
      const origin = gestureAnchor()
      const axes = [
        { pan: panX, before: previous.width, after: fitted.width, area: areaWidth, anchor: origin.x },
        { pan: panY, before: previous.height, after: fitted.height, area: areaHeight, anchor: origin.y },
      ]
      for (const { pan, before, after, area, anchor } of axes) {
        const valueRatio = (after * zoom.value) / (before * previousZoom.value)
        const targetRatio = (after * zoom.target) / (before * previousZoom.target)
        const position = anchor + (pan.value - anchor) * valueRatio
        pan.value = constrainPan(position, after * zoom.value, area)
        pan.target = anchor + (pan.target - anchor) * targetRatio
        pan.velocity = pan.value === position ? pan.velocity * valueRatio : 0
      }
    }
    if (!keepPaintedSize)
      constrain()
    wrapper.style.width = `${fitted.width}px`
    wrapper.style.height = `${fitted.height}px`
    if (!decoded) {
      settleSpring(panX)
      settleSpring(panY)
    }
    if (reducedMotion.value) {
      paintMotion()
    }
    else {
      render()
      if (springs.some(spring => spring.target !== spring.value))
        paintMotion()
    }
  }

  function load(src: string) {
    const attempt = ++request
    function ready() {
      if (attempt !== request)
        return
      setState('ready')
      updateControls()
    }
    const sameSource = element.getAttribute('src') === src
    if (attempt === 1 && sameSource && options.source?.decoded) {
      ready()
      return
    }
    setState('loading')
    // Firefox may keep the previous image request active through decode().
    if (attempt > 1)
      element.removeAttribute('src')
    if (attempt > 1 || !sameSource)
      element.src = src
    void element.decode().then(ready).catch(() => {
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
    if (state === 'ready')
      fit()
  })
  observer.observe(container)
  const stopMotion = watch(reducedMotion, (reduced) => {
    if (reduced) {
      dismissScale.target = 1
      paintMotion()
    }
  }, { flush: 'sync' })

  function zoomAt(next: number, anchor: Point, previous: Point, rect: DOMRect, animate = false) {
    const clamped = Math.max(1, Math.min(fullScale * 4, next))
    const target = next < zoom.target && clamped <= 1 + zoomEpsilon ? 1 : clamped
    const ratio = target / zoom.target
    const x = rect.left + areaWidth / 2
    const y = rect.top + areaHeight / 2
    panX.target = anchor.x - x - (previous.x - x - panX.target) * ratio
    panY.target = anchor.y - y - (previous.y - y - panY.target) * ratio
    zoom.target = target
    constrain()
    viewMotion = animate ? 'zoom' : 'drag'
    if (animate) {
      paintMotion()
    }
    else {
      settleSpring(zoom)
      settleSpring(panX)
      settleSpring(panY)
      render()
    }
  }

  function suppressNextClick(pointerId: number) {
    if (clickGuard?.pointerId === pointerId)
      return
    clickGuard?.controller.abort()
    /** The browser can dispatch click after pointerup has replaced or closed the slide. */
    const controller = new AbortController()
    clickGuard = { pointerId, controller }
    const captureOptions = { capture: true, signal: controller.signal }
    function clearGuard() {
      controller.abort()
      clickGuard = undefined
    }
    ownerWindow.addEventListener('click', (event: MouseEvent) => {
      const fromRelease = 'pointerId' in event ? event.pointerId === pointerId : event.isTrusted
      if (!event.detail || !fromRelease)
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      clearGuard()
    }, captureOptions)
    ownerWindow.addEventListener('pointerdown', clearGuard, captureOptions)
  }

  function handleClick(event: MouseEvent) {
    if (drag?.pointerType === 'mouse' && event.detail) {
      event.preventDefault()
      return
    }
    if (state !== 'ready' || !(event.target instanceof Node) || !wrapper.contains(event.target)) {
      if (event.target === container || event.target === spinner)
        options.onDismiss()
      return
    }
    const anchor = point(event)
    const target = zoom.target < fullScale && fullScale > 1 + zoomEpsilon ? fullScale : 1
    if (originalZoom) {
      if (originalZoom.anchor) {
        cancelPendingZoom()
        return
      }
      if (target > 1 || zoom.target === 1) {
        originalZoom.anchor = anchor
        return
      }
    }
    zoomAt(target, anchor, anchor, container.getBoundingClientRect(), true)
  }

  function cancelPendingZoom() {
    if (originalZoom)
      originalZoom.anchor = undefined
  }

  function settleOriginal() {
    const anchor = originalZoom?.anchor
    originalZoom = undefined
    updateCursor()
    if (anchor && state === 'ready') {
      const target = fullScale > 1 + zoomEpsilon ? fullScale : 1
      zoomAt(target, anchor, anchor, container.getBoundingClientRect(), true)
    }
  }

  function handleWheel(event: WheelEvent) {
    if (drag)
      return
    const overImage = state === 'ready' && event.target instanceof Node && wrapper.contains(event.target)
    const action = options.readWheel(event, {
      width: areaWidth || container.clientWidth,
      height: areaHeight || container.clientHeight,
      zoomed: zoom.target > 1 + zoomEpsilon,
    })
    if (!action) {
      if (overImage && (event.deltaX || event.deltaY))
        event.preventDefault()
      return
    }
    if (action.kind === 'consume' || action.kind === 'navigate') {
      event.preventDefault()
      if (action.kind === 'consume')
        return
      cancelPendingZoom()
      return action.direction || undefined
    }
    if (state !== 'ready' || (action.kind === 'zoom' && !overImage))
      return
    event.preventDefault()
    cancelPendingZoom()
    if (viewMotion === 'glide') {
      grabView()
      viewMotion = 'drag'
    }
    if (action.kind === 'zoom') {
      const anchor = point(event)
      zoomAt(zoom.target * action.factor, anchor, anchor, container.getBoundingClientRect(), true)
    }
    else {
      panBy(-action.x, -action.y)
      render()
    }
  }

  function capturePointer(pointerId: number) {
    try {
      if (!gestureTarget.hasPointerCapture(pointerId))
        gestureTarget.setPointerCapture(pointerId)
    }
    catch {}
  }

  function releaseCapturedPointers() {
    for (const pointer of pointers.keys()) {
      if (gestureTarget.hasPointerCapture(pointer))
        gestureTarget.releasePointerCapture(pointer)
    }
  }

  function clearMouseReleaseTimer() {
    if (mouseReleaseTimer === undefined)
      return
    clearTimeout(mouseReleaseTimer)
    mouseReleaseTimer = undefined
  }

  function stopDragTracking() {
    clearMouseReleaseTimer()
    activeDrag?.abort()
    activeDrag = undefined
  }

  function cancelActiveDrag() {
    if (!drag && !pointers.size)
      return
    const active = drag
    drag = undefined
    stopDragTracking()
    releaseCapturedPointers()
    pointers.clear()
    updateCursor()
    updateTransforming()
    if (active?.gesture === 'navigate')
      options.onDragEnd()
    else if (active?.gesture === 'dismiss')
      aimDismiss(0)
  }

  function startDragTracking() {
    activeDrag = new AbortController()
    const dragEventOptions = { signal: activeDrag.signal, capture: true }
    ownerWindow.addEventListener('pointermove', moveDrag, dragEventOptions)
    ownerWindow.addEventListener('pointerup', finishDrag, dragEventOptions)
    ownerWindow.addEventListener('pointercancel', finishDrag, dragEventOptions)
    ownerWindow.addEventListener('blur', cancelActiveDrag, { signal: activeDrag.signal })
  }

  function startDrag(event: PointerEvent) {
    if (container.inert || event.button !== 0)
      return
    if (mouseReleaseTimer !== undefined || (pointers.size === 1 && event.pointerType === 'mouse'))
      cancelActiveDrag()
    if (pointers.size >= 2)
      return
    const next = point(event)
    pointers.set(event.pointerId, next)
    if (!drag) {
      measureArea()
      if (zoom.target <= 1 + zoomEpsilon && zoom.value <= 1.01) {
        zoom.target = 1
        settleSpring(zoom)
        constrain()
        settleSpring(panX)
        settleSpring(panY)
      }
      if (viewMotion === 'glide')
        grabView()
      const canceledZoom = event.pointerType === 'mouse' && originalZoom?.anchor !== undefined
      if (canceledZoom)
        cancelPendingZoom()
      drag = {
        origin: next,
        last: next,
        bounds: container.getBoundingClientRect(),
        gesture: 'candidate',
        pointerType: event.pointerType,
        motion: [{ ...next, time: event.timeStamp }],
        suppressClick: canceledZoom && state === 'ready' && event.target instanceof Node && wrapper.contains(event.target),
      }
      startDragTracking()
      updateTransforming()
    }
    else if (pointers.size === 2) {
      cancelPendingZoom()
      grabView()
      if (drag.gesture === 'navigate')
        options.onDragEnd()
      if (drag.gesture === 'dismiss')
        aimDismiss(0)
      drag.gesture = 'pinch'
      drag.suppressClick = true
      render()
    }
  }

  function moveDrag(event: PointerEvent) {
    const previous = pointers.get(event.pointerId)
    if (!drag || !previous)
      return
    if (event.type === 'pointermove' && event.pointerType === 'mouse') {
      if ((event.buttons & 1) === 0) {
        // An unpressed move can arrive before pointerup after capture is lost.
        if (mouseReleaseTimer === undefined) {
          if (drag.suppressClick)
            suppressNextClick(event.pointerId)
          mouseReleaseTimer = setTimeout(cancelActiveDrag, mouseReleaseGraceMs)
        }
        return
      }
      clearMouseReleaseTimer()
    }
    const next = point(event)
    pointers.set(event.pointerId, next)
    if (drag.gesture === 'pinch') {
      const peer = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1]
      if (peer) {
        const oldDistance = distance(peer, previous)
        if (oldDistance && state === 'ready')
          zoomAt(zoom.target * distance(peer, next) / oldDistance, center(peer, next), center(peer, previous), drag.bounds)
        if (event.type === 'pointermove')
          capturePointer(event.pointerId)
      }
      return
    }
    drag.motion = recordPointerMotion(drag.motion, next, event.timeStamp)
    const dx = next.x - drag.origin.x
    const dy = next.y - drag.origin.y
    if (drag.gesture === 'candidate') {
      const intent = dragIntent({ x: dx, y: dy }, drag.pointerType)
      if (intent === 'tap')
        return
      drag.suppressClick = true
      const gesture = zoom.value > 1 + zoomEpsilon ? 'pan' : intent
      if (gesture === 'undecided')
        return
      cancelPendingZoom()
      grabView()
      drag.gesture = gesture
      if (event.type === 'pointermove')
        capturePointer(event.pointerId)
    }
    if (drag.gesture === 'pan') {
      panBy(next.x - drag.last.x, next.y - drag.last.y)
      viewMotion = 'drag'
      if (panX.target !== panX.value || panY.target !== panY.value)
        paintMotion()
    }
    else if (drag.gesture === 'navigate') {
      options.onDrag(dx)
    }
    else if (drag.gesture === 'dismiss') {
      aimDismiss(Math.max(-areaHeight, Math.min(areaHeight, dy)), true)
    }
    drag.last = next
    if (drag.gesture !== 'navigate')
      render()
  }

  function finishDrag(event: PointerEvent) {
    const previous = pointers.get(event.pointerId)
    if (!previous || !drag)
      return
    const released = event.type === 'pointerup'
    const end = point(event)
    if (released && distance(previous, end))
      moveDrag(event)
    pointers.delete(event.pointerId)
    const remaining = pointers.values().next().value
    if (remaining) {
      if (event.pointerType === 'mouse')
        clearMouseReleaseTimer()
      drag.origin = drag.last = remaining
      drag.gesture = 'pan'
      drag.motion = [{ ...remaining, time: event.timeStamp }]
      return
    }
    stopDragTracking()
    const { gesture, origin, last, motion, pointerType, suppressClick } = drag
    drag = undefined
    if (suppressClick && released)
      suppressNextClick(event.pointerId)
    updateCursor()
    updateTransforming()
    const offset = { x: last.x - origin.x, y: last.y - origin.y }
    const velocity = releaseVelocity(motion, event.timeStamp)
    if (gesture === 'dismiss') {
      if (released && shouldDismiss(offset, velocity, pointerType)) {
        if (!reducedMotion.value) {
          dismissDistance.target = dismissDistance.value + Math.sign(offset.y) * 150
          paintMotion()
        }
        options.onDismiss()
      }
      else {
        aimDismiss(0)
      }
      return
    }
    if (gesture === 'pan' && pointerType === 'touch' && released && !reducedMotion.value && Math.max(Math.abs(velocity.x), Math.abs(velocity.y)) > 200) {
      const glide = (speed: number, viewport: number) => Math.sign(speed) * Math.min(Math.abs(speed) * 0.08, viewport / 4)
      panX.target += glide(velocity.x, areaWidth)
      panY.target += glide(velocity.y, areaHeight)
      constrain()
      viewMotion = 'glide'
      paintMotion()
      return
    }
    if (gesture === 'navigate') {
      if (!released) {
        options.onDragEnd()
        return
      }
      const direction = releaseNavigationDirection({ ...options.dragGeometry(), offset, velocity, pointerType })
      const trackVelocity = direction ? -direction * Math.min(900, Math.max(0, -direction * velocity.x)) : 0
      options.onDragEnd(direction, trackVelocity)
      return
    }
    render()
  }

  container.addEventListener('click', handleClick, eventOptions)
  gestureTarget.addEventListener('dragstart', event => event.preventDefault(), eventOptions)
  gestureTarget.addEventListener('pointerdown', startDrag, eventOptions)
  load(options.source?.image.getAttribute('src') ?? slide.src)

  return {
    element,
    viewport,
    get state() { return state },
    whenReady,
    setPendingImage,
    updateControls,
    reload: load,
    settleOriginal,
    handleWheel,
    destroy() {
      ++request
      state = 'destroyed'
      originalZoom = undefined
      drag = undefined
      stopDragTracking()
      waiters.forEach(notify => notify())
      lifetime.abort()
      observer.disconnect()
      stopMotion()
      cancelAnimationFrame(frame)
      frame = 0
      updateTransforming()
      if (dismissDistance.value)
        options.onDismissDrag?.(1)
      releaseCapturedPointers()
      pointers.clear()
    },
  }
}
