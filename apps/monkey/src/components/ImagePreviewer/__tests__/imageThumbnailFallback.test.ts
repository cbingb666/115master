// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageThumbnailFallback } from '../imageThumbnailFallback'

const decode = vi.fn<() => Promise<void>>()
const drawImage = vi.fn()
const createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>()
const revokeObjectURL = vi.fn<(url: string) => void>()
const canvases: HTMLCanvasElement[] = []
const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode')

function setup(count = 1) {
  const createThumbnail = (index: number) => {
    const button = document.createElement('button')
    const image = document.createElement('img')
    image.className = 'is-lazyloading'
    image.src = `https://thumbnail.example/image-${index}.jpg`
    button.append(image)
    document.body.append(button)
    return image
  }
  const thumbnails = Array.from({ length: count }, (_, index) => createThumbnail(index))
  const source = document.createElement('img')
  source.src = 'blob:displayed-original'
  const controller = new AbortController()
  const fallback = createImageThumbnailFallback()
  return {
    fallback,
    source,
    controller,
    image: (index = 0) => thumbnails[index]!,
    detach(index: number) { thumbnails[index]?.parentElement?.remove() },
    remount(index: number) {
      thumbnails[index]?.parentElement?.remove()
      const image = createThumbnail(index)
      image.src = fallback.resolve(String(index), image) ?? image.src
      thumbnails[index] = image
    },
    reuse: (index = 0) => fallback.reuse(String(index), () => thumbnails[index], source, controller.signal),
  }
}

async function reuse(fixture: ReturnType<typeof setup>, index = 0) {
  const result = fixture.reuse(index)
  await vi.advanceTimersByTimeAsync(0)
  await result
}

beforeEach(() => {
  vi.useFakeTimers()
  canvases.length = 0
  decode.mockReset().mockResolvedValue(undefined)
  drawImage.mockReset()
  createObjectURL.mockReset().mockImplementation(() => `blob:local-thumbnail-${createObjectURL.mock.calls.length}`)
  revokeObjectURL.mockReset()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  })
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode })
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(2048)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1536)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvases.push(this)
    return { drawImage } as unknown as CanvasRenderingContext2D
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['thumbnail'], { type: 'image/webp' })))
})

