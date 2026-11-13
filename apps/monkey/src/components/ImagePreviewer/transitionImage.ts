import type { PanzoomInstance } from '@fancyapps/ui/dist/fancybox/'
import type { OriginalImageResult } from './originalImage'
import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'
import { decodePreviewImage, withImagePerformance } from './imagePerformance'

function waitForReady(panzoom: PanzoomInstance, signal: AbortSignal) {
  signal.throwIfAborted()
  // 已显示的图片保留布局；首次显示可以由先解码完成的原图建立布局。
  if (panzoom.getState() === 3)
    return Promise.resolve()
  if (panzoom.getState() === 2 || panzoom.getState() === 4)
    return Promise.reject(new Error('图片无法显示'))
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      panzoom.off('ready', ready)
      panzoom.off('destroy', abort)
      panzoom.off('error', abort)
      signal.removeEventListener('abort', abort)
    }
    function ready() {
      cleanup()
      resolve()
    }
    function abort() {
      cleanup()
      reject(new DOMException('图片预览已取消', 'AbortError'))
    }
    panzoom.on('ready', ready)
    panzoom.on('destroy', abort)
    panzoom.on('error', abort)
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** 只更新可见像素层；保留 Panzoom 的占位图、手势状态和当前变换。 */
export async function transitionImage(panzoom: PanzoomInstance, src: string, signal: AbortSignal, result?: Pick<OriginalImageResult, 'original' | 'onDisplayFailure'>) {
  signal.throwIfAborted()
  const content = panzoom.getContent()
  const viewport = panzoom.getViewport()
  if (!(content instanceof HTMLImageElement) || !viewport)
    return false
  if (content.src === src) {
    await waitForReady(panzoom, signal)
    return true
  }

  const reducedMotion = useReducedMotion()
  const overlay = new Image()
  overlay.decoding = 'async'
  overlay.alt = ''
  overlay.setAttribute('aria-hidden', 'true')
  overlay.className = 'app-image-upgrade'
  const previousSrc = content.src
  let animation: Animation | undefined
  let cleanup = () => {}
  let stopMotion = () => {}
  const display = async (activeSignal: AbortSignal) => {
    const abort = () => {
      animation?.cancel()
      overlay.remove()
    }
    activeSignal.addEventListener('abort', abort, { once: true })
    cleanup = () => activeSignal.removeEventListener('abort', abort)
    overlay.src = src
    await decodePreviewImage(overlay, activeSignal)
    activeSignal.throwIfAborted()
    if (!viewport.isConnected)
      return false
    // 原图已解码但预览仍未显示或已失败时，直接完成首次布局。
    // 若预览先就绪，则继续沿用下面的原位渐变，保留用户的缩放与平移。
    if (result?.original !== false && panzoom.setPendingImage(src)) {
      await waitForReady(panzoom, activeSignal)
      return viewport.isConnected
    }
    await waitForReady(panzoom, activeSignal)
    activeSignal.throwIfAborted()
    viewport.append(overlay)
    const easing = getComputedStyle(viewport).getPropertyValue('--ui-ease-standard').trim() || 'ease'
    animation = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reducedMotion.value ? 0 : 240,
      easing,
      fill: 'forwards',
    })
    stopMotion = watch(reducedMotion, (reduced) => {
      if (reduced && animation && animation.playState !== 'idle')
        animation.finish()
    }, { flush: 'sync' })
    await animation.finished.catch((cause: unknown) => {
      activeSignal.throwIfAborted()
      throw cause
    })
    activeSignal.throwIfAborted()
    if (!viewport.isConnected)
      return false
    content.src = src
    await decodePreviewImage(content, activeSignal)
    activeSignal.throwIfAborted()
    return true
  }
  try {
    const updated = result?.original === false ? await display(signal) : await withImagePerformance(display, signal)
    if (!updated)
      return false
    // 通过实际显示检测后才扩大缩放范围，保留布局、缩放与平移。
    content.width = Math.max(content.width, overlay.naturalWidth)
    content.height = Math.max(content.height, overlay.naturalHeight)
    panzoom.updateControls()
    return true
  }
  catch (cause) {
    // 旧请求取消后不能覆盖另一张图片的新内容。
    if (content.getAttribute('src') === src || content.getAttribute('src') === '') {
      if (!panzoom.setPendingImage(previousSrc))
        content.src = previousSrc
    }
    if (!signal.aborted)
      result?.onDisplayFailure?.()
    throw cause
  }
  finally {
    cleanup()
    stopMotion()
    animation?.cancel()
    overlay.remove()
    overlay.src = ''
  }
}
