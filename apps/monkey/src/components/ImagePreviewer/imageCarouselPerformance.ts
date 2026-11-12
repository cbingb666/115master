import type { CarouselInstance, CarouselSlide } from '@fancyapps/ui/dist/fancybox/'

/** 首次打开与分页追加后都按当前图片居中，不随缩略图数量切换成整组居中。 */
export function centerImageThumbnailSlides(carousel: CarouselInstance) {
  const options = carousel.getOptions()
  const slidesPerPage = options.slidesPerPage
  options.slidesPerPage = (instance) => {
    // modern 的原回调还初始化裁剪与位移所需的尺寸，不能直接替换成数值 1。
    if (typeof slidesPerPage === 'function')
      slidesPerPage(instance)
    return 1
  }
}

/** 保留原生 modern 缩略图的进度算法，省去非循环列表不需要的全列表求和。 */
export function optimizeImageCarousel(carousel: CarouselInstance) {
  const original = carousel.getPageProgress
  const progress: typeof original = (index = carousel.getPageIndex(), ignoreInfinite) => {
    if (carousel.isInfinite())
      return original(index, ignoreInfinite)
    const page = carousel.getPages()[index]
    if (!page)
      return index > carousel.getPageIndex() ? -1 : 1
    return (carousel.getPosition() - page.pos) / (page.dim + carousel.getGapDim()) || 0
  }
  carousel.getPageProgress = progress
  return () => {
    if (carousel.getPageProgress === progress)
      carousel.getPageProgress = original
  }
}

/** Fancyapps 6 的 Thumbs 逐张转发 addSlide；合并同一同步批次，保留原生渲染与 Sync。 */
export function batchImageSlideUpdates(carousel: CarouselInstance, update: () => void, browsingThumbnails = false) {
  const thumbs = carousel.getPlugins().Thumbs?.getCarousel()
  if (!thumbs) {
    update()
    return
  }
  const add = thumbs.add
  const goTo = thumbs.goTo
  const preservePosition = thumbs.getPage()?.slides.length === 1
  const anchor = browsingThumbnails && !preservePosition ? thumbs.getVisibleSlides()[0] : undefined
  const position = thumbs.getPosition()
  const offset = anchor?.offset ?? 0
  // Sync 会在主图索引变化和缩略列表 refresh 时跟随主图；批次接入不属于用户选图。
  if (preservePosition || anchor)
    thumbs.goTo = () => {}
  const pending: { slides: Partial<CarouselSlide>[], position: number }[] = []
  let count = thumbs.getSlides().length
  thumbs.add = (slides, position = count) => {
    const batch = Array.isArray(slides) ? slides : [slides]
    pending.push({ slides: batch, position })
    count += batch.length
    return thumbs
  }
  try {
    update()
  }
  finally {
    thumbs.add = add
    try {
      if (pending.length) {
        const start = pending[0]!.position
        let next = start
        const contiguous = pending.every((batch) => {
          const matches = batch.position === next
          next += batch.slides.length
          return matches
        })
        if (contiguous)
          add(pending.flatMap(batch => batch.slides), start)
        else
          pending.forEach(batch => add(batch.slides, batch.position))
        if (anchor) {
          // 全部缩略图原本都能放下时只有边界回弹；扩成长条后从原位置继续拖动。
          thumbs.getTween()?.pause()
          thumbs.setPosition(position + anchor.offset - offset)
        }
        // 主列表的 render 早于缩略图批次落地，补齐原生裁剪与位移，不改动画或模板。
        carousel.emit('render', carousel.getVisibleSlides())
      }
    }
    finally {
      thumbs.goTo = goTo
    }
  }
}
