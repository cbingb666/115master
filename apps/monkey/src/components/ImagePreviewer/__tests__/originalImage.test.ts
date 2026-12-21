import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOriginalImageLoader, readOriginalDownload } from '../originalImage'

const boundary = vi.hoisted(() => ({ resolve: vi.fn(), fetch: vi.fn(), gm: vi.fn(), decode: vi.fn(), schedule: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { webApiFilesDownload: boundary.resolve } } }))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: boundary.gm } }))
vi.mock('../previewRequests', () => ({ schedulePreviewRequest: boundary.schedule }))

function item(id = '1', extension = 'png', size = 33): Share.Entity.FileItem {
  return { fc: 1, fid: id, pc: `pick-${id}`, sha: `hash-${id}`, n: `图片${id}.${extension}`, s: size, u: `https://img.example/${id}.jpg` } as Share.Entity.FileItem
}

function png(width = 800, height = 600, animated = false, size = 33) {
  const bytes = new ArrayBuffer(animated ? 53 : size)
  const view = new DataView(bytes)
  view.setUint32(0, 0x89504E47)
  view.setUint32(4, 0x0D0A1A0A)
  view.setUint32(8, 13)
  view.setUint32(12, 0x49484452)
  view.setUint32(16, width)
  view.setUint32(20, height)
  if (animated) {
    view.setUint32(33, 8)
    view.setUint32(37, 0x6163544C)
  }
  return bytes
}

const loaders: ReturnType<typeof createOriginalImageLoader>[] = []
function setup(options?: Parameters<typeof createOriginalImageLoader>[0]) {
  const loader = createOriginalImageLoader(options)
  loaders.push(loader)
  return loader
}
let now = Date.now()

const images: (EventTarget & { src: string })[] = []
async function requestedImage() {
  await vi.waitFor(() => expect(images[0]?.src).toBe('https://download.example/image'))
  return images[0]!
}

beforeEach(() => {
  images.length = 0
  vi.resetAllMocks()
  now += 120_000
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.stubGlobal('fetch', boundary.fetch)
  vi.stubGlobal('Image', class extends EventTarget {
    naturalWidth = 2160
    naturalHeight = 1620
    src = ''
    decoding = ''
    decode = boundary.decode
    constructor() {
      super()
      images.push(this)
    }

    removeAttribute() {
      this.src = ''
    }
  })
  boundary.schedule.mockImplementation((task: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal) => {
    signal.throwIfAborted()
    return task(signal)
  })
  boundary.resolve.mockResolvedValue({ url: { url: 'https://download.example/image' } })
  boundary.fetch.mockImplementation(async () => new Response(png()))
  boundary.gm.mockImplementation(async () => new Response(png()))
  boundary.decode.mockResolvedValue(undefined)
})

