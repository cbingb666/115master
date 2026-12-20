import type { LightboxInstance, LightboxSlide } from '@115master/ui'
import type { GalleryPicture, GalleryRowData } from '../FileItem/gallery'
import { openLightbox, useModalAdapter } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, nextTick, onBeforeUnmount, shallowReactive, watch } from 'vue'

type Slide = Extract<LightboxSlide, { kind: 'image' }> & { id: string }

export function pictureLabel(picture: GalleryPicture, index: number) {
  return picture.seconds === undefined ? `剧照 ${index + 1}` : `截帧 ${format.durationFromSeconds(picture.seconds)}`
}

export function useFilmGallery(data: () => GalleryRowData, name: () => string) {
  const modal = useModalAdapter()
  const broken = shallowReactive(new Map<string, string | undefined>())
  const pictures = computed(() => (data().pictures ?? []).filter(item =>
    (item.src || item.load) && (!broken.has(item.id) || broken.get(item.id) !== item.src),
  ))
  let viewer: LightboxInstance | undefined
  let slides: Slide[] = []
  let request: AbortController | undefined
  let toolbar: { heading: HTMLElement, counter: HTMLElement, retry: HTMLButtonElement } | undefined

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
    if (!viewer)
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
    return { id: item.id, kind: 'image', src: item.src ?? '', thumbnail: item.src }
  }

  function updateHeading(index: number) {
    const picture = pictures.value[index]
    if (picture && toolbar) {
      const { heading, counter } = toolbar
      heading.textContent = `${name()} · ${pictureLabel(picture, index)}`
      counter.textContent = data().incomplete ? `${index + 1} · 还有更多` : `${index + 1}/${slides.length}`
    }
  }

  async function display(api: LightboxInstance) {
    request?.abort()
    request = new AbortController()
    const { signal } = request
    const picture = pictures.value[api.index]
    const image = api.image
    if (!picture || !image || !toolbar)
      return
    const { retry } = toolbar
    retry.hidden = true
    updateHeading(api.index)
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
        if (!signal.aborted)
          retry.hidden = false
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
    if (!viewer)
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
    updateHeading(index)
  })

  function open(index: number, trigger: HTMLElement) {
    const { signal } = data()
    if (!pictures.value[index] || signal?.aborted)
      return
    viewer?.destroy()
    slides = pictures.value.map(makeSlide)
    const row = trigger.closest('[data-file-list-index]')
    openLightbox(slides, {
      trigger,
      className: 'app-image-preview gallery-viewer',
      startIndex: index,
      loop: false,
      transition: 'none',
      upscaleImagesFrom: 1,
      clickZoom: 2,
      thumbnails: true,
      resolveThumbnail(position, image) {
        const picture = pictures.value[position]
        if (picture && !picture.src && picture.load) {
          thumbnails.set(picture.id, image)
          queueMicrotask(fillThumbnails)
        }
        return picture?.src
      },
      download: true,
      fullscreen: true,
      toolbarStart(element) {
        const heading = document.createElement('span')
        heading.className = 'block truncate text-sm'
        const counter = document.createElement('small')
        const group = document.createElement('div')
        group.className = 'min-w-0'
        group.append(heading, counter)
        const retry = document.createElement('button')
        retry.textContent = '图片暂不可用，重试'
        retry.onclick = () => viewer && void display(viewer)
        toolbar = { heading, counter, retry }
        element.append(group, retry)
      },
      onReady(api) {
        viewer = api
        data().onViewerChange?.(true)
        signal?.addEventListener('abort', api.destroy, { once: true })
        modal.open({ close: api.close, element: api.element })
        void display(api)
      },
      onChange: display,
      onDestroy() {
        if (viewer)
          signal?.removeEventListener('abort', viewer.destroy)
        request?.abort()
        request = undefined
        for (const task of loads.values())
          task.controller.abort()
        loads.clear()
        thumbnails.clear()
        loading.clear()
        modal.settle()
        data().onViewerChange?.(false)
        if (toolbar)
          toolbar.retry.onclick = null
        toolbar = undefined
        viewer = undefined
        slides = []
        void nextTick(() => {
          if (!trigger.isConnected && !viewer)
            row?.querySelector<HTMLElement>('[data-gallery-name]')?.focus({ preventScroll: true })
        })
      },
    })
  }

  onBeforeUnmount(() => viewer?.destroy())
  return { pictures, open, fail }
}
