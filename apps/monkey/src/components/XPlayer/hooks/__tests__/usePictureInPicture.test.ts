// @vitest-environment jsdom

import type { Events } from '../../events'
import type { DocumentPictureInPicture } from '../pictureInPicture/documentPip'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import {
  computeAspectFittedSize,
  computePipWindowSize,
  getDocumentPictureInPicture,
  hasAspectRatioMismatch,
} from '../pictureInPicture/documentPip'
import { PlayerCoreType } from '../playerCore/types'
import { useFullscreen } from '../useFullscreen'
import { usePictureInPicture } from '../usePictureInPicture'

const boundary = vi.hoisted(() => ({
  unsafeWindow: {} as { documentPictureInPicture?: DocumentPictureInPicture },
}))
vi.mock('$', () => boundary)

const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse())
    dispose()
  delete boundary.unsafeWindow.documentPictureInPicture
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function defineProperty<T extends object>(target: T, key: PropertyKey, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, value })
  disposers.push(() => {
    if (previous)
      Object.defineProperty(target, key, previous)
    else
      Reflect.deleteProperty(target, key)
  })
}

function windowFixture() {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const close = vi.spyOn(pipWindow, 'close').mockImplementation(() => {
    pipWindow.dispatchEvent(new Event('pagehide'))
  })
  disposers.push(() => iframe.remove())
  return { pipWindow, close }
}

function setup(type: PlayerCoreType, tag: 'canvas' | 'video', requestWindow?: DocumentPictureInPicture['requestWindow']) {
  if (requestWindow)
    boundary.unsafeWindow.documentPictureInPicture = { window: null, requestWindow }
  const parent = document.createElement('div')
  const host = document.createElement('div')
  const sibling = document.createElement('span')
  const element = document.createElement(tag)
  parent.append(host, sibling)
  host.append(element)
  document.body.append(parent)

  const core = reactive({
    type,
    loaded: true,
    paused: true,
    canplay: true,
    isSuspended: false,
    play: vi.fn(async () => {}),
    resumeSuspended: vi.fn(async () => {}),
    videoWidth: 1920,
    videoHeight: 1080,
    getRenderElement: () => element,
  })
  const eventMitt = new EventMitt<Events>()
  const onHostChange = vi.fn()
  eventMitt.on(EVENTS.RENDER_HOST_CHANGE, onHostChange)
  const ctx = {
    playerCore: shallowRef<typeof core | undefined>(core),
    eventMitt,
    logger: { sub: () => ({ error: vi.fn() }) },
    refs: { playerElementRef: shallowRef(host) },
    rootPropsVm: { showPlaylist: ref(false) },
    controls: { lockControlsWithTimeoutUnlock: vi.fn() },
    transform: { rotate: ref(0) },
  }
  const scope = effectScope()
  disposers.push(() => {
    scope.stop()
    parent.remove()
  })
  const hooks = scope.run(() => {
    const context = ctx as unknown as PlayerContext
    const pip = usePictureInPicture(context)
    context.pictureInPicture = pip
    return { pip, fullscreen: useFullscreen(context) }
  })!
  return { ...hooks, core, ctx, scope, parent, host, element, sibling, onHostChange }
}

