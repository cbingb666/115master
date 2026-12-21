// @vitest-environment jsdom
import type { LightboxImage } from '../types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMotionPreference } from '../../../motion'
import { LightboxImagePerformanceError } from '../imagePerformance'
import { displayOriginal } from '../original'

let now = 0
let frameId = 0
const frames = new Map<number, FrameRequestCallback>()
const decode = vi.fn<() => Promise<void>>()
let finishAnimation: () => void

async function flush() {
  for (let index = 0; index < 12; index++)
    await Promise.resolve()
}

async function frame(elapsed = 16) {
  now += elapsed
  const callbacks = [...frames.values()]
  frames.clear()
  callbacks.forEach(callback => callback(now))
  await flush()
}

function setup(ready: boolean | 'failed' = true, src = 'blob:https://preview.example/original.jpg') {
  let state: LightboxImage['state'] = ready === 'failed' ? 'error' : ready ? 'ready' : 'loading'
  let notify: (() => void) | undefined
  const previewReady = () => {
    state = 'ready'
    notify?.()
  }
  const viewport = document.createElement('div')
  const content = document.createElement('img')
  content.src = 'https://preview.example/preview.jpg'
  content.width = 480
  content.height = 360
  viewport.style.transform = 'translate(40px, 20px) scale(2)'
  viewport.append(content)
  document.body.append(viewport)
  const updateControls = vi.fn()
  const reload = vi.fn((src: string) => {
    state = 'loading'
    content.src = src
    queueMicrotask(previewReady)
  })
  const image: Parameters<typeof displayOriginal>[0] = {
    get state() { return state },
    element: content,
    viewport,
    updateControls,
    reload,
    adopt: vi.fn(),
    async whenReady(signal) {
      signal.throwIfAborted()
      if (state === 'ready')
        return
      if (state === 'error')
        throw new Error('图片无法显示')
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        notify = () => {
          signal.removeEventListener('abort', abort)
          resolve()
        }
      })
    },
    setPendingImage: (src: string) => {
      if (state !== 'loading' && state !== 'error')
        return false
      reload(src)
      return true
    },
  }
  const controller = new AbortController()
  const loading = displayOriginal(image, src, controller.signal)
  return { loading, content, viewport, controller, updateControls, previewReady, reload }
}

function setupRemote(src: string) {
  const base = document.createElement('base')
  base.href = 'https://preview.example/'
  document.head.append(base)
  const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
  const preview = setup(true, src)
  const overlay = setSrc.mock.contexts.find(image => image instanceof HTMLImageElement && image.getAttribute('src') === src)
  setSrc.mockRestore()
  if (!(overlay instanceof HTMLImageElement))
    throw new TypeError('未创建原图元素')
  return { ...preview, overlay }
}

beforeEach(() => {
  vi.useFakeTimers()
  now = 0
  frames.clear()
  decode.mockReset().mockResolvedValue(undefined)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }))
  setMotionPreference('standard')
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(9000)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(4000)
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode })
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => {
      let rejectAnimation: (error: Error) => void
      let resolveAnimation: () => void
      const finished = new Promise<void>((resolve, reject) => {
        finishAnimation = resolve
        resolveAnimation = resolve
        rejectAnimation = reject
      })
      return { finished, finish: () => resolveAnimation(), cancel: () => rejectAnimation(new DOMException('cancelled', 'AbortError')) }
    },
  })
})

