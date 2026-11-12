import type { PanzoomInstance } from '@fancyapps/ui/dist/fancybox/'

/** 同一预览窗口的图片共用画布尺寸，翻图时不反复强制计算整个浮层布局。 */
const viewportSizes = new WeakMap<HTMLElement, { width: number, height: number }>()

/** 在首次显示前建立适合窗口的画布，原图只负责替换画布里的像素。 */
export function prepareImageLayout(panzoom: PanzoomInstance) {
  const content = panzoom.getContent()
  const wrapper = panzoom.getWrapper()
  const container = panzoom.getContainer()
  if (!(content instanceof HTMLImageElement) || !wrapper || !content.naturalWidth || !content.naturalHeight)
    return

  const image = content
  const thumbnailWidth = content.naturalWidth
  const thumbnailHeight = content.naturalHeight
  /** 480 是当前预览图的请求边长。小于这个尺寸的图片保留实际大小。 */
  const canFillWindow = Math.max(thumbnailWidth, thumbnailHeight) >= 480

  function fit(availableWidth: number, availableHeight: number) {
    if (availableWidth <= 0 || availableHeight <= 0)
      return
    const ratio = Math.min(availableWidth / thumbnailWidth, availableHeight / thumbnailHeight, canFillWindow ? Infinity : 1)
    const width = thumbnailWidth * ratio
    const height = thumbnailHeight * ratio
    // Panzoom 会把 wrapper 的最大尺寸限制为 content 的逻辑尺寸。
    // 逻辑尺寸至少覆盖适应窗口的画布，升级时再扩展原生像素缩放范围。
    if (Number(image.getAttribute('width') || thumbnailWidth) < width || Number(image.getAttribute('height') || thumbnailHeight) < height) {
      /** HTMLImageElement 的尺寸属性是整数；整倍数避免各边分别取整改变纵横比。 */
      const logicalRatio = Math.ceil(Math.max(1, ratio))
      image.width = thumbnailWidth * logicalRatio
      image.height = thumbnailHeight * logicalRatio
    }
    const nextWidth = `${width}px`
    const nextHeight = `${height}px`
    if (wrapper.style.width !== nextWidth)
      wrapper.style.width = nextWidth
    if (wrapper.style.height !== nextHeight)
      wrapper.style.height = nextHeight
  }

  const viewport = container.parentElement
  let size = viewport && viewportSizes.get(viewport)
  if (!size) {
    const style = getComputedStyle(container)
    size = {
      width: container.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight),
      height: container.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom),
    }
    if (viewport)
      viewportSizes.set(viewport, size)
  }
  fit(size.width, size.height)
  /** 使用浏览器已计算好的 content box；逐张读 clientWidth 会在尺寸写入之间强制重排。 */
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      if (viewport && entry.contentRect.width > 0 && entry.contentRect.height > 0)
        viewportSizes.set(viewport, { width: entry.contentRect.width, height: entry.contentRect.height })
      fit(entry.contentRect.width, entry.contentRect.height)
    }
  })
  observer.observe(container)
  panzoom.on('destroy', () => {
    observer.disconnect()
    wrapper.style.width = ''
    wrapper.style.height = ''
  })
}
