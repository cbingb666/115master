import type { LightboxImage, LightboxOptions } from './types'

function thumbnailTransform(thumb: HTMLImageElement, target: DOMRect, viewportScale: number) {
  const bounds = thumb.getBoundingClientRect()
  if (!bounds.width || !bounds.height || !target.width || !target.height
    || bounds.bottom <= 0 || bounds.right <= 0 || bounds.left >= window.innerWidth || bounds.top >= window.innerHeight) {
    return
  }
  let { width, height } = bounds
  const fit = getComputedStyle(thumb).objectFit
  if (thumb.naturalWidth && thumb.naturalHeight && (fit === 'contain' || fit === 'scale-down')) {
    const scale = Math.min(width / thumb.naturalWidth, height / thumb.naturalHeight, fit === 'scale-down' ? 1 : Infinity)
    width = thumb.naturalWidth * scale
    height = thumb.naturalHeight * scale
  }
  if (Math.abs(width / height - target.width / target.height) > 0.1)
    return
  const x = bounds.left + bounds.width / 2 - target.x - target.width / 2
  const y = bounds.top + bounds.height / 2 - target.y - target.height / 2
  return `translate(${x / viewportScale}px, ${y / viewportScale}px) scale(${width / target.width})`
}

export function animateLightboxImage(image: LightboxImage, options: {
  enter: boolean
  transition: LightboxOptions['transition']
  origin?: HTMLImageElement
  reduced: boolean
  duration: number
}) {
  const zoom = options.transition === 'zoom' && !options.reduced
  const viewportTransform = zoom ? getComputedStyle(image.viewport).transform : 'none'
  const viewportScale = viewportTransform === 'none' ? 1 : new DOMMatrixReadOnly(viewportTransform).a
  const thumb = zoom && options.origin?.isConnected
    ? thumbnailTransform(options.origin, image.viewport.getBoundingClientRect(), viewportScale)
    : undefined
  const frames = [
    { opacity: thumb ? 1 : 0, transform: thumb ?? (zoom ? `scale(.975) translateY(${16 / viewportScale}px)` : 'none') },
    { opacity: 1, transform: 'none' },
  ]
  return image.element.animate(options.enter ? frames : frames.reverse(), {
    duration: options.duration,
    easing: 'ease',
    fill: options.enter ? 'none' : 'forwards',
  })
}
