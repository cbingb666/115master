import type PhotoSwipeLightbox from 'photoswipe/lightbox'
import type { Ref } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'

export function usePhotoSwipeMotion(lightbox: Readonly<Ref<PhotoSwipeLightbox | null>>) {
  const reducedMotion = useReducedMotion()
  watch(lightbox, (current, _, onCleanup) => {
    if (!current)
      return
    const gallery = current
    /** PhotoSwipe 会修改传入的 options；在首次构造前保留调用方的标准动效设置。 */
    const standard = {
      showHideAnimationType: gallery.options.showHideAnimationType ?? 'zoom',
      showHideOpacity: gallery.options.showHideOpacity,
      showAnimationDuration: gallery.options.showAnimationDuration ?? 333,
      hideAnimationDuration: gallery.options.hideAnimationDuration ?? 333,
      zoomAnimationDuration: gallery.options.zoomAnimationDuration ?? 333,
    }
    let finishPendingTransition = false
    let disposed = false
    function applyMotion() {
      if (disposed)
        return
      const instance = gallery.pswp
      if (!instance)
        return
      const slowUpdate = window.matchMedia('(update: slow)').matches
      Object.assign(instance.options, standard, slowUpdate
        ? { showHideAnimationType: 'none', zoomAnimationDuration: 0 }
        : reducedMotion.value
          ? { showHideAnimationType: 'fade', showAnimationDuration: 120, hideAnimationDuration: 120 }
          : {})
      if (!reducedMotion.value)
        return
      if ((instance.opener.isOpening || instance.opener.isClosing) && !instance.animations.activeAnimations.length)
        finishPendingTransition = true
      /** 开闭过渡可以提前完成；isPan 标记的直接缩放和平移仍由图库负责。 */
      for (const animation of [...instance.animations.activeAnimations]) {
        const props = animation.props
        if (!('target' in props) || props.isPan)
          continue
        if (props.transform !== undefined)
          props.target.style.transform = props.transform
        if (props.opacity !== undefined)
          props.target.style.opacity = props.opacity
        instance.animations.stop(animation)
      }
    }
    function settlePendingTransition() {
      queueMicrotask(() => {
        if (!finishPendingTransition || !reducedMotion.value || disposed)
          return
        finishPendingTransition = false
        applyMotion()
      })
    }
    /** 构造阶段的系统偏好覆盖发生在 beforeOpen 之前，在公开事件处应用用户的最终选择。 */
    gallery.on('beforeOpen', applyMotion)
    gallery.on('openingAnimationStart', settlePendingTransition)
    gallery.on('closingAnimationStart', settlePendingTransition)
    const stop = watch(reducedMotion, applyMotion, { flush: 'sync' })
    onCleanup(() => {
      disposed = true
      stop()
      gallery.off('beforeOpen', applyMotion)
      gallery.off('openingAnimationStart', settlePendingTransition)
      gallery.off('closingAnimationStart', settlePendingTransition)
    })
  }, { immediate: true, flush: 'sync' })
}