afterEach(() => {
  setMotionPreference('system')
  document.head.querySelector('base')?.remove()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
  Reflect.deleteProperty(Element.prototype, 'animate')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('远程原图下载', () => {
  it.each(['https://media.example/original.jpg', './original.jpg'])('等待 %s 下载后再开始解码和过渡', async (src) => {
    const preview = setupRemote(src)
    const result = preview.loading.catch((cause: unknown) => cause)
    await vi.advanceTimersByTimeAsync(9000)
    await frame(9000)
    expect(decode).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
    expect(preview.content.src).toContain('preview.jpg')

    preview.overlay.dispatchEvent(new Event('load'))
    await flush()
    expect(preview.viewport.contains(preview.overlay)).toBe(true)
    finishAnimation()
    await flush()
    await frame()
    await frame()

    expect(await result).toBeUndefined()
    expect(preview.content.getAttribute('src')).toBe(src)
    expect(preview.updateControls).toHaveBeenCalledOnce()
  })

  it('下载超过八秒后解码卡死，仍按解码时间回退', async () => {
    decode.mockImplementationOnce(() => new Promise(() => {}))
    const preview = setupRemote('https://media.example/original.jpg')
    const rejected = expect(preview.loading).rejects.toBeInstanceOf(LightboxImagePerformanceError)
    await vi.advanceTimersByTimeAsync(9000)
    expect(decode).not.toHaveBeenCalled()

    preview.overlay.dispatchEvent(new Event('load'))
    await flush()
    expect(decode).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(8000)
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(preview.overlay.hasAttribute('src')).toBe(false)
    expect(frames.size).toBe(0)
  })

  it('下载途中取消时立即释放原图，迟到的 load 事件不会启动解码', async () => {
    const preview = setupRemote('https://media.example/original.jpg')
    const reason = new DOMException('cancelled', 'AbortError')
    const rejected = expect(preview.loading).rejects.toBe(reason)
    await vi.advanceTimersByTimeAsync(9000)
    preview.controller.abort(reason)
    expect(preview.overlay.hasAttribute('src')).toBe(false)
    preview.overlay.dispatchEvent(new Event('load'))

    await rejected
    expect(decode).not.toHaveBeenCalled()
    expect(preview.content.src).toContain('preview.jpg')
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('远程图片加载失败时释放原图并保留预览', async () => {
    const preview = setupRemote('https://media.example/original.jpg')
    const rejected = expect(preview.loading).rejects.toMatchObject({ name: 'EncodingError' })
    preview.overlay.dispatchEvent(new Event('error'))

    await rejected
    expect(decode).not.toHaveBeenCalled()
    expect(preview.overlay.hasAttribute('src')).toBe(false)
    expect(preview.content.src).toContain('preview.jpg')
  })
})

describe('原图实际解码与显示性能', () => {
  it('原图的相对地址与已显示的图片相同，直接完成加载', async () => {
    const base = document.createElement('base')
    base.href = 'https://preview.example/'
    document.head.append(base)
    try {
      const preview = setup(true, './preview.jpg')
      await expect(preview.loading).resolves.toBeUndefined()
      expect(decode).not.toHaveBeenCalled()
      expect(frames.size).toBe(0)
    }
    finally {
      base.remove()
    }
  })

  it('原图过渡中选择减少动画时立即完成替换并保留缩放与清理', async () => {
    const preview = setup()
    await flush()
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).not.toBeNull()
    setMotionPreference('reduce')
    await flush()
    await frame()
    await frame()
    await expect(preview.loading).resolves.toBeUndefined()
    expect(preview.content.src).toContain('original.jpg')
    expect(preview.viewport.style.transform).toBe('translate(40px, 20px) scale(2)')
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).toBeNull()
    expect(frames.size).toBe(0)
  })

  it('解码超过旧的 1.5 秒限制但页面响应正常时仍升级，保留缩放与定位', async () => {
    let decoded!: () => void
    decode.mockImplementationOnce(() => new Promise(resolve => decoded = resolve))
    const preview = setup()
    await flush()
    for (let index = 0; index < 125; index++) {
      await vi.advanceTimersByTimeAsync(16)
      await frame()
    }
    expect(preview.content.src).toContain('preview.jpg')
    decoded()
    await flush()
    finishAnimation()
    await flush()
    await frame()
    await frame()
    await expect(preview.loading).resolves.toBeUndefined()
    expect(preview.content.src).toContain('original.jpg')
    expect(preview.content.width).toBe(480)
    expect(preview.updateControls).toHaveBeenCalledOnce()
    expect(preview.viewport.style.transform).toBe('translate(40px, 20px) scale(2)')
    expect(frames.size).toBe(0)
  })

  it('实际绘制出现严重停顿时回退且不改变尺寸、缩放或定位', async () => {
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toBeInstanceOf(LightboxImagePerformanceError)
    await flush()
    finishAnimation()
    await flush()
    expect(preview.content.src).toContain('original.jpg')
    await frame(300)
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(preview.content.width).toBe(480)
    expect(preview.updateControls).not.toHaveBeenCalled()
    expect(preview.viewport.style.transform).toBe('translate(40px, 20px) scale(2)')
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).toBeNull()
    expect(frames.size).toBe(0)
  })

  it('解码卡死时有超时兜底，保留预览图', async () => {
    decode.mockImplementationOnce(() => new Promise(() => {}))
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toBeInstanceOf(LightboxImagePerformanceError)
    await flush()
    await vi.advanceTimersByTimeAsync(8000)
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(frames.size).toBe(0)
  })

  it('连续掉帧会中止原图过渡，30Hz 的正常帧间隔不会触发回退', async () => {
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toBeInstanceOf(LightboxImagePerformanceError)
    await flush()
    for (let index = 0; index < 8; index++)
      await frame(33)
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).not.toBeNull()
    await frame(110)
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).not.toBeNull()
    await frame(110)
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(frames.size).toBe(0)
  })

  it('快速切图取消未完成解码，不把取消记成设备性能不足', async () => {
    decode.mockImplementationOnce(() => new Promise(() => {}))
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toMatchObject({ name: 'AbortError' })
    await flush()
    preview.controller.abort()
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('内容层解码取消时恢复此前的预览图并移除原图覆盖层', async () => {
    decode.mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise(() => {}))
    const preview = setup()
    const reason = new DOMException('cancelled', 'AbortError')
    const rejected = expect(preview.loading).rejects.toBe(reason)
    await flush()
    finishAnimation()
    await flush()
    expect(preview.content.src).toContain('original.jpg')
    preview.controller.abort(reason)
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).toBeNull()
    expect(frames.size).toBe(0)
  })

  it('内容层的来源已变化时，旧解码取消不会清空新图片', async () => {
    decode.mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise(() => {}))
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toMatchObject({ name: 'AbortError' })
    await flush()
    finishAnimation()
    await flush()
    expect(preview.content.src).toContain('original.jpg')
    preview.content.src = 'https://preview.example/next.jpg'
    preview.controller.abort()
    await rejected
    expect(preview.content.src).toContain('next.jpg')
  })

  it('过渡结束时视口已移除，以取消结束并清理覆盖层', async () => {
    const preview = setup()
    const rejected = expect(preview.loading).rejects.toMatchObject({ name: 'AbortError' })
    await flush()
    preview.viewport.remove()
    finishAnimation()
    await rejected
    expect(preview.content.src).toContain('preview.jpg')
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).toBeNull()
    expect(preview.updateControls).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })

  it('后台标签页节流和单次普通抖动不误判为原图性能不足', async () => {
    const preview = setup()
    await flush()
    await frame(90)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await frame(1000)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    finishAnimation()
    await flush()
    await frame()
    await frame()
    await expect(preview.loading).resolves.toBeUndefined()
  })
})

