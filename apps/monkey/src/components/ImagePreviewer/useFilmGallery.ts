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
    if (!picture.src && picture.load) {
      try {
        const loaded = await picture.load(signal)
        if (signal.aborted)
          return
        if (!loaded)
          return fail(picture)
        const src = typeof loaded === 'string' ? loaded : URL.createObjectURL(loaded)
        if (typeof loaded !== 'string')
          signal.addEventListener('abort', () => URL.revokeObjectURL(src), { once: true })
        image.setPendingImage(src)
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