afterEach(() => {
  document.body.replaceChildren()
  if (originalDecode)
    Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecode)
  else
    delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('底部缩略图复用已显示原图', () => {
  it('已经就绪的缩略图保持原节点与地址，不生成本地图', async () => {
    const fixture = setup()
    const image = fixture.image()
    image.className = 'is-lazyloaded'
    const src = image.src
    await reuse(fixture)
    expect(fixture.image()).toBe(image)
    expect(image.src).toBe(src)
    expect(drawImage).not.toHaveBeenCalled()
    expect(createObjectURL).not.toHaveBeenCalled()
    fixture.fallback.dispose()
  })

  it('直连原图无法读取像素时用预览地址补底栏，不复制或重下原图', async () => {
    const fixture = setup()
    fixture.source.src = 'https://cdn.example/original'
    const preview = 'https://thumbnail.example/photo_480.jpg'
    const result = fixture.fallback.reuse('0', () => fixture.image(), fixture.source, fixture.controller.signal, preview)
    await vi.advanceTimersByTimeAsync(0)
    await result
    expect(fixture.image().src).toBe(preview)
    expect(drawImage).not.toHaveBeenCalled()
    fixture.fallback.dispose()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('等待中的缩略图使用有界小图，保留原按钮和图片节点', async () => {
    const fixture = setup()
    const image = fixture.image()
    const button = image.parentElement
    await reuse(fixture)
    expect(fixture.image()).toBe(image)
    expect(image.parentElement).toBe(button)
    expect(image.src).toBe('blob:local-thumbnail-1')
    expect(image.classList.contains('is-lazyloaded')).toBe(true)
    expect(image.classList.contains('is-lazyloading')).toBe(false)
    expect(drawImage).toHaveBeenCalledWith(fixture.source, 0, 0, 256, 192)
    expect(canvases[0]!.width).toBe(0)
    expect(canvases[0]!.height).toBe(0)
    fixture.fallback.dispose()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-thumbnail-1')
  })

  it('切图在生成开始前取消时，不缩放或改变原缩略图', async () => {
    const fixture = setup()
    const src = fixture.image().src
    const result = fixture.reuse()
    fixture.controller.abort()
    await result
    expect(fixture.image().src).toBe(src)
    expect(drawImage).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    fixture.fallback.dispose()
  })

  it.each(['abort', 'dispose'] as const)('编码期间 %s，迟到结果不替换图片并释放画布', async (action) => {
    let encoded!: BlobCallback
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(callback => encoded = callback)
    const fixture = setup()
    const src = fixture.image().src
    const result = fixture.reuse()
    await vi.advanceTimersByTimeAsync(0)
    if (action === 'abort')
      fixture.controller.abort()
    else
      fixture.fallback.dispose()
    encoded(new Blob(['thumbnail']))
    await result
    expect(fixture.image().src).toBe(src)
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(canvases[0]!.width).toBe(0)
    expect(canvases[0]!.height).toBe(0)
    fixture.fallback.dispose()
  })

  it('关闭时取消本地小图解码并撤销尚未接入的 URL', async () => {
    decode.mockImplementationOnce(() => new Promise(() => {}))
    const fixture = setup()
    const src = fixture.image().src
    const result = fixture.reuse()
    await vi.advanceTimersByTimeAsync(0)
    expect(createObjectURL).toHaveBeenCalledOnce()
    fixture.fallback.dispose()
    await result
    expect(fixture.image().src).toBe(src)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-thumbnail-1')
    expect(canvases[0]!.width).toBe(0)
  })

  it.each(['encode', 'decode', 'display'] as const)('本地图 %s 失败时保留或恢复 CDN 地址', async (stage) => {
    if (stage === 'encode')
      vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(callback => callback(null))
    if (stage === 'decode')
      decode.mockRejectedValueOnce(new Error('示例本地图解码失败'))
    if (stage === 'display')
      decode.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('示例缩略图显示失败'))
    const fixture = setup()
    const src = fixture.image().src
    await reuse(fixture)
    expect(fixture.image().src).toBe(src)
    if (stage === 'encode')
      expect(createObjectURL).not.toHaveBeenCalled()
    else
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-thumbnail-1')
    fixture.fallback.dispose()
  })

  it('迟到的 CDN error 不隐藏已显示的本地小图', async () => {
    const fixture = setup()
    const image = fixture.image()
    // 原生 Lazyload 的监听先于本地回退注册。
    image.addEventListener('error', () => image.classList.add('has-lazyerror'))
    await reuse(fixture)
    image.dispatchEvent(new Event('error'))
    expect(image.src).toBe('blob:local-thumbnail-1')
    expect(image.classList.contains('has-lazyerror')).toBe(false)
    expect(image.classList.contains('is-lazyloaded')).toBe(true)
    fixture.fallback.dispose()
  })

  it('离开可见窗口后再次挂载同一文件时复用已生成的本地图', async () => {
    const fixture = setup()
    await reuse(fixture)
    const first = fixture.image()
    fixture.remount(0)
    expect(fixture.image()).not.toBe(first)
    expect(fixture.image().src).toBe('blob:local-thumbnail-1')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    fixture.fallback.dispose()
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:local-thumbnail-1')
  })

  it('最多保留 32 张本地图，只驱逐已卸载项，重新浏览时仍能加载 CDN 缩略图', async () => {
    const fixture = setup(33)
    const first = fixture.image()
    const remote = first.src
    for (let index = 0; index < 32; index++)
      await reuse(fixture, index)
    await reuse(fixture, 32)
    expect(createObjectURL).toHaveBeenCalledTimes(32)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    expect(fixture.image(32).src).toBe('https://thumbnail.example/image-32.jpg')

    fixture.detach(0)
    await reuse(fixture, 32)
    expect(createObjectURL).toHaveBeenCalledTimes(33)
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:local-thumbnail-1')
    expect(first.hasAttribute('src')).toBe(false)
    fixture.remount(0)
    expect(fixture.image().src).toBe(remote)
    expect(fixture.image().classList.contains('is-lazyloading')).toBe(true)
    expect(fixture.image(1).src).toBe('blob:local-thumbnail-2')

    fixture.fallback.dispose()
    expect(revokeObjectURL).toHaveBeenCalledTimes(33)
  })
})
