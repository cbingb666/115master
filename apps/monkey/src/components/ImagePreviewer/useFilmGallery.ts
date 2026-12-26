import type { LightboxInstance, LightboxSlide } from '@115master/ui'
import type { GalleryPicture, GalleryRowData } from '../FileItem/gallery'
import { format } from '@115master/utils'
import { computed, nextTick, onScopeDispose, shallowReactive, watch } from 'vue'
import { useImageViewer } from './useImageViewer'

type Slide = Extract<LightboxSlide, { kind: 'image' }> & { id: string, picture: GalleryPicture }

export function pictureLabel(picture: GalleryPicture, index: number) {
  return picture.seconds === undefined ? `剧照 ${index + 1}` : `截帧 ${format.durationFromSeconds(picture.seconds)}`
}

export function useFilmGallery(data: () => GalleryRowData, name: () => string) {
  const { open: openViewer, updateControls } = useImageViewer()
  const broken = shallowReactive(new Map<string, string | undefined>())
  const pictures = computed(() => (data().pictures ?? []).filter(item =>
    (item.src || item.load) && (!broken.has(item.id) || broken.get(item.id) !== item.src),
  ))
  let viewer: LightboxInstance | undefined
  let slides: Slide[] = []
  let request: AbortController | undefined
  let retry: (() => void) | undefined

  /** 大图和虚拟缩略条共用读取。最多并发两张缩略图，为当前大图留出名额。 */
  const loads = new Map<string, { controller: AbortController, result: Promise<string | null> }>()
  const thumbnails = new Map<string, HTMLImageElement>()
  const loading = new Set<string>()

  function load(picture: GalleryPicture) {
    const cached = loads.get(picture.id)
    if (cached)
      return cached.result
    const controller = new AbortController()
    const { signal } = controller
    const result = picture.load!(signal).then((value) => {
      signal.throwIfAborted()
      if (!value || typeof value === 'string')
        return value
      const src = URL.createObjectURL(value)
      signal.addEventListener('abort', () => URL.revokeObjectURL(src), { once: true })
      return src
    }).catch((error) => {
      if (!signal.aborted)
        loads.delete(picture.id)
      throw error
    })
    loads.set(picture.id, { controller, result })
    return result
  }

  function fillThumbnails() {
    if (!viewer || request?.signal.aborted)
      return
    const current = slides[viewer.index]?.id
    for (const [id, image] of thumbnails) {
      if (!image.isConnected)
        thumbnails.delete(id)
    }
    for (const [id, task] of loads) {
      if (id !== current && !thumbnails.has(id)) {
        task.controller.abort()
        loads.delete(id)
      }
    }
    for (const picture of pictures.value) {
      if (loading.size >= 2)
        break
      const { id } = picture
      const image = thumbnails.get(id)
      if (!image || image.hasAttribute('src') || loading.has(id) || !picture.load || image.dataset.failed)
        continue
      const active = viewer
      loading.add(id)
      void load(picture).then((src) => {
        if (active !== viewer || image !== thumbnails.get(id))
          return
        if (src)
          image.src = src
        else
          fail(picture)
      }).catch(() => {
        image.dataset.failed = 'true'
      }).finally(() => {
        if (active === viewer) {
          loading.delete(id)
          fillThumbnails()
        }
      })
    }
  }

  function fail(picture: GalleryPicture) {
    if (!pictures.value.some(item => item.id === picture.id && item.src === picture.src))
      return
    broken.set(picture.id, picture.src)
    data().onPictureError?.(picture.id)
  }

  function makeSlide(item: GalleryPicture): Slide {
    return { id: item.id, picture: item, kind: 'image', src: item.src ?? '', thumbnail: item.src }
  }

  function pictureAt(index: number) {
    const slide = slides[index]
    return slide && (pictures.value.find(item => item.id === slide.id) ?? slide.picture)
  }

  async function display(api: LightboxInstance) {
    request?.abort()
    request = new AbortController()
    const { signal } = request
    const picture = pictureAt(api.index)
    const image = api.image
    if (!picture || !image)
      return
    retry = undefined
    if (data().incomplete && api.index === slides.length - 1)
      data().onMorePictures?.()
    queueMicrotask(fillThumbnails)
    if (!picture.src && picture.load) {
      try {
        const loaded = await load(picture)
        if (signal.aborted)
          return
        if (!loaded)
          return fail(picture)
        const thumb = thumbnails.get(picture.id)
        if (thumb)
          thumb.src = loaded
        image.setPendingImage(loaded)
      }
      catch {
        if (!signal.aborted) {
          retry = () => {
            void display(api)
            updateControls()
          }
          updateControls()
        }
        return
      }
    }
    try {
      await image.whenReady(signal)
    }
    catch {
      if (!signal.aborted)
        fail(picture)
    }
  }

  watch([pictures, name, () => data().incomplete], () => {
    if (!viewer || request?.signal.aborted)
      return
    const current = slides[viewer.index]!
    const previous = new Map(slides.map(slide => [slide.id, slide]))
    const next = pictures.value.map((item) => {
      const slide = previous.get(item.id)
      return slide && (slide === current || slide.src === (item.src ?? '')) ? slide : makeSlide(item)
    })
    let index = next.indexOf(current)
    if (index === -1) {
      if (!broken.has(current.id) || !next.length) {
        viewer.destroy()
        return
      }
      index = Math.min(viewer.index, next.length - 1)
    }
    if (slides.length !== next.length || next.some((slide, i) => slides[i] !== slide)) {
      slides = next
      viewer.setSlides(next, index)
    }
    updateControls()
  })

  function cancelLoads() {
    request?.abort()
    for (const task of loads.values())
      task.controller.abort()
    loads.clear()
  }

  function open(index: number, trigger: HTMLElement) {
    const { signal } = data()
    if (!pictures.value[index] || signal?.aborted)
      return
    viewer?.destroy()
    slides = pictures.value.map(makeSlide)
    const row = trigger.closest('[data-file-list-index]')
    openViewer(slides, {
      trigger,
      startIndex: index,
      status(position) {
        const picture = pictureAt(position)!
        return {
          itemId: picture.id,
          name: `${name()} · ${pictureLabel(picture, position)}`,
          position: data().incomplete ? `${position + 1} · 还有更多` : `${position + 1}/${slides.length}`,
          previousDisabled: position === 0,
          nextDisabled: position === slides.length - 1,
          hideNavigation: slides.length === 1 && !data().incomplete,
          retry,
        }
      },
      resolveThumbnail(position, image) {
        const picture = pictureAt(position)
        if (picture && !picture.src && picture.load) {
          thumbnails.set(picture.id, image)
          queueMicrotask(fillThumbnails)
        }
        return picture?.src
      },
      onReady(api) {
        viewer = api
        data().onViewerChange?.(true)
        signal?.addEventListener('abort', api.destroy, { once: true })
        void display(api)
      },
      onChange: display,
      onClose: cancelLoads,
      onDestroy() {
        if (viewer)
          signal?.removeEventListener('abort', viewer.destroy)
        cancelLoads()
        request = undefined
        thumbnails.clear()
        loading.clear()
        data().onViewerChange?.(false)
        retry = undefined
        viewer = undefined
        slides = []
        void nextTick(() => {
          if (!trigger.isConnected && !viewer)
            row?.querySelector<HTMLElement>('[data-gallery-name]')?.focus({ preventScroll: true })
        })
      },
    })
  }

  onScopeDispose(() => viewer?.destroy())
  function openById(id: string, trigger: HTMLElement) {
    open(pictures.value.findIndex(item => item.id === id), trigger)
  }

  return { pictures, open, openById, fail }
}
