import { resize } from './resize.ts'

export interface CompressOptions {
  maxWidth?: number
  maxHeight?: number
  quality?: number
  type?: string
}

/**
 * 使用 Canvas 将图片 Blob 压缩为指定尺寸和格式
 */
export async function compress(blob: Blob, options: CompressOptions = {}): Promise<Blob> {
  const {
    maxWidth = 200,
    maxHeight = 200,
    quality = 0.8,
    type = 'image/jpeg',
  } = options

  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('图片加载失败'))
      img.src = url
    })

    const canvas = document.createElement('canvas')
    const { width, height } = resize(img.width, img.height, maxWidth, maxHeight)
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx)
      throw new Error('无法获取 Canvas 上下文')
    ctx.drawImage(img, 0, 0, width, height)
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result)
          resolve(result)
        else
          reject(new Error('图片压缩失败'))
      }, type, quality)
    })
  }
  finally {
    URL.revokeObjectURL(url)
  }
}