describe('缩略图未就绪时的原图展示', () => {
  it('缩略图已经失败时可显示正常原图，不将其误记为原图失败', async () => {
    const preview = setup('failed')
    const completed = expect(preview.loading).resolves.toBeUndefined()
    await flush()
    await frame()
    await frame()
    await completed
    expect(preview.content.src).toContain('original.jpg')
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).toBeNull()
    expect(frames.size).toBe(0)
  })

  it('先完成原图解码才替换未显示的预览，无需等缩略图', async () => {
    let decoded!: () => void
    decode.mockImplementationOnce(() => new Promise(resolve => decoded = resolve))
    const preview = setup(false)
    await flush()
    expect(preview.content.src).toContain('preview.jpg')
    decoded()
    await flush()
    await frame()
    await frame()
    await expect(preview.loading).resolves.toBeUndefined()
    expect(preview.content.src).toContain('original.jpg')
  })

  it('原图解码失败保留仍在加载的预览', async () => {
    decode.mockRejectedValueOnce(new Error('decode failed'))
    const preview = setup(false)
    await expect(preview.loading).rejects.toThrow('decode failed')
    expect(preview.content.src).toContain('preview.jpg')
  })

  it('原图首次显示掉帧时重新加载预览', async () => {
    const preview = setup(false)
    const rejected = expect(preview.loading).rejects.toBeInstanceOf(LightboxImagePerformanceError)
    await flush()
    expect(preview.content.src).toContain('original.jpg')
    await frame(300)
    await rejected
    expect(preview.reload).toHaveBeenLastCalledWith('https://preview.example/preview.jpg')
    expect(preview.content.src).toContain('preview.jpg')
  })

  it('解码中的旧原图被取消后不得替换当前图片', async () => {
    let decoded!: () => void
    decode.mockImplementationOnce(() => new Promise(resolve => decoded = resolve))
    const preview = setup(false)
    const rejected = expect(preview.loading).rejects.toMatchObject({ name: 'AbortError' })
    await flush()
    preview.controller.abort()
    preview.content.src = 'https://preview.example/next.jpg'
    decoded()
    await rejected
    expect(preview.content.src).toContain('next.jpg')
    expect(frames.size).toBe(0)
  })

  it('原图解码期间缩略图先就绪，沿用原位渐变和用户缩放', async () => {
    let decoded!: () => void
    decode.mockImplementationOnce(() => new Promise(resolve => decoded = resolve))
    const preview = setup(false)
    await flush()
    preview.previewReady()
    decoded()
    await flush()
    expect(preview.viewport.querySelector('.ui-lightbox-image__upgrade')).not.toBeNull()
    finishAnimation()
    await flush()
    await frame()
    await frame()
    await expect(preview.loading).resolves.toBeUndefined()
    expect(preview.viewport.style.transform).toBe('translate(40px, 20px) scale(2)')
  })
})
