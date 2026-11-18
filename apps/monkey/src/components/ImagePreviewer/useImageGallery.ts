import type { useModalAdapter } from '@115master/ui'
import type { CarouselSlide, FancyboxInstance, FancyboxOptions } from '@fancyapps/ui/dist/fancybox/'
import { useReducedMotion } from '@115master/ui'
import { Fancybox } from '@fancyapps/ui/dist/fancybox/'
import { onBeforeUnmount, watch } from 'vue'
import '@fancyapps/ui/dist/fancybox/fancybox.css'

type GalleryImage = Pick<CarouselSlide, 'alt'> & { src: string }

export function useImageGallery(options: {
  modal?: ReturnType<typeof useModalAdapter>
  zoomFromThumbnail?: boolean
} = {}) {
  const reducedMotion = useReducedMotion()
  let instance: FancyboxInstance | undefined

  function destroy() {
    instance?.destroy()
  }

  function open(images: GalleryImage[], startIndex: number, target: EventTarget | null) {
    if (!images[startIndex] || !(target instanceof HTMLElement))
      return

    destroy()
    const slowUpdate = window.matchMedia('(update: slow)').matches
    const thumbEl = options.zoomFromThumbnail ? target.querySelector('img') ?? undefined : undefined
    function motionOptions(): Pick<FancyboxOptions, 'zoomEffect' | 'showClass' | 'hideClass' | 'fadeEffect'> {
      const zoomEffect = !!thumbEl && !reducedMotion.value && !slowUpdate
      return {
        zoomEffect,
        showClass: slowUpdate ? false : zoomEffect ? 'f-zoomInUp' : 'f-fadeIn',
        hideClass: slowUpdate ? false : zoomEffect ? 'f-zoomOutDown' : 'f-fadeOut',
        fadeEffect: !slowUpdate,
      }
    }

    const stopMotionWatch = watch(reducedMotion, (reduced) => {
      if (!instance)
        return
      Object.assign(instance.getOptions(), motionOptions())
      const container = instance.getContainer()
      container?.style.setProperty('--f-transition-duration', reduced ? '120ms' : '')
      if (reduced) {
        for (const element of container?.querySelectorAll('.f-zoomInUp, .f-zoomOutDown') ?? [])
          element.getAnimations?.().forEach(animation => animation.finish())
      }
    }, { flush: 'sync' })

    Fancybox.show(images.map((image, index) => ({
      ...image,
      type: 'image',
      thumbEl: index === startIndex ? thumbEl : undefined,
    })), {
      startIndex,
      triggerEl: target,
      ...motionOptions(),
      mainStyle: reducedMotion.value ? { '--f-transition-duration': '120ms' } : {},
      Carousel: {
        Thumbs: false,
        Toolbar: { display: { left: ['counter'], middle: [], right: ['close'] } },
      },
      on: {
        init: api => instance = api,
        ready: api => options.modal?.open({ close: () => api.close(), element: api.getContainer() }),
        destroy: () => {
          instance = undefined
          stopMotionWatch()
          options.modal?.settle()
        },
      },
    })
  }

  onBeforeUnmount(destroy)
  return { open, destroy }
}
