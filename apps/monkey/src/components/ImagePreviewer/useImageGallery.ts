import type { LightboxInstance, LightboxSlide, useModalAdapter } from '@115master/ui'
import { openLightbox } from '@115master/ui'
import { onBeforeUnmount } from 'vue'

type GalleryImage = Pick<Extract<LightboxSlide, { kind: 'image' }>, 'src' | 'alt'>

export function useImageGallery(options: {
  modal?: ReturnType<typeof useModalAdapter>
  zoomFromThumbnail?: boolean
} = {}) {
  let instance: LightboxInstance | undefined

  function destroy() {
    instance?.destroy()
  }

  function open(images: GalleryImage[], startIndex: number, target: EventTarget | null) {
    if (!images[startIndex] || !(target instanceof HTMLElement))
      return

    destroy()
    const zoomFrom = options.zoomFromThumbnail ? target.querySelector('img') ?? undefined : undefined
    let opened: LightboxInstance | undefined
    openLightbox(images.map(image => ({ ...image, kind: 'image' })), {
      startIndex,
      trigger: target,
      zoomFrom,
      transition: window.matchMedia('(update: slow)').matches ? 'none' : undefined,
      onReady(api) {
        opened = api
        instance = api
        options.modal?.open({ close: () => api.close(), element: api.element })
      },
      onDestroy() {
        if (instance === opened) {
          instance = undefined
          options.modal?.settle()
        }
      },
    })
  }

  onBeforeUnmount(destroy)
  return { open, destroy }
}
