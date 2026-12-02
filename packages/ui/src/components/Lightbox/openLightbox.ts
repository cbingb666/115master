import type { LightboxInstance, LightboxOptions, LightboxOriginalSource, LightboxOriginalState, LightboxSlide } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'
import { lightboxElement, mountLightboxControls } from './controls'
import { mountLightboxImage } from './image'
import { displayOriginal, preloadOriginal } from './original'
import { mountLightboxThumbnails } from './thumbnails'
import { animateLightboxImage } from './transition'

type ImageSlide = Extract<LightboxSlide, { kind: 'image' }>

/** Opens a native modal immediately. Each mounted slide owns its content until the next selection. */
export function openLightbox(items: readonly LightboxSlide[], options: LightboxOptions = {}): LightboxInstance {
  if (!items.length)
    throw new RangeError('A lightbox requires at least one slide')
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
  let phase: 'open' | 'closing' | 'destroyed' = 'open'
  let image: ReturnType<typeof mountLightboxImage> | undefined
  let cleanupCustom: (() => void) | void
  let slideElement: HTMLElement
  let slideLifetime = new AbortController()
  let pendingOriginal: AbortController | undefined
  let thumbs: ReturnType<typeof mountLightboxThumbnails> | undefined
  let strip: HTMLElement | undefined
  let dragged: HTMLElement | undefined
  let draggedIndex: number | undefined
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
    cancelOriginal() {
      if (pendingOriginal && !slideLifetime.signal.aborted) {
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

  function clearDrag() {
    dragged?.remove()
    dragged = undefined
    draggedIndex = undefined
    slideElement.style.translate = ''
  }

  function drag(offset: number) {
    if (phase !== 'open')
      return
    if (!offset) {
      clearDrag()
      return
    }
    const direction = offset < 0 ? 1 : -1
    const next = resolveIndex(index + direction)
    const slide = slides[next]
    if (next === index || slide?.kind !== 'image') {
      clearDrag()
      slideElement.style.translate = `${offset / 3}px 0`
      return
    }
    if (draggedIndex !== next) {
      clearDrag()
      draggedIndex = next
      dragged = lightboxElement(stage, 'ui-lightbox__drag-preview')
      dragged.inert = true
      dragged.setAttribute('aria-hidden', 'true')
      const img = new Image()
      img.onload = () => {
        if (Math.max(img.naturalWidth, img.naturalHeight) >= (options.upscaleImagesFrom ?? Infinity))
          img.classList.add('is-expanded')
      }
      img.src = slide.src
      dragged.append(img)
    }
    slideElement.style.translate = `${offset}px 0`
    if (dragged)
      dragged.style.translate = `calc(${direction * 100}% + ${offset + direction * 17}px) 0`
  }

  function disposeSlide() {
    slideLifetime.abort()
    pendingOriginal = undefined
    motion?.cancel()
    motion = undefined
    clearDrag()
    image?.destroy()
    image = undefined
    const cleanup = cleanupCustom
    cleanupCustom = undefined
    slideElement.remove()
    cleanup?.()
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
    const value = String(opacity)
    for (const element of root.querySelectorAll<HTMLElement>(
      ':scope > :is(.ui-lightbox__backdrop, .ui-lightbox__toolbar, .ui-lightbox__button, .ui-lightbox__thumbnails)',
    )) {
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

  function mountSlide(first: boolean) {
    const slide = slides[index]!
    slideLifetime = new AbortController()
    slideElement = lightboxElement(stage, 'ui-lightbox__slide')
    if (slide.kind === 'custom') {
      cleanupCustom = slide.render(lightboxElement(slideElement, 'ui-lightbox__custom'))
    }
    else {
      image = mountLightboxImage(slideElement, slide, {
        upscaleImagesFrom: options.upscaleImagesFrom,
        onDismiss: close,
        onNavigate: direction => goTo(index + direction),
        onZoom: zoomed => options.onZoom?.(zoomed),
        onDrag: drag,
        onDismissDrag: setDismissOpacity,
      })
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
      else if (!first && options.slideTransition !== 'none') {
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
    const previous = index
    const hadSlideFocus = slideElement.matches(':focus-within')
    disposeSlide()
    options.onZoom?.(false)
    previousSlide = slides[previous]
    index = next
    try {
      mountSlide(false)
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
    slideLifetime.abort()
    clearOriginalPreloads()
    options.onClose?.()
    if (!dialog.open)
      return
    if (transition === 'none') {
      destroy()
      return
    }
    motion?.cancel()
    if (image)
      motion = animateImage(image, false)
    else
      motion = slideElement.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration(), fill: 'forwards' })
    root.classList.add('is-closing')
    fadeChrome(false)
    void motion.finished.then(destroy, () => {})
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
      if (slideElement)
        disposeSlide()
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
    close()
  })
  dialog.addEventListener('keydown', (event) => {
    if (phase !== 'open' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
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
    const prev = ['ArrowLeft', 'ArrowUp', 'PageDown'].includes(event.key)
    if (!prev && !['ArrowRight', 'ArrowDown', 'PageUp'].includes(event.key))
      return
    event.preventDefault()
    goTo(index + (prev ? -1 : 1))
  })
  stage.addEventListener('click', (event) => {
    if (!event.defaultPrevented && slides[index]?.kind === 'custom' && event.target === slideElement)
      close()
  })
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
