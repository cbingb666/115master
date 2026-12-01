import type { LightboxImage } from '@115master/ui'
import type { OriginalImageResult } from './originalImage'
import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'
import { decodePreviewImage, withImagePerformance } from './imagePerformance'

/** 保留已显示图片的布局、缩放与平移，原位替换像素。 */
export async function transitionImage(image: LightboxImage, src: string, signal: AbortSignal, result: Pick<OriginalImageResult, 'original' | 'onDisplayFailure'>) {
  signal.throwIfAborted()
  const { element: content, viewport } = image
  if (content.src === src) {
    await image.whenReady(signal)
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
    if (result.original && image.setPendingImage(src)) {
      await image.whenReady(activeSignal)
      return viewport.isConnected
    }
    await image.whenReady(activeSignal)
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
    // Firefox 的 decode() 可能仍绑定上一张图。此时已完成渐变的原图覆盖着内容层。
    content.removeAttribute('src')
    content.src = src
    await decodePreviewImage(content, activeSignal)
    activeSignal.throwIfAborted()
    return true
  }
  try {
    const updated = result.original ? await withImagePerformance(display, signal) : await display(signal)
    if (updated)
      image.updateControls()
    return updated
  }
  catch (cause) {
    // 旧请求取消后不能覆盖另一张图片的新内容。
    if (image.state !== 'destroyed' && (content.getAttribute('src') === src || content.getAttribute('src') === '')) {
      if (!image.setPendingImage(previousSrc))
        content.src = previousSrc
    }
    if (!signal.aborted)
      result.onDisplayFailure?.()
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