afterEach(() => {
  loaders.splice(0).forEach(loader => loader.dispose())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('原文件图片预览', () => {
  it('直接读取原图，完整数据不经过脚本管理器', async () => {
    const photo = await setup().load(item(), new AbortController().signal)
    expect(photo.original).toBe(true)
    expect(boundary.fetch).toHaveBeenCalledOnce()
    expect(boundary.gm).not.toHaveBeenCalled()
  })

  it('跨域不能读取 JPEG 时预取并复用同一张图片，不重取地址或二进制', async () => {
    const loader = setup()
    const signal = new AbortController().signal
    const next = item('next', 'jpg')
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    const preload = loader.prefetch(next, signal)
    const image = await requestedImage()
    image.dispatchEvent(new Event('load'))
    expect(await preload).toMatchObject({ original: true, image })
    expect(await loader.load(next, signal)).toBe(await preload)
    expect(boundary.resolve).toHaveBeenCalledOnce()
    expect(boundary.fetch).toHaveBeenCalledOnce()
    expect(boundary.gm).not.toHaveBeenCalled()
    expect(boundary.decode).not.toHaveBeenCalled()
  })

  it('直连 JPEG 在加载途中取消时释放图片，不再发请求', async () => {
    const loader = setup()
    const controller = new AbortController()
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    const pending = loader.load(item('next', 'jpg'), controller.signal)
    const image = await requestedImage()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(image.src).toBe('')
    expect(boundary.gm).not.toHaveBeenCalled()
  })

  it('原图传输超时后取消直连，不重试同一请求', async () => {
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    const pending = setup().load(item('slow', 'jpeg'), new AbortController().signal)
    const image = await requestedImage()
    deadline.abort(new DOMException('timeout', 'TimeoutError'))
    expect(await pending).toMatchObject({ original: false })
    expect(image.src).toBe('')
    expect(boundary.gm).not.toHaveBeenCalled()
  })

  it('拒绝超过像素上限的跨域 JPEG，不重试下载', async () => {
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    const pending = setup().load(item('huge', 'jpg'), new AbortController().signal)
    const image = await requestedImage()
    Object.defineProperty(image, 'naturalWidth', { value: 100000 })
    image.dispatchEvent(new Event('load'))
    expect(await pending).toMatchObject({ original: false })
    expect(boundary.gm).not.toHaveBeenCalled()
  })

  it('直连已返回过期错误时不再请求原图', async () => {
    boundary.fetch.mockResolvedValueOnce(new Response(null, { status: 403 }))
    expect((await setup().load(item('expired', 'jpg'), new AbortController().signal)).original).toBe(false)
    expect(images).toHaveLength(0)
    expect(boundary.gm).not.toHaveBeenCalled()
  })

  it('无法直接读取 PNG 时仍检查兼容请求的动图标记', async () => {
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    boundary.gm.mockResolvedValueOnce(new Response(png(400, 300, true)))
    expect((await setup().load(item(), new AbortController().signal)).original).toBe(false)
    expect(boundary.gm).toHaveBeenCalledOnce()
  })

  it('兼容请求丢块后不把可解码的文件头当作完整原图', async () => {
    boundary.fetch.mockRejectedValueOnce(new TypeError('CORS'))
    boundary.gm.mockResolvedValueOnce(new Response(png()))
    const result = await setup().load(item('short', 'png', 1024), new AbortController().signal)
    expect(result.original).toBe(false)
    expect(boundary.gm).toHaveBeenCalledOnce()
  })

  it('设备未上报内存时也允许高分辨率原图进入实际显示检测', async () => {
    boundary.fetch.mockResolvedValueOnce(new Response(png(9000, 4000, false, 16 * 1024 * 1024)))
    const result = await setup().load(item('large-photo', 'png', 16 * 1024 * 1024), new AbortController().signal)
    expect(result.original).toBe(true)
  })

  it('按需获取真实文件、合并重复加载并复用短期缓存，关闭时释放 blob', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const loader = setup()
    expect(boundary.resolve).not.toHaveBeenCalled()
    const signal = new AbortController().signal
    const [first, duplicate] = await Promise.all([loader.load(item(), signal), loader.load(item(), signal)])
    expect(first).toMatchObject({ src: expect.stringMatching(/^blob:/), original: true })
    expect(duplicate).toEqual(first)
    expect(await loader.load(item(), signal)).toEqual(first)
    expect(boundary.resolve).toHaveBeenCalledExactlyOnceWith('pick-1', expect.any(AbortSignal))
    expect(boundary.fetch).toHaveBeenCalledTimes(1)
    loader.dispose()
    expect(revoke).toHaveBeenCalledWith(first.src)
  })

  it('在调用 API 前跳过大文件、未知体积及设备不能安全处理的格式', async () => {
    const loader = setup()
    const signal = new AbortController().signal
    for (const file of [item('large', 'png', 65 * 1024 * 1024), item('unknown', 'jpg', 0), item('raw', 'heic'), item('gif', 'gif')]) {
      expect(await loader.load(file, signal)).toMatchObject({ original: false, reason: expect.any(String) })
    }
    expect(await loader.load({ ...item('bounded', 'png', 65 * 1024 * 1024), u: 'https://img.example/photo_100.jpg' }, signal)).toMatchObject({ src: 'https://img.example/photo_480.jpg', original: false })
    expect(boundary.resolve).not.toHaveBeenCalled()
  })

  it('解码前拒绝高像素图、动图及错误文件内容', async () => {
    const loader = setup()
    const signal = new AbortController().signal
    boundary.fetch.mockResolvedValueOnce(new Response(png(20_000, 20_000)))
      .mockResolvedValueOnce(new Response(png(800, 600, true)))
      .mockResolvedValueOnce(new Response('not an image'))
    for (const id of ['large', 'animated', 'invalid'])
      expect(await loader.load(item(id), signal)).toMatchObject({ original: false })
    expect(boundary.decode).not.toHaveBeenCalled()
  })

  it('显示失败短期缓存回退，不重复请求，也不暂停其他图片', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const loader = setup()
    const signal = new AbortController().signal
    const result = await loader.load(item(), signal)
    // 实际显示层承担解码检测，不额外创建探测图片。
    expect(boundary.decode).not.toHaveBeenCalled()
    result.onDisplayFailure?.()
    expect(revoke).toHaveBeenCalledWith(result.src)
    expect(await loader.load(item(), signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
    expect(await loader.load(item('2'), signal)).toMatchObject({ original: true })
    now += 61_000
    vi.mocked(Date.now).mockReturnValue(now)
    const retry = await loader.load(item(), signal)
    expect(retry.original).toBe(true)
    result.onDisplayFailure?.()
    expect(await loader.load(item(), signal)).toBe(retry)
  })

  it('链接接口失败后停止本预览的后续原图请求，不切换端点重试', async () => {
    const loader = setup()
    boundary.resolve.mockRejectedValueOnce(Object.assign(new Error('稍后再试'), { action: 'retry' }))
    const signal = new AbortController().signal
    expect(await loader.load(item(), signal)).toMatchObject({ original: false })
    expect(await loader.load(item('2'), signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
    expect(boundary.fetch).not.toHaveBeenCalled()
  })

  it('取消过期解析后不再拉取原图，重新访问同一文件可重新加载', async () => {
    let finish!: (value: { url: { url: string } }) => void
    boundary.resolve.mockReturnValueOnce(new Promise(resolve => finish = resolve))
    const loader = setup()
    const controller = new AbortController()
    const loading = loader.load(item(), controller.signal)
    const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(boundary.resolve).toHaveBeenCalledTimes(1))
    controller.abort()
    finish({ url: { url: 'https://download.example/stale.png' } })
    await rejected
    expect(boundary.fetch).not.toHaveBeenCalled()
    expect(await loader.load(item(), new AbortController().signal)).toMatchObject({ original: true })
  })

  it('关闭预览会取消进行中的文件传输', async () => {
    let transferSignal: AbortSignal | undefined
    boundary.fetch.mockImplementationOnce((_url: string, options: { signal: AbortSignal }) => {
      transferSignal = options.signal
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    })
    const loader = setup()
    const loading = loader.load(item(), new AbortController().signal)
    const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(transferSignal).toBeDefined())
    loader.dispose()
    expect(transferSignal!.aborted).toBe(true)
    await rejected
  })
})

describe('相邻原图预加载', () => {
  it('预取的 JPEG 缺失中间数据时保留预览图，下一张完整原图仍可加载', async () => {
    const loader = setup()
    const signal = new AbortController().signal
    const next = { ...item('next', 'jpg', 1024), u: 'https://img.example/next_100.jpg' }
    const partial = Uint8Array.of(0xFF, 0xD8, 0xFF, 0xC0, 0, 7, 8, 0, 60, 0, 80, 0xFF, 0xD9)
    boundary.fetch.mockResolvedValueOnce(new Response(partial))

    await loader.prefetch(next, signal)
    expect(await loader.load(next, signal)).toMatchObject({ original: false, src: 'https://img.example/next_480.jpg' })
    expect(boundary.gm).not.toHaveBeenCalled()
    expect(await loader.load(item('after'), signal)).toMatchObject({ original: true })
  })

  it('预取不解码，切为当前图时复用 blob，不再次请求接口或下载', async () => {
    const loader = setup()
    const preload = await loader.prefetch(item('next'), new AbortController().signal)
    loader.setCurrent(item('next'))
    expect(await loader.load(item('next'), new AbortController().signal)).toBe(preload)
    expect(preload.original).toBe(true)
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
    expect(boundary.fetch).toHaveBeenCalledTimes(1)
    expect(boundary.decode).not.toHaveBeenCalled()
  })

  it('前台接管排队预取时提升优先级，取消预取消费者不会取消共享加载', async () => {
    let execute!: () => void
    let priority!: () => string
    let queuedSignal!: AbortSignal
    boundary.schedule.mockImplementationOnce((task: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal, options: { priority: () => string }) => {
      priority = options.priority
      queuedSignal = signal
      return new Promise((resolve, reject) => {
        execute = () => task(signal).then(resolve, reject)
      })
    })
    const loader = setup()
    const background = new AbortController()
    const preloading = loader.prefetch(item(), background.signal)
    const cancelled = expect(preloading).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(boundary.schedule).toHaveBeenCalledTimes(1))
    expect(priority()).toBe('background')
    loader.setCurrent(item())
    background.abort()
    expect(queuedSignal.aborted).toBe(false)
    const foreground = loader.load(item(), new AbortController().signal)
    expect(priority()).toBe('foreground')
    execute()
    await cancelled
    expect(await foreground).toMatchObject({ original: true })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
  })

  it('取消前台消费者不误杀尚在等待的预取消费者', async () => {
    let finish!: (value: { url: { url: string } }) => void
    boundary.resolve.mockReturnValueOnce(new Promise(resolve => finish = resolve))
    const loader = setup()
    const background = loader.prefetch(item(), new AbortController().signal)
    await vi.waitFor(() => expect(boundary.resolve).toHaveBeenCalledTimes(1))
    const controller = new AbortController()
    const foreground = loader.load(item(), controller.signal)
    const cancelled = expect(foreground).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await cancelled
    expect(boundary.resolve.mock.calls[0]![1].aborted).toBe(false)
    finish({ url: { url: 'https://download.example/shared.png' } })
    expect(await background).toMatchObject({ original: true })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
  })

  it('切离尚未被前台接管的预取会取消无人使用的请求', async () => {
    let transferSignal: AbortSignal | undefined
    boundary.fetch.mockImplementationOnce((_url: string, options: { signal: AbortSignal }) => {
      transferSignal = options.signal
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    })
    const loader = setup()
    const controller = new AbortController()
    const preloading = loader.prefetch(item(), controller.signal)
    const cancelled = expect(preloading).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(transferSignal).toBeDefined())
    loader.setCurrent(item())
    controller.abort()
    await cancelled
    expect(transferSignal!.aborted).toBe(false)
    loader.setCurrent(item('different'))
    expect(transferSignal!.aborted).toBe(true)
  })

  it('缓存最多八项，预取和过期清理不会撤销正在显示的原图', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const loader = setup()
    const signal = new AbortController().signal
    const current = await loader.load(item('current'), signal)
    for (let number = 1; number <= 9; number++)
      await loader.prefetch(item(String(number)), signal)
    expect(revoke).toHaveBeenCalledTimes(2)
    expect(revoke).not.toHaveBeenCalledWith(current.src)
    expect(await loader.load(item('current'), signal)).toBe(current)
    expect(boundary.resolve).toHaveBeenCalledTimes(10)
    now += 61_000
    vi.mocked(Date.now).mockReturnValue(now)
    await loader.prefetch(item('after-expiration'), signal)
    expect(revoke).not.toHaveBeenCalledWith(current.src)
    loader.dispose()
    expect(revoke).toHaveBeenCalledWith(current.src)
  })

  it('预算不足的后台请求不调用 API，切为当前图后仍能加载并独占预算', async () => {
    const loader = setup({ maxCacheBytes: 96 })
    const signal = new AbortController().signal
    boundary.fetch.mockResolvedValueOnce(new Response(png(800, 600, false, 60)))
      .mockResolvedValueOnce(new Response(png(800, 600, false, 120)))
    await loader.load(item('current', 'png', 60), signal)
    expect(await loader.prefetch(item('large', 'png', 120), signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
    expect(await loader.load(item('large', 'png', 120), signal)).toMatchObject({ original: true })
    expect(boundary.resolve).toHaveBeenCalledTimes(2)
    expect(await loader.prefetch(item('neighbor', 'png', 33), signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(2)
  })

  it('按实际字节限制后台缓存，超申报的远邻不会驱逐已就绪近邻或反复下载', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const loader = setup({ maxCacheBytes: 96 })
    const signal = new AbortController().signal
    boundary.fetch.mockResolvedValueOnce(new Response(png(800, 600, false, 40)))
      .mockResolvedValueOnce(new Response(png(800, 600, false, 40)))
      .mockResolvedValueOnce(new Response(png(800, 600, false, 50)))
      .mockResolvedValueOnce(new Response(png(800, 600, false, 50)))
    const current = await loader.load(item('current', 'png', 40), signal)
    const near = await loader.prefetch(item('near', 'png', 40), signal)
    const far = item('far', 'png', 10)
    expect(await loader.prefetch(far, signal)).toMatchObject({ original: false })
    expect(await loader.prefetch(far, signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(3)
    expect(revoke).not.toHaveBeenCalledWith(current.src)
    expect(revoke).not.toHaveBeenCalledWith(near.src)
    expect(await loader.load(far, signal)).toMatchObject({ original: true })
    expect(boundary.resolve).toHaveBeenCalledTimes(4)
  })

  it('后台接口失败后停止继续预取，不绕开失败冷却', async () => {
    const loader = setup()
    const signal = new AbortController().signal
    boundary.resolve.mockRejectedValueOnce(new Error('请求暂时受限'))
    expect(await loader.prefetch(item('first'), signal)).toMatchObject({ original: false })
    expect(await loader.prefetch(item('second'), signal)).toMatchObject({ original: false })
    expect(await loader.load(item('current'), signal)).toMatchObject({ original: false })
    expect(boundary.resolve).toHaveBeenCalledTimes(1)
  })
})

describe('下载原图', () => {
  const file = { ...item('download', 'jpg', 3), sha: 'A9993E364706816ABA3E25717850C26C9CD0D89D' }
  const signal = new AbortController().signal
  const photo = { original: true, src: 'https://download.example/image', image: {} as HTMLImageElement }

  it('跨域直连图按需读取 Blob，文件长度和摘要必须匹配', async () => {
    boundary.gm.mockResolvedValueOnce(new Response('abc'))
    const blob = await readOriginalDownload(file, photo, signal)
    expect(await blob.text()).toBe('abc')
    expect(boundary.gm).toHaveBeenCalledWith(photo.src, expect.objectContaining({ responseType: 'blob', maxResponseBytes: 3 }))
  })

  it.each([
    ['https://cdnfhnfile.115cdn.net/file', 'include'],
    ['https://dl.115cdn.net/file', 'include'],
    ['https://dl.115cdn.net.example/file', 'omit'],
    ['http://dl.115cdn.net/file', 'omit'],
    ['https://dl.115cdn.net:8080/file', 'omit'],
  ])('下载 %s 时仅允许已知 HTTPS 文件服务使用管理器默认请求', async (src, credentials) => {
    boundary.gm.mockResolvedValueOnce(new Response('abc'))
    await readOriginalDownload(file, { ...photo, src }, signal)
    expect(boundary.gm).toHaveBeenCalledWith(src, expect.objectContaining({ managerRedirect: true, credentials }))
  })

  it.each(['ab', 'abd'])('拒绝缺失或等长损坏的内容 %s', async (body) => {
    boundary.gm.mockResolvedValueOnce(new Response(body))
    await expect(readOriginalDownload(file, photo, signal)).rejects.toThrow()
  })

  it('复用可读原图，预览图不能当作原图下载', async () => {
    boundary.fetch.mockResolvedValueOnce(new Response('abc'))
    const cached = { original: true, src: 'blob:original' }
    expect((await readOriginalDownload(file, cached, signal)).size).toBe(3)
    await expect(readOriginalDownload(file, { original: false, src: 'blob:preview' }, signal)).rejects.toThrow()
    expect(boundary.fetch).toHaveBeenCalledOnce()
    expect(boundary.gm).not.toHaveBeenCalled()
  })
})
