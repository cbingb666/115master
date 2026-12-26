import type { LightboxInstance, LightboxOptions, LightboxOriginalSource, LightboxOriginalState, LightboxSlide } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'
import { lightboxElement, mountLightboxControls } from './controls'
import { mountLightboxImage } from './image'
import { displayOriginal, preloadOriginal } from './original'
import { advanceSpring, createSpring } from './spring'
import { mountLightboxThumbnails } from './thumbnails'
import { animateLightboxImage } from './transition'
import { createLightboxWheel } from './wheel'

const slideGap = 17

type ImageSlide = Extract<LightboxSlide, { kind: 'image' }>

interface DragPreview {
  element: HTMLElement
  image: HTMLImageElement
  slide: ImageSlide
  decoded: boolean
}

interface OutgoingSlide {
  element: HTMLElement
  image: HTMLImageElement | undefined
  slide: LightboxSlide
  dispose: () => void
}

/** Opens a native image or custom-content modal immediately. */
export function openLightbox(items: readonly LightboxSlide[], options: LightboxOptions = {}): LightboxInstance {
  if (!items.length)
    throw new RangeError('A lightbox requires at least one slide')
  const { clickZoom: requestedClickZoom } = options
  const clickZoom = requestedClickZoom !== undefined && Number.isFinite(requestedClickZoom) && requestedClickZoom >= 1
    ? requestedClickZoom
    : undefined
  const slides = [...items]
  const initial = slides[options.startIndex ?? 0]
  let index = initial ? options.startIndex ?? 0 : 0
  const reduced = useReducedMotion()
  const transition = options.transition ?? (options.zoomFrom ? 'zoom' : 'fade')
  const duration = () => reduced.value ? 120 : transition === 'zoom' ? 300 : 200
  const dialog = document.createElement('dialog')
  dialog.className = 'ui-lightbox-dialog'
  const root = lightboxElement(dialog, 'ui-lightbox')
  if (options.className)
    root.classList.add(...options.className.split(/\s+/).filter(Boolean))
  root.tabIndex = 0
  root.setAttribute('aria-label', 'You can close this modal content with the ESC key')
  lightboxElement(root, 'ui-lightbox__backdrop')
  const stage = lightboxElement(root, 'ui-lightbox__stage')
  const track = lightboxElement(stage, 'ui-lightbox__track')
  const readWheel = createLightboxWheel()
  let phase: 'open' | 'closing' | 'destroyed' = 'open'
  let image: ReturnType<typeof mountLightboxImage> | undefined
  let cleanupCustom: (() => void) | void
  let slideElement: HTMLElement
  let slideLifetime = new AbortController()
  let pendingOriginal: AbortController | undefined
  let thumbs: ReturnType<typeof mountLightboxThumbnails> | undefined
  let strip: HTMLElement | undefined
  const previews = new Map<number, DragPreview>()
  const outgoing = new Map<number, OutgoingSlide>()
  let dragOrigin: number | undefined
  let slideWidth = 0
  const trackSpring = createSpring(0)
  let trackStiffness = 260
  let trackFrame = 0
  let trackTime: number | undefined
  let motion: Animation | undefined
  let chromeMotion: Animation[] = []
  const warmed = new Map<string, HTMLImageElement>()
  const originalPreloads = new Map<ImageSlide, ReturnType<typeof preloadOriginal>>()
  let previousSlide: LightboxSlide | undefined
  const trigger = options.trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
  const api: LightboxInstance = {
    element: root,
    get index() { return index },
    get image() { return image },
    getThumbnail: position => thumbs?.getImage(position),
    goTo,
    insert,
    setSlides,
    cancelOriginal() {
      if (image && pendingOriginal && !slideLifetime.signal.aborted) {
        const request = pendingOriginal
        const { signal } = slideLifetime
        pendingOriginal = undefined
        request.abort()
        if (!signal.aborted)
          options.onOriginalChange?.(api, { status: 'preview' }, signal)
      }
    },
    close,
    destroy,
  }

  const updateControls = mountLightboxControls(root, options, {
    close,
    move: direction => goTo(index + direction),
    toggleThumbnails: () => {
      if (!strip)
        return false
      strip.inert = strip.classList.toggle('is-hidden')
      return !strip.inert
    },
    download: () => {
      const slide = slides[index]
      if (!image || slide?.kind !== 'image')
        return
      if (typeof options.download === 'function')
        return options.download()
      const link = document.createElement('a')
      link.href = image.element.src
      link.download = slide.downloadFilename ?? link.href
      link.target = '_blank'
      link.rel = 'noopener'
      link.click()
    },
  })

  const stopMotion = watch(reduced, (value) => {
    if (value) {
      motion?.finish()
      chromeMotion.forEach(animation => animation.finish())
      if (dragOrigin === undefined)
        resetTrack()
    }
  }, { flush: 'sync' })

  function resolveIndex(position: number) {
    if (options.loop === false)
      return Math.min(slides.length - 1, Math.max(0, position))
    return ((position % slides.length) + slides.length) % slides.length
  }

  function warmNeighbors() {
    if (phase !== 'open')
      return
    const urls = new Set<string>()
    const originals = new Map<ImageSlide, LightboxOriginalSource>()
    for (const direction of [-1, 1]) {
      const next = resolveIndex(index + direction)
      const slide = slides[next]
      if (next === index || slide?.kind !== 'image')
        continue
      if (slide.src)
        urls.add(slide.src)
      if (options.preloadOriginals !== false && slide !== slides[index] && slide !== previousSlide && slide.originalSrc !== undefined)
        originals.set(slide, slide.originalSrc)
    }
    for (const url of warmed.keys()) {
      if (!urls.has(url))
        warmed.delete(url)
    }
    for (const url of urls) {
      if (warmed.has(url))
        continue
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      warmed.set(url, img)
    }
    const retired: ReturnType<typeof preloadOriginal>[] = []
    for (const [slide, preload] of originalPreloads) {
      if (originals.get(slide) !== preload.source) {
        originalPreloads.delete(slide)
        retired.push(preload)
      }
    }
    for (const [slide, source] of originals) {
      if (!originalPreloads.has(slide))
        originalPreloads.set(slide, preloadOriginal(source, dialog.ownerDocument))
    }
    for (const preload of retired)
      preload.controller.abort()
  }

  function clearOriginalPreloads() {
    for (const preload of originalPreloads.values())
      preload.controller.abort()
    originalPreloads.clear()
  }

  function clearPreviews() {
    for (const preview of previews.values()) {
      preview.image.remove()
      preview.element.remove()
    }
    previews.clear()
  }

  function clearOutgoing() {
    for (const slide of outgoing.values())
      slide.dispose()
    outgoing.clear()
  }

  function paintTrack(offset: number) {
    trackSpring.value = offset
    track.style.translate = offset ? `${offset}px 0` : ''
  }

  function stopTrack() {
    cancelAnimationFrame(trackFrame)
    trackFrame = 0
    trackTime = undefined
    trackSpring.velocity = 0
  }

  function resetTrack() {
    stopTrack()
    clearPreviews()
    clearOutgoing()
    dragOrigin = undefined
    trackSpring.target = 0
    paintTrack(0)
    root.classList.remove('is-dismiss-dragging')
  }

  function advanceTrack(time: number) {
    const seconds = trackTime === undefined ? 1 / 60 : (time - trackTime) / 1000
    trackTime = time
    const moving = advanceSpring(trackSpring, seconds, trackStiffness, 1, 32)
    paintTrack(trackSpring.value)
    if (moving) {
      updateTrackSlides()
      trackFrame = requestAnimationFrame(advanceTrack)
    }
    else {
      stopTrack()
      if (dragOrigin === undefined) {
        clearPreviews()
        clearOutgoing()
      }
    }
  }

  function moveTrack(target: number, stiffness: number) {
    trackSpring.target = target
    trackStiffness = stiffness
    if (reduced.value) {
      stopTrack()
      paintTrack(target)
      return
    }
    if (!trackFrame)
      trackFrame = requestAnimationFrame(advanceTrack)
  }

  function slotOffset(slot: number) {
    return `calc(${slot * 100}% + ${slot * slideGap}px) 0`
  }

  function showPreview(slide: DragPreview['slide'], slot: number) {
    const existing = previews.get(slot)
    if (existing?.slide === slide)
      return existing
    if (existing) {
      existing.image.remove()
      existing.element.remove()
    }
    const element = lightboxElement(track, 'ui-lightbox__slide ui-lightbox__drag-preview')
    element.inert = true
    element.style.translate = slotOffset(slot)
    const warm = warmed.get(slide.src)
    const img = warm && !warm.parentNode ? warm : new Image()
    const preview = { element, image: img, slide, decoded: false }
    img.hidden = true
    if (!slide.src) {
      previews.set(slot, preview)
      return preview
    }
    if (!img.hasAttribute('src'))
      img.src = slide.src
    void img.decode().then(() => {
      preview.decoded = true
      if (img.parentNode !== element)
        return
      img.hidden = false
      element.classList.toggle('is-expanded', Math.max(img.naturalWidth, img.naturalHeight) >= (options.upscaleImagesFrom ?? Infinity))
    }, () => {})
    element.append(img)
    previews.set(slot, preview)
    return preview
  }

  function updateTrackSlides() {
    const position = -trackSpring.value / (stage.clientWidth + slideGap)
    const first = Math.floor(position)
    const last = Math.ceil(position)
    for (const [slot, slide] of outgoing) {
      if (slot < first - 1 || slot > last + 1) {
        outgoing.delete(slot)
        slide.dispose()
      }
    }
    for (const [slot, preview] of previews) {
      if (slot < first || slot > last) {
        previews.delete(slot)
        preview.image.remove()
        preview.element.remove()
      }
    }
    for (let slot = first; slot <= last; slot++) {
      const target = index + slot
      if (!slot || outgoing.has(slot) || (options.loop === false && (target < 0 || target >= slides.length)))
        continue
      const slide = slides[resolveIndex(target)]
      if (slides.length > 1 && slide?.kind === 'image')
        showPreview(slide, slot)
    }
  }

  function shiftSlots<T extends { element: HTMLElement }>(items: Map<number, T>, direction: -1 | 1) {
    const current = [...items]
    items.clear()
    for (const [slot, item] of current) {
      item.element.style.translate = slotOffset(slot - direction)
      items.set(slot - direction, item)
    }
  }

  function takeIncoming(slide: DragPreview['slide'], direction: -1 | 1) {
    const previous = outgoing.get(direction)
    outgoing.delete(direction)
    if (previous?.slide === slide && previous.image?.complete && previous.image.naturalWidth) {
      previous.element.replaceChildren()
      return { element: previous.element, image: previous.image, slide, decoded: true }
    }
    previous?.dispose()
    const incoming = showPreview(slide, direction)
    previews.delete(direction)
    return incoming
  }

  function drag(offset: number) {
    if (phase !== 'open')
      return
    if (dragOrigin === undefined) {
      dragOrigin = trackSpring.value
      slideWidth = stage.clientWidth
      stopTrack()
    }
    const distance = slideWidth + slideGap
    const displacement = dragOrigin + Math.min(distance, Math.max(-distance, offset))
    const direction = displacement < 0 ? 1 : -1
    const next = resolveIndex(index + direction)
    const slide = slides[next]
    if (next !== index && slide?.kind === 'image') {
      paintTrack(displacement)
    }
    else {
      const resistance = slideWidth * -Math.expm1(-Math.abs(displacement) * 0.2 / (slideWidth || 1))
      paintTrack(Math.sign(displacement) * resistance)
    }
    if (trackSpring.value)
      updateTrackSlides()
  }

  function releaseDrag(direction?: -1 | 1, velocity = 0) {
    if (phase !== 'open' || dragOrigin === undefined)
      return
    dragOrigin = undefined
    if (direction) {
      const next = resolveIndex(index + direction)
      if (next !== index) {
        changeSlide(next, direction, velocity)
        return
      }
    }
    if (reduced.value)
      resetTrack()
    else
      moveTrack(0, previews.size ? 260 : 420)
  }

  function detachSlide() {
    slideLifetime.abort()
    pendingOriginal = undefined
    motion?.cancel()
    motion = undefined
    const previousImage = image
    previousImage?.destroy()
    image = undefined
    const cleanup = cleanupCustom
    cleanupCustom = undefined
    const element = slideElement
    return () => {
      if (previousImage && element.contains(previousImage.element)) {
        if (!previousImage.element.complete)
          previousImage.element.removeAttribute('src')
        previousImage.element.remove()
      }
      element.remove()
      cleanup?.()
    }
  }

  function animateImage(current: NonNullable<typeof image>, enter: boolean) {
    return animateLightboxImage(current, {
      enter,
      transition,
      origin: slides[index] === initial ? options.zoomFrom : undefined,
      reduced: reduced.value,
      duration: duration(),
    })
  }

  function setDismissOpacity(opacity: number) {
    root.classList.toggle('is-dismiss-dragging', phase === 'open' && opacity < 1)
    const value = String(opacity)
    for (const element of root.children) {
      if (element !== stage && element instanceof HTMLElement)
        element.style.setProperty('--ui-lightbox-drag-opacity', value)
    }
  }

  async function loadOriginal(current: NonNullable<typeof image>, slide: ImageSlide, source: LightboxOriginalSource) {
    const neighbor = originalPreloads.get(slide)
    const preload = neighbor?.source === source ? neighbor : undefined
    if (preload) {
      originalPreloads.delete(slide)
      preload.element.fetchPriority = 'auto'
    }
    const request = preload?.controller ?? new AbortController()
    pendingOriginal = request
    const { signal: lifetime } = slideLifetime
    const { signal } = request
    lifetime.addEventListener('abort', () => request.abort(lifetime.reason), { once: true })
    // Deliver original events after onReady/onChange, even for an immediately available URL.
    await Promise.resolve()
    if (signal.aborted)
      return
    options.onOriginalChange?.(api, { status: 'loading' }, signal)
    let state: LightboxOriginalState
    try {
      signal.throwIfAborted()
      const prepared = preload && await preload.result
      signal.throwIfAborted()
      const src = prepared ? prepared.src : typeof source === 'function' ? await source(signal) : source
      signal.throwIfAborted()
      if (src === undefined) {
        state = { status: 'preview' }
      }
      else {
        await displayOriginal(current, src, signal, prepared?.element)
        state = { status: 'ready' }
      }
    }
    catch (error) {
      state = { status: 'error', error }
    }
    if (signal.aborted)
      return
    pendingOriginal = undefined
    options.onOriginalChange?.(api, state, signal)
  }

  function mountSlide(first: boolean, incoming?: DragPreview) {
    const slide = slides[index]!
    slideLifetime = new AbortController()
    slideElement = incoming?.element ?? lightboxElement(track, 'ui-lightbox__slide')
    slideElement.classList.remove('ui-lightbox__drag-preview', 'is-expanded')
    slideElement.inert = false
    slideElement.style.visibility = ''
    if (slide.kind === 'custom') {
      cleanupCustom = slide.render(lightboxElement(slideElement, 'ui-lightbox__custom'))
    }
    else {
      image = mountLightboxImage(slideElement, slide, {
        source: incoming,
        gestureTarget: stage,
        readWheel,
        upscaleImagesFrom: options.upscaleImagesFrom,
        clickZoom,
        onDismiss: close,
        onDragEnd: releaseDrag,
        dragGeometry: () => ({ startOffset: dragOrigin ?? 0, pageDistance: slideWidth + slideGap }),
        onZoom: zoomed => options.onZoom?.(zoomed),
        onDrag: drag,
        onDismissDrag: setDismissOpacity,
      })
      warmed.delete(slide.src)
      const current = image
      const { signal } = slideLifetime
      if (slide.originalSrc !== undefined)
        void loadOriginal(current, slide, slide.originalSrc)
      if (first && transition !== 'none') {
        void current.whenReady(signal).then(() => {
          if (signal.aborted || phase !== 'open')
            return
          motion = animateImage(current, true)
        }, () => {})
      }
      else if (!first && !incoming && options.slideTransition !== 'none') {
        motion = slideElement.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced.value ? 120 : 200, easing: 'ease' })
      }
    }
  }

  function goTo(position: number) {
    if (phase !== 'open' || !Number.isInteger(position))
      return
    const next = resolveIndex(position)
    if (next === index)
      return
    changeSlide(next)
  }

  function changeSlide(next: number, direction?: -1 | 1, velocity = 0) {
    const previous = index
    const hadSlideFocus = slideElement.matches(':focus-within')
    let incoming: DragPreview | undefined
    const slide = slides[next]!
    if (direction && slide.kind === 'image')
      incoming = takeIncoming(slide, direction)
    const previousElement = slideElement
    const previousImage = image?.element
    const dispose = detachSlide()
    if (direction && incoming && !reduced.value) {
      shiftSlots(outgoing, direction)
      shiftSlots(previews, direction)
      outgoing.set(-direction, { element: previousElement, image: previousImage, slide: slides[previous]!, dispose })
      previousElement.inert = true
      previousElement.style.translate = slotOffset(-direction)
      incoming.element.style.translate = ''
      const distance = stage.clientWidth + slideGap
      paintTrack(trackSpring.value + direction * distance)
      trackSpring.velocity = velocity
      moveTrack(0, 260)
    }
    else {
      resetTrack()
      dispose()
      if (incoming)
        incoming.element.style.translate = ''
    }
    options.onZoom?.(false)
    previousSlide = slides[previous]
    index = next
    try {
      mountSlide(false, incoming)
      if (trackSpring.value)
        updateTrackSlides()
    }
    catch (cause) {
      destroy()
      throw cause
    }
    thumbs?.select(index)
    updateControls(index, slides.length, !!image)
    if (hadSlideFocus && !dialog.matches(':focus-within'))
      root.focus({ preventScroll: true })
    warmNeighbors()
    options.onChange?.(api, previous)
  }

  function insert(position: number, added: readonly LightboxSlide[]) {
    if (phase !== 'open' || !added.length)
      return
    const at = Math.max(0, Math.min(slides.length, Math.trunc(position) || 0))
    slides.splice(at, 0, ...added)
    if (at <= index)
      index += added.length
    thumbs?.insert(at, added.length)
    updateControls(index, slides.length, !!image)
    warmNeighbors()
  }

  function setSlides(next: readonly LightboxSlide[], selected: number) {
    if (phase !== 'open' || !next[selected])
      return
    const keep = slides[index] === next[selected]
    resetTrack()
    slides.length = 0
    for (const slide of next)
      slides.push(slide)
    thumbs?.reset(selected)
    previousSlide = undefined
    if (!keep) {
      changeSlide(selected)
      return
    }
    index = selected
    updateControls(index, slides.length, !!image)
    warmNeighbors()
  }

  function fadeChrome(enter: boolean) {
    chromeMotion.forEach(animation => animation.cancel())
    chromeMotion = [...root.children]
      .filter(element => element !== stage)
      .map(element => element.animate(
        enter ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: getComputedStyle(element).opacity }, { opacity: 0 }],
        { duration: enter && !reduced.value ? 350 : duration(), easing: 'ease', fill: enter ? 'none' : 'forwards' },
      ))
  }

  function close() {
    if (phase !== 'open')
      return
    phase = 'closing'
    root.classList.remove('is-dismiss-dragging')
    slideLifetime.abort()
    clearOriginalPreloads()
    options.onClose?.()
    if (!dialog.open || transition === 'none') {
      destroy()
      return
    }
    const interruptedSwipe = trackSpring.value !== 0
    stopTrack()
    motion?.cancel()
    if (image && !interruptedSwipe) {
      motion = animateImage(image, false)
    }
    else {
      motion = (interruptedSwipe ? track : slideElement).animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: duration(), fill: 'forwards' },
      )
    }
    root.classList.add('is-closing')
    fadeChrome(false)
    void motion.finished.then(destroy, destroy)
  }

  function destroy() {
    if (phase === 'destroyed')
      return
    phase = 'destroyed'
    clearOriginalPreloads()
    const heldFocus = dialog.matches(':focus-within')
    stopMotion()
    chromeMotion.forEach(animation => animation.cancel())
    try {
      resetTrack()
      if (slideElement)
        detachSlide()()
    }
    finally {
      thumbs?.destroy()
      warmed.clear()
      dialog.close()
      dialog.remove()
      options.onDestroy?.()
      if (heldFocus && trigger?.isConnected && !trigger.closest('[inert]'))
        trigger.focus({ preventScroll: true })
    }
  }

  dialog.addEventListener('close', destroy)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    if (!options.onKeydown)
      close()
  })
  dialog.addEventListener('keydown', (event) => {
    if (phase !== 'open' || event.defaultPrevented)
      return
    if (options.onKeydown) {
      options.onKeydown(event)
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return
    const target = event.composedPath()[0]
    if (event.key !== 'Escape' && target instanceof Element && target.closest('input, textarea, select, video, iframe, [contenteditable], [data-selectable]'))
      return
    if (['Escape', 'Delete', 'Backspace'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (options.navigation === 'custom')
      return
    const prev = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)
    if (!prev && !['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key))
      return
    event.preventDefault()
    goTo(index + (prev ? -1 : 1))
  })
  stage.addEventListener('click', (event) => {
    if (!event.defaultPrevented && slides[index]?.kind === 'custom' && event.target === slideElement)
      close()
  })
  stage.addEventListener('wheel', (event) => {
    if (phase !== 'open' || event.defaultPrevented)
      return
    const direction = image?.handleWheel(event)
    if (direction)
      goTo(index + direction)
  }, { passive: false })
  const tree = trigger?.getRootNode()
  const parent = tree instanceof ShadowRoot ? trigger?.closest('[data-theme]') ?? tree : document.body
  try {
    if (options.thumbnails) {
      strip = lightboxElement(root, 'ui-lightbox__thumbnails')
      thumbs = mountLightboxThumbnails(strip, slides, index, {
        onSelect: goTo,
        resolveSource: options.resolveThumbnail,
        focusFallback: root,
        onBrowse: (...args) => options.onThumbnailBrowse?.(...args),
      })
      let lastWheel = -Infinity
      strip.addEventListener('wheel', (event) => {
        event.preventDefault()
        if (phase !== 'open')
          return
        if (event.shiftKey) {
          thumbs?.scrollByWheel(event)
          return
        }
        const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
        if (!delta || event.timeStamp - lastWheel < 300)
          return
        lastWheel = event.timeStamp
        goTo(index + Math.sign(delta))
      }, { passive: false })
    }
    parent.append(dialog)
    dialog.showModal()
    thumbs?.measure()
    mountSlide(true)
    updateControls(index, slides.length, !!image)
    warmNeighbors()
    root.focus({ preventScroll: true })
    options.onReady?.(api)
    if (phase === 'open' && transition !== 'none')
      fadeChrome(true)
    return api
  }
  catch (cause) {
    destroy()
    throw cause
  }
}
