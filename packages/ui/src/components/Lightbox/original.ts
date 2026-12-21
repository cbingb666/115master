import type { LightboxImage, LightboxOriginalSource } from './types'
import { watch } from 'vue'
import { useReducedMotion } from '../../motion'
import { decodeImage, withImagePerformance } from './imagePerformance'

function resolveSource(src: string, base: string) {
  try {
    return new URL(src, base)
  }
  catch {
    return undefined
  }
}

function loadImage(image: HTMLImageElement, src: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    function cleanup() {
      image.removeEventListener('load', load)
      image.removeEventListener('error', error)
      signal.removeEventListener('abort', abort)
    }
    function load() {
      cleanup()
      resolve()
    }
    function error() {
      cleanup()
      reject(new DOMException('图片无法显示', 'EncodingError'))
    }
    function abort() {
      cleanup()
      image.removeAttribute('src')
      reject(signal.reason)
    }
    image.addEventListener('load', load)
    image.addEventListener('error', error)
    signal.addEventListener('abort', abort, { once: true })
    image.src = src
  })
}

export function preloadOriginal(source: LightboxOriginalSource, document: Document) {
  const controller = new AbortController()
  const { signal } = controller
  const element = document.createElement('img')
  element.decoding = 'async'
  element.fetchPriority = 'low'
  signal.addEventListener('abort', () => element.removeAttribute('src'), { once: true })
  const result = Promise.resolve().then(async () => {
    signal.throwIfAborted()
    const src = typeof source === 'function' ? await source(signal) : source
    signal.throwIfAborted()
    if (typeof src === 'string')
      await loadImage(element, src, signal)
    return { src, element }
  }).catch(() => {
    element.removeAttribute('src')
    return undefined
  })
  return { source, controller, element, result }
}

/** Replace the displayed pixels in place, preserving layout, zoom and pan. */
export async function displayOriginal(image: LightboxImage & { reload: (src: string) => void, adopt: (image: HTMLImageElement) => void }, source: string | HTMLImageElement, signal: AbortSignal, preloaded?: HTMLImageElement): Promise<void> {
  const { element: content, viewport } = image
  const supplied = typeof source === 'string' ? undefined : source
  const src = typeof source === 'string' ? source : source.src
  function ensureAttached(activeSignal: AbortSignal) {
    activeSignal.throwIfAborted()
    if (!viewport.isConnected || image.state === 'destroyed')
      throw new DOMException('图片预览已取消', 'AbortError')
  }

  ensureAttached(signal)
  const previousSrc = content.getAttribute('src')
  const resolved = resolveSource(src, content.baseURI)
  if (previousSrc === src || content.src === resolved?.href) {
    await image.whenReady(signal)
    ensureAttached(signal)
    return
  }

  const remote = resolved?.protocol === 'https:' || resolved?.protocol === 'http:'
  const reducedMotion = useReducedMotion()
  const prepared = supplied ?? (preloaded?.crossOrigin === content.crossOrigin ? preloaded : undefined)
  const overlay = prepared ?? content.ownerDocument.createElement('img')
  if (!prepared) {
    overlay.decoding = 'async'
    overlay.crossOrigin = content.crossOrigin
  }
  overlay.alt = ''
  overlay.setAttribute('aria-hidden', 'true')
  overlay.className = 'ui-lightbox-image__upgrade'
  let animation: Animation | undefined
  let stopWatchingAbort: (() => void) | undefined
  let stopWatchingMotion: (() => void) | undefined
  let replaced: 'pending' | 'ready' | undefined
  const display = async (activeSignal: AbortSignal) => {
    const abort = () => {
      animation?.cancel()
      overlay.remove()
    }
    activeSignal.addEventListener('abort', abort, { once: true })
    stopWatchingAbort = () => activeSignal.removeEventListener('abort', abort)
    if (!remote && !prepared)
      overlay.src = src
    await decodeImage(overlay, activeSignal)
    ensureAttached(activeSignal)
    // An original that decodes first can complete the initial layout.
    if (supplied && image.state !== 'ready')
      return
    if (!supplied && image.setPendingImage(src)) {
      replaced = 'pending'
      await image.whenReady(activeSignal)
      return
    }
    await image.whenReady(activeSignal)
    ensureAttached(activeSignal)
    viewport.append(overlay)
    const easing = getComputedStyle(viewport).getPropertyValue('--ui-ease-standard').trim() || 'ease'
    animation = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reducedMotion.value ? 0 : 240,
      easing,
      fill: 'forwards',
    })
    stopWatchingMotion = watch(reducedMotion, (reduced) => {
      if (reduced && animation && animation.playState !== 'idle')
        animation.finish()
    }, { flush: 'sync' })
    await animation.finished.catch((cause: unknown) => {
      activeSignal.throwIfAborted()
      throw cause
    })
    ensureAttached(activeSignal)
    if (supplied)
      return
    // Firefox can keep decoding the old source. The faded-in overlay covers the swap.
    content.removeAttribute('src')
    content.src = src
    replaced = 'ready'
    await decodeImage(content, activeSignal)
  }
  try {
    if (remote && !prepared) {
      // Monitor decoding after the image data arrives, including on slow connections.
      await loadImage(overlay, src, signal)
      ensureAttached(signal)
    }
    await withImagePerformance(display, signal)
    ensureAttached(signal)
    if (supplied)
      image.adopt(supplied)
    image.updateControls()
  }
  catch (cause) {
    const currentSrc = content.getAttribute('src')
    if (replaced && image.state !== 'destroyed' && (currentSrc === src || currentSrc === null)) {
      if (previousSrc === null)
        content.removeAttribute('src')
      else if (replaced === 'pending')
        image.reload(previousSrc)
      else
        content.src = previousSrc
    }
    throw cause
  }
  finally {
    stopWatchingAbort?.()
    stopWatchingMotion?.()
    animation?.cancel()
    if (image.element !== overlay)
      overlay.remove()
    if (!supplied)
      overlay.removeAttribute('src')
  }
}