describe('文档画中画', () => {
  const engines = [
    [PlayerCoreType.AvPlayer, 'canvas'],
    [PlayerCoreType.AvPlayer, 'video'],
    [PlayerCoreType.Native, 'video'],
    [PlayerCoreType.Hls, 'video'],
    [PlayerCoreType.Mp4, 'video'],
  ] as const

  it.each(engines)('%s (%s) 移动画面节点并同步归还', async (type, tag) => {
    const { pipWindow, close } = windowFixture()
    const requestWindow = vi.fn(async () => pipWindow)
    const { pip, host, parent, sibling, onHostChange } = setup(type, tag, requestWindow)
    const opening = pip.toggle()

    expect(requestWindow).toHaveBeenCalledWith({ width: 480, height: 270 })
    await opening
    expect(pip.mode.value).toBe('document')
    expect(host.ownerDocument).toBe(pipWindow.document)
    expect(pip.overlayHost.value?.ownerDocument).toBe(pipWindow.document)
    expect(pip.subtitleHost.value?.ownerDocument).toBe(pipWindow.document)
    expect(onHostChange).toHaveBeenLastCalledWith(pipWindow)
    pipWindow.dispatchEvent(new Event('resize'))
    expect(onHostChange).toHaveBeenCalledTimes(2)

    pipWindow.dispatchEvent(new Event('pagehide'))
    expect(parent.firstChild).toBe(host)
    expect(host.nextSibling).toBe(sibling)
    expect(host.ownerDocument).toBe(document)
    expect(pip.mode.value).toBeNull()
    expect(onHostChange).toHaveBeenLastCalledWith(window)
    await pip.close()
    expect(close).not.toHaveBeenCalled()
  })

  it('关闭与作用域销毁只归还一次', async () => {
    const { pipWindow, close } = windowFixture()
    const { pip, host, scope, onHostChange } = setup(PlayerCoreType.Native, 'video', async () => pipWindow)
    await pip.toggle()
    scope.stop()
    expect(host.ownerDocument).toBe(document)
    expect(pip.isPip.value).toBe(false)
    await Promise.all([pip.close(), pip.close()])
    expect(onHostChange).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledOnce()
  })

  it.each(['toggle', 'close', 'dispose'] as const)('%s 取消尚未返回的小窗', async (cancel) => {
    const { pipWindow, close } = windowFixture()
    let resolve!: (window: Window) => void
    const request = new Promise<Window>((done) => {
      resolve = done
    })
    const { pip, parent, host, scope, onHostChange } = setup(PlayerCoreType.AvPlayer, 'canvas', () => request)
    const entering = pip.toggle()
    if (cancel === 'dispose')
      scope.stop()
    else
      await pip[cancel]()
    resolve(pipWindow)
    await entering
    expect(close).toHaveBeenCalledOnce()
    expect(pip.mode.value).toBeNull()
    expect(parent.firstChild).toBe(host)
    expect(onHostChange).not.toHaveBeenCalled()
  })

  it('迁移恢复播放和挂起的音频，换内核后归还当前画面', async () => {
    const { pipWindow } = windowFixture()
    const { pip, core, ctx, host, element } = setup(PlayerCoreType.AvPlayer, 'video', async () => pipWindow)
    core.paused = false
    core.isSuspended = true
    defineProperty(element, 'paused', true)
    await pip.toggle()
    expect(core.play).toHaveBeenCalledOnce()
    expect(core.resumeSuspended).toHaveBeenCalledOnce()

    const nextVideo = document.createElement('video')
    const nextCore = { ...core, type: PlayerCoreType.Hls, getRenderElement: () => nextVideo, play: vi.fn(async () => {}) }
    ctx.playerCore.value = undefined
    host.replaceChildren()
    await nextTick()
    expect(pip.canToggle.value).toBe(true)
    host.append(nextVideo)
    ctx.playerCore.value = nextCore
    await nextTick()
    expect(pip.mode.value).toBe('document')
    expect(nextVideo.ownerDocument).toBe(pipWindow.document)
    await pip.close()
    expect(nextVideo.ownerDocument).toBe(document)
    expect(nextCore.play).toHaveBeenCalledOnce()
    expect(core.play).toHaveBeenCalledOnce()
  })

  it('已暂停且音频挂起时进入文档小窗不自动恢复播放', async () => {
    const { pipWindow } = windowFixture()
    const { pip, core } = setup(PlayerCoreType.AvPlayer, 'video', async () => pipWindow)
    core.paused = true
    core.isSuspended = true
    await pip.toggle()
    expect(core.resumeSuspended).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
  })

  it('进入全屏会取消尚未返回的画中画请求', async () => {
    const { pipWindow, close } = windowFixture()
    let resolve!: (window: Window) => void
    const request = new Promise<Window>((done) => {
      resolve = done
    })
    const { pip, fullscreen, parent, host } = setup(PlayerCoreType.AvPlayer, 'canvas', () => request)
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const requestFullscreen = vi.fn(async () => {})
    defineProperty(document.documentElement, 'requestFullscreen', requestFullscreen)

    const entering = pip.toggle()
    await fullscreen.toggleFullscreen()
    resolve(pipWindow)
    await entering

    expect(requestFullscreen).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(pip.mode.value).toBeNull()
    expect(parent.firstChild).toBe(host)
  })

  it('在退出全屏之前立即请求小窗，进入全屏之前同步归还', async () => {
    const { pipWindow } = windowFixture()
    const requestWindow = vi.fn(async () => pipWindow)
    const { pip, host, fullscreen } = setup(PlayerCoreType.Native, 'video', requestWindow)
    defineProperty(document, 'fullscreenElement', document.documentElement)
    const exitFullscreen = vi.fn(async () => defineProperty(document, 'fullscreenElement', null))
    defineProperty(document, 'exitFullscreen', exitFullscreen)
    await pip.toggle()
    expect(requestWindow.mock.invocationCallOrder[0]).toBeLessThan(exitFullscreen.mock.invocationCallOrder[0]!)

    const requestFullscreen = vi.fn(async () => {
      expect(host.ownerDocument).toBe(document)
      expect(pip.mode.value).toBeNull()
    })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    defineProperty(document.documentElement, 'requestFullscreen', requestFullscreen)
    await fullscreen.toggleFullscreen()
    expect(requestFullscreen).toHaveBeenCalledOnce()
  })

  it('优先读页面 window 并同步主题、样式与旋转尺寸', async () => {
    const { pipWindow } = windowFixture()
    const { pip, ctx } = setup(PlayerCoreType.Native, 'video', async () => pipWindow)
    const localApi = { window: null, requestWindow: vi.fn(async () => pipWindow) }
    defineProperty(window, 'documentPictureInPicture', localApi)
    const pageApi = boundary.unsafeWindow.documentPictureInPicture
    expect(getDocumentPictureInPicture()).toBe(pageApi)
    const app = document.createElement('div')
    app.id = 'my-app'
    app.setAttribute('data-theme', 'dark')
    const style = document.createElement('style')
    style.textContent = '.test { color: red; }'
    document.body.append(app)
    document.head.append(style)
    disposers.push(() => {
      app.remove()
      style.remove()
    })
    ctx.transform.rotate.value = 90
    expect(computePipWindowSize(1920, 1080, -90)).toEqual({ width: 270, height: 480 })
    expect(computePipWindowSize(1920, 800)).toEqual({ width: 558, height: 232 })
    expect(computePipWindowSize(1024, 768)).toEqual({ width: 416, height: 312 })
    expect(computePipWindowSize(1080, 1080)).toEqual({ width: 360, height: 360 })
    expect(computePipWindowSize(0, 0)).toEqual({ width: 480, height: 270 })
    expect(computeAspectFittedSize({ innerWidth: 240, innerHeight: 500, ratio: 2.4, anchor: 'contain' })).toEqual({ width: 324, height: 135 })
    expect(computeAspectFittedSize({ innerWidth: 520, innerHeight: 200, ratio: 16 / 9, anchor: 'contain' })).toEqual({ width: 356, height: 200 })
    expect(hasAspectRatioMismatch(240, 500, 2.4)).toBe(true)
    expect(hasAspectRatioMismatch(558, 232, 2.4)).toBe(false)
    await pip.toggle()
    expect(pipWindow.document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(pipWindow.document.head.textContent).toContain(style.textContent)
    app.setAttribute('data-theme', 'light')
    await nextTick()
    expect(pipWindow.document.documentElement.getAttribute('data-theme')).toBe('light')
    await pip.close()
    expect(pipWindow.document.head.textContent).not.toContain(style.textContent)
    delete boundary.unsafeWindow.documentPictureInPicture
    expect(getDocumentPictureInPicture()).toBe(localApi)
  })

  it('小窗比例失配时标记提示并支持一键贴合与拖拽比例吸附', async () => {
    vi.useFakeTimers()
    try {
      const { pipWindow } = windowFixture()
      let innerWidth = 480
      let innerHeight = 270
      const chromeWidth = 8
      const chromeHeight = 38
      let userActive = false
      Object.defineProperties(pipWindow, {
        innerWidth: { configurable: true, get: () => innerWidth },
        innerHeight: { configurable: true, get: () => innerHeight },
        outerWidth: { configurable: true, get: () => innerWidth + chromeWidth },
        outerHeight: { configurable: true, get: () => innerHeight + chromeHeight },
      })
      Object.defineProperty(pipWindow.navigator, 'userActivation', {
        configurable: true,
        get: () => ({ isActive: userActive }),
      })
      const resizeTo = vi.spyOn(pipWindow, 'resizeTo').mockImplementation((outerW, outerH) => {
        innerWidth = outerW - chromeWidth
        innerHeight = outerH - chromeHeight
      })

      const { pip, core } = setup(PlayerCoreType.Native, 'video', async () => pipWindow)
      core.videoWidth = 1920
      core.videoHeight = 800
      innerWidth = 240
      innerHeight = 500
      await pip.toggle()

      expect(pip.aspectRatioMismatch.value).toBe(true)
      expect(resizeTo).not.toHaveBeenCalled()

      pip.fitAspectRatio()
      expect(resizeTo).toHaveBeenCalledWith(324 + chromeWidth, 135 + chromeHeight)
      expect(pip.aspectRatioMismatch.value).toBe(false)

      vi.advanceTimersByTime(350)
      userActive = true
      innerWidth = 480
      innerHeight = 135
      pipWindow.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(180)
      expect(resizeTo).toHaveBeenLastCalledWith(480 + chromeWidth, 200 + chromeHeight)
      expect(pip.aspectRatioMismatch.value).toBe(false)
    }
    finally {
      vi.useRealTimers()
    }
  })
})

describe('原生视频画中画', () => {
  it.each([PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls, PlayerCoreType.Mp4])('%s 退回浏览器画中画并响应浏览器关闭', async (type) => {
    defineProperty(document, 'pictureInPictureEnabled', true)
    const { pip, element, host } = setup(type, 'video')
    const request = vi.fn(async () => {
      defineProperty(document, 'pictureInPictureElement', element)
      element.dispatchEvent(new Event('enterpictureinpicture', { bubbles: true }))
    })
    defineProperty(element, 'requestPictureInPicture', request)
    await pip.toggle()
    expect(request).toHaveBeenCalledOnce()
    expect(pip.mode.value).toBe('video')
    expect(host.ownerDocument).toBe(document)
    defineProperty(document, 'pictureInPictureElement', null)
    element.dispatchEvent(new Event('leavepictureinpicture', { bubbles: true }))
    expect(pip.mode.value).toBeNull()
  })

  it('原生退出幂等', async () => {
    defineProperty(document, 'pictureInPictureEnabled', true)
    const { pip, element } = setup(PlayerCoreType.AvPlayer, 'video')
    defineProperty(element, 'requestPictureInPicture', async () => defineProperty(document, 'pictureInPictureElement', element))
    const exit = vi.fn(async () => defineProperty(document, 'pictureInPictureElement', null))
    defineProperty(document, 'exitPictureInPicture', exit)
    await pip.toggle()
    await Promise.all([pip.close(), pip.close()])
    expect(pip.mode.value).toBeNull()
    expect(exit).toHaveBeenCalledOnce()
  })

  it('原生视频画中画进入成功后退出应用级全屏', async () => {
    defineProperty(document, 'pictureInPictureEnabled', true)
    defineProperty(document, 'fullscreenElement', document.documentElement)
    const exitFullscreen = vi.fn(async () => defineProperty(document, 'fullscreenElement', null))
    defineProperty(document, 'exitFullscreen', exitFullscreen)
    const { pip, element } = setup(PlayerCoreType.Native, 'video')
    const request = vi.fn(async () => {
      defineProperty(document, 'pictureInPictureElement', element)
    })
    defineProperty(element, 'requestPictureInPicture', request)
    await pip.toggle()
    expect(request.mock.invocationCallOrder[0]).toBeLessThan(exitFullscreen.mock.invocationCallOrder[0]!)
    expect(exitFullscreen).toHaveBeenCalledOnce()
  })

  it('观察到画面就绪时更新入口，Canvas 无法退回原生视频画中画', async () => {
    defineProperty(document, 'pictureInPictureEnabled', true)
    const { pip, host, element } = setup(PlayerCoreType.AvPlayer, 'canvas')
    host.replaceChildren()
    await nextTick()
    expect(pip.isSupport.value).toBe(true)
    expect(pip.canToggle.value).toBe(false)
    expect(pip.unavailableReason.value).toBe('当前暂无可播放画面')
    host.append(element)
    await nextTick()
    expect(pip.canToggle.value).toBe(false)
    expect(pip.unavailableReason.value).toBe('当前浏览器不支持该播放方式画中画')
  })
})
