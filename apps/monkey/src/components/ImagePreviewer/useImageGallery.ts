import type { ImageLoader, ImageResource, LightboxInstance, LightboxSlide, useModalAdapter } from '@115master/ui'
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

  function open(images: GalleryImage[], startIndex: number, target: EventTarget | null, loader?: ImageLoader) {
    if (!images[startIndex] || !(target instanceof HTMLElement))
      return

    destroy()
    const zoomFrom = options.zoomFromThumbnail ? target.querySelector('img') ?? undefined : undefined
    let opened: LightboxInstance | undefined
    const resources = new Map<string, ImageResource>()
    function slide(image: GalleryImage): LightboxSlide {
      if (!loader)
        return { ...image, kind: 'image' }
      return {
        kind: 'image',
        alt: image.alt,
        src: '',
        async originalSrc(signal) {
          const cached = resources.get(image.src)
          if (cached)
            return cached.src
          const resource = await loader.load(image.src, signal)
          if (signal.aborted) {
            resource.dispose?.()
            return
          }
          resources.set(image.src, resource)
          return resource.src
        },
      }
    }
    openLightbox(images.map(slide), {
      thumbnails: !loader,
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
        resources.forEach(resource => resource.dispose?.())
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
