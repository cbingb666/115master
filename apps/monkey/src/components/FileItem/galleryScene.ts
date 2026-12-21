import type { fileKind } from './FileKindIcon'

export const iconGlow: Record<ReturnType<typeof fileKind>, string> = {
  folder: '#1888ff',
  video: '#48617e',
  image: '#ff897f',
  subtitle: '#8d9aff',
  archive: '#eeac45',
  audio: '#51c8be',
  document: '#fe6864',
  unknown: '#adb3bf',
}

const side = 32
const half = side / 2

function sample(image: HTMLImageElement, avatarCanvas?: HTMLCanvasElement) {
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height)
    return
  const canvas = avatarCanvas ?? document.createElement('canvas')
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx)
    return
  /** 与圆头像的 object-cover object-top 保持相同裁剪。 */
  const size = Math.min(width, height)
  try {
    if (avatarCanvas)
      ctx.drawImage(image, (width - size) / 2, 0, size, size, 0, 0, side, side)
    else
      ctx.drawImage(image, 0, 0, side, side)
    return ctx.getImageData(0, 0, side, side).data
  }
  catch {
    // 跨域封面可以显示但不能读像素。
    return undefined
  }
}

export function galleryScene(image: HTMLImageElement, avatarCanvas?: HTMLCanvasElement) {
  const pixels = sample(image, avatarCanvas)
  if (!pixels)
    return
  const zones = Array.from({ length: 4 }, () => ({ red: 0, green: 0, blue: 0, weight: 0 }))
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (avatarCanvas) {
        const radius = Math.hypot(x + 0.5 - half, y + 0.5 - half)
        if (radius < half * 0.8 || radius > half)
          continue
      }
      const zone = zones[(x < half ? 0 : 1) + (y < half ? 0 : 2)]
      const index = (y * side + x) * 4
      const alpha = pixels[index + 3]
      zone.red += pixels[index] * alpha
      zone.green += pixels[index + 1] * alpha
      zone.blue += pixels[index + 2] * alpha
      zone.weight += alpha
    }
  }

  let brightness = 0
  let chroma = 0
  const colors = zones.map(({ red, green, blue, weight }) => {
    if (!weight)
      return 'transparent'
    const rgb = [red / weight, green / weight, blue / weight]
    const mean = (red + green + blue) / (3 * weight)
    brightness += mean / 4
    chroma = Math.max(chroma, Math.max(...rgb) - Math.min(...rgb))
    const light = 82 + mean * 0.48
    const channels = rgb.map(value => Math.round(Math.min(255, Math.max(0, light + (value - mean) * 1.35))))
    return `rgb(${channels.join(' ')})`
  })
  const square = !avatarCanvas && Math.abs(image.naturalWidth / image.naturalHeight - 1) < 0.1
  return {
    '--top-left': colors[0],
    '--top-right': colors[1],
    '--bottom-left': colors[2],
    '--bottom-right': colors[3],
    '--strength': Math.min(square ? 0.56 : 0.85, brightness < 72 ? 0.64 : 1, chroma > 110 ? 0.58 : 1),
  }
}
