// @vitest-environment jsdom
import type { AvPlayerRuntimeInfo } from '../../hooks/playerCore/avPlayerRuntimeInfo'
import type { CoreSourceBinding, FrameSourceHandlers, FrameTick, MediaBusEventName, MediaEventBus } from '../frameSource'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENTS } from '../../events'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { createVideoFrameSource } from '../frameSource'
import { VIDEO_COLOR_LAYER_ATTR } from '../types'

function createFakeEventBus() {
  const listeners = new Map<MediaBusEventName, Set<() => void>>()
  const bus: MediaEventBus = {
    on(event, callback) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(callback)
    },
    off(event, callback) {
      listeners.get(event)?.delete(callback)
    },
  }
  return {
    bus,
    emit(event: MediaBusEventName) {
      for (const callback of [...(listeners.get(event) ?? [])])
        callback()
    },
  }
}

function createFakeRafQueue(host: Window = window, firstId = 1) {
  let nextId = firstId
  const callbacks = new Map<number, FrameRequestCallback>()
  const raf = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++
    callbacks.set(id, cb)
    return id
  })
  const caf = vi.fn((id: number) => {
    callbacks.delete(id)
  })
  if (host === window) {
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
  }
  else {
    Object.defineProperties(host, {
      requestAnimationFrame: { value: raf },
      cancelAnimationFrame: { value: caf },
    })
  }
  return {
    raf,
    caf,
    pendingCount: () => callbacks.size,
    flushNext(now = 16) {
      const batch = [...callbacks.entries()]
      callbacks.clear()
      for (const [, cb] of batch)
        cb(now)
    },
  }
}

function createHandlers() {
  const frames: FrameTick[] = []
  const handlers: FrameSourceHandlers = {
    onFrame: tick => frames.push(tick),
    onSeeking: vi.fn(),
    onSeeked: vi.fn(),
    onCurrentData: vi.fn(),
    onPause: vi.fn(),
    onPlay: vi.fn(),
    onResize: vi.fn(),
    onReset: vi.fn(),
  }
  return { frames, handlers }
}

function createBinding(
  type: PlayerCoreType,
  element: HTMLVideoElement | HTMLCanvasElement | null,
  overrides: Partial<CoreSourceBinding> = {},
): CoreSourceBinding {
  return {
    type,
    paused: true,
    currentTime: 0,
    playbackRate: 1,
    videoWidth: 1920,
    videoHeight: 1080,
    getRenderElement: () => element,
    ...overrides,
  }
}

describe('createVideoFrameSource', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('maps capabilities accurately across all four player cores and macOS Chromium', () => {
    const { bus } = createFakeEventBus()
    const video = document.createElement('video')

    const hls = createVideoFrameSource(createBinding(PlayerCoreType.Hls, video), bus, true)
    expect(hls?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: true,
      matchMacVideoOverlay: false,
    })

    const mp4Mac = createVideoFrameSource(createBinding(PlayerCoreType.Mp4, video), bus, true)
    expect(mp4Mac?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: true,
      matchMacVideoOverlay: true,
    })

    const mp4Linux = createVideoFrameSource(createBinding(PlayerCoreType.Mp4, video), bus, false)
    expect(mp4Linux?.capabilities.matchMacVideoOverlay).toBe(false)

    const native = createVideoFrameSource(createBinding(PlayerCoreType.Native, video), bus, true)
    expect(native?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: false,
      matchMacVideoOverlay: false,
    })

    const avPlayer = createVideoFrameSource(createBinding(PlayerCoreType.AvPlayer, video), bus, true)
    expect(avPlayer?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: true,
      matchMacVideoOverlay: false,
    })
  })

  it.each([
    { videoRenderer: 'canvas2d', worker: false, supported: true },
    { videoRenderer: 'webgl', worker: true, supported: true },
    { videoRenderer: 'webgpu', worker: true, supported: true },
    { videoRenderer: 'webgl', worker: false, supported: false },
    { videoRenderer: 'webgpu', worker: false, supported: false },
    { videoRenderer: 'unknown', worker: true, supported: false },
  ] as const)('advertises AvPlayer $videoRenderer canvas beauty with worker=$worker as $supported', ({ videoRenderer, worker, supported }) => {
    const { bus } = createFakeEventBus()
    const canvas = document.createElement('canvas')
    const core = { ...createBinding(PlayerCoreType.AvPlayer, canvas), runtimeInfo: undefined as AvPlayerRuntimeInfo | undefined }
    const source = createVideoFrameSource(core, bus, true)!

    expect(source.capabilities.portraitBeauty).toBe(false)
    core.runtimeInfo = { mode: 'custom', videoRenderer, workers: { videoRenderer: worker } }
    expect(source.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: supported,
      matchMacVideoOverlay: false,
    })
  })

  it('skips overlay canvases marked with data-video-color-layer and tolerates uninitialized cores', () => {
    const { bus } = createFakeEventBus()

    const outputLayer = document.createElement('canvas')
    outputLayer.setAttribute(VIDEO_COLOR_LAYER_ATTR, 'output')
    expect(createVideoFrameSource(createBinding(PlayerCoreType.AvPlayer, outputLayer), bus, false)).toBeUndefined()

    const throwingCore = createBinding(PlayerCoreType.Native, null, {
      getRenderElement() {
        throw new Error('videoElementRef is not found')
      },
    })
    expect(createVideoFrameSource(throwingCore, bus, false)).toBeUndefined()
  })

  it('starts and stops AvPlayer canvas rAF with playback and waits a frame before presenting a paused seek', () => {
    const rafQueue = createFakeRafQueue()
    const { bus, emit } = createFakeEventBus()
    const canvas = document.createElement('canvas')
    canvas.width = 1920
    canvas.height = 1080
    let renderTime = 4.25
    const core = {
      type: PlayerCoreType.AvPlayer,
      paused: true,
      currentTime: 4.2,
      playbackRate: 1,
      videoWidth: 1920,
      videoHeight: 1080,
      getRenderElement: () => canvas,
      getRenderTime: () => renderTime,
    }

    const source = createVideoFrameSource(core, bus, false)
    expect(source).toBeDefined()
    const { frames, handlers } = createHandlers()
    const unsubscribe = source!.subscribe(handlers)

    expect(rafQueue.pendingCount()).toBe(0)

    core.paused = false
    emit(EVENTS.PLAYING)
    expect(handlers.onPlay).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(16)
    expect(frames).toHaveLength(1)
    expect(frames[0].mediaTime).toBe(4.25)
    expect(rafQueue.pendingCount()).toBe(1)

    core.paused = true
    emit(EVENTS.PAUSED)
    expect(handlers.onPause).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(0)

    emit(EVENTS.SEEKING)
    expect(source!.isSeeking()).toBe(true)
    expect(handlers.onSeeking).toHaveBeenCalledTimes(1)

    core.currentTime = 12.5
    emit(EVENTS.SEEKED)
    emit(EVENTS.PAUSED)
    expect(source!.isSeeking()).toBe(true)
    expect(source!.captureCurrentFrame()).toBeUndefined()
    expect(handlers.onSeeked).not.toHaveBeenCalled()
    expect(rafQueue.pendingCount()).toBe(1)

    renderTime = 12.54
    rafQueue.flushNext(32)
    expect(source!.isSeeking()).toBe(false)
    expect(handlers.onSeeked).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1)
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(48)
    expect(frames).toHaveLength(2)
    expect(frames[1].mediaTime).toBe(12.54)
    expect(rafQueue.pendingCount()).toBe(0)

    const captured = source!.captureCurrentFrame()
    expect(captured?.image).toBe(canvas)
    expect(captured?.width).toBe(1920)
    expect(captured?.height).toBe(1080)
    expect(captured?.mediaTime).toBe(12.54)

    unsubscribe()
    emit(EVENTS.PLAYING)
    expect(rafQueue.pendingCount()).toBe(0)
  })

  it('rethrows SecurityError from VideoFrame capture and falls back to HTMLVideoElement on non-security errors', () => {
    const { bus } = createFakeEventBus()
    const video = document.createElement('video')
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })
    Object.defineProperty(video, 'seeking', { configurable: true, value: false })
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 3.5 })

    const source = createVideoFrameSource(createBinding(PlayerCoreType.Hls, video), bus, false)!

    class SecurityErrorVideoFrame {
      constructor() {
        throw new DOMException('Cross-origin video', 'SecurityError')
      }
    }
    vi.stubGlobal('VideoFrame', SecurityErrorVideoFrame)
    expect(() => source.captureCurrentFrame()).toThrowError(DOMException)

    class UnsupportedVideoFrame {
      constructor() {
        throw new Error('VideoFrame unsupported')
      }
    }
    vi.stubGlobal('VideoFrame', UnsupportedVideoFrame)
    const fallback = source.captureCurrentFrame()
    expect(fallback?.image).toBe(video)
    expect(fallback?.videoFrame).toBeUndefined()
    expect(fallback?.mediaTime).toBe(3.5)

    const closeSpy = vi.fn()
    class WorkingVideoFrame {
      timestamp = 6_250_000
      close = closeSpy
    }
    vi.stubGlobal('VideoFrame', WorkingVideoFrame)
    const captured = source.captureCurrentFrame()
    expect(captured?.videoFrame).toBeInstanceOf(WorkingVideoFrame)
    expect(captured?.mediaTime).toBeCloseTo(6.25, 6)
    captured?.release()
    captured?.release()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('uses requestAnimationFrame only while playing when requestVideoFrameCallback is unavailable', () => {
    const rafQueue = createFakeRafQueue()
    const { bus } = createFakeEventBus()
    const video = document.createElement('video')
    let paused = true
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
    Object.defineProperty(video, 'ended', { configurable: true, value: false })
    Object.defineProperty(video, 'seeking', { configurable: true, value: false })
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 2.5 })

    const source = createVideoFrameSource(createBinding(PlayerCoreType.Native, video), bus, false)!
    const { frames, handlers } = createHandlers()
    const unsubscribe = source.subscribe(handlers)

    expect(rafQueue.pendingCount()).toBe(0)

    paused = false
    video.dispatchEvent(new Event('playing'))
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(20)
    expect(frames).toHaveLength(1)
    expect(frames[0].mediaTime).toBe(2.5)
    expect(frames[0].presentedFrames).toBeUndefined()

    paused = true
    video.dispatchEvent(new Event('pause'))
    expect(rafQueue.pendingCount()).toBe(0)

    unsubscribe()
  })

  it('defers canvas onResize until backing dimensions change and skips transparent cleared frames right after resize', () => {
    let now = 100
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const rafQueue = createFakeRafQueue()
    const { bus } = createFakeEventBus()

    let transparent = true
    vi.stubGlobal('OffscreenCanvas', class {
      width = 8
      height = 8
      getContext() {
        return {
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: () => ({
            data: new Uint8ClampedArray(8 * 8 * 4).fill(transparent ? 0 : 255),
          }),
        }
      }
    })

    const roCallbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        roCallbacks.push(cb)
      }

      observe() {}
      disconnect() {}
    })

    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 800
    let clientW = 1200
    let clientH = 800
    Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => clientW })
    Object.defineProperty(canvas, 'clientHeight', { configurable: true, get: () => clientH })

    const core = createBinding(PlayerCoreType.AvPlayer, canvas, { paused: true, videoWidth: 1200, videoHeight: 800 })
    const source = createVideoFrameSource(core, bus, false)!
    const { handlers } = createHandlers()
    const unsubscribe = source.subscribe(handlers)

    roCallbacks[0]([{ contentRect: { width: 1200, height: 800 } } as ResizeObserverEntry], {} as ResizeObserver)
    expect(handlers.onResize).not.toHaveBeenCalled()
    expect(rafQueue.pendingCount()).toBe(0)

    clientW = 900
    clientH = 700
    roCallbacks[0]([{ contentRect: { width: 900, height: 700 } } as ResizeObserverEntry], {} as ResizeObserver)
    expect(handlers.onResize).not.toHaveBeenCalled()
    expect(rafQueue.pendingCount()).toBe(1)

    canvas.width = 900
    canvas.height = 700
    now = 140
    expect(source.captureCurrentFrame()).toBeUndefined()
    rafQueue.flushNext(now)
    expect(handlers.onResize).not.toHaveBeenCalled()
    expect(rafQueue.pendingCount()).toBe(1)

    transparent = false
    now = 156
    rafQueue.flushNext(now)
    expect(handlers.onResize).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(0)
    expect(source.captureCurrentFrame()).toMatchObject({ width: 900, height: 700 })

    roCallbacks[0]([{ contentRect: { width: 900, height: 700 } } as ResizeObserverEntry], {} as ResizeObserver)
    expect(handlers.onResize).toHaveBeenCalledTimes(1)

    unsubscribe()
  })
})

it.each(['canvas', 'video'] as const)('把 %s 帧循环迁到新窗口，并在暂停时刷新当前画面', (tag) => {
  const openerRaf = createFakeRafQueue()
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  try {
    const pipWindow = iframe.contentWindow!
    const pipRaf = createFakeRafQueue(pipWindow, 0)
    Object.defineProperty(pipWindow.performance, 'timeOrigin', { value: performance.timeOrigin + 10_000 })
    const { bus, emit } = createFakeEventBus()
    const element = document.createElement(tag)
    const core = { ...createBinding(PlayerCoreType.AvPlayer, element), paused: false }
    if (element instanceof HTMLVideoElement) {
      Object.defineProperty(element, 'paused', { get: () => core.paused })
      Object.defineProperty(element, 'requestVideoFrameCallback', { value: undefined })
    }
    const { frames, handlers } = createHandlers()
    const unsubscribe = createVideoFrameSource(core, bus, false)!.subscribe(handlers)
    expect(openerRaf.pendingCount()).toBe(1)

    pipWindow.document.body.append(element)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(openerRaf.caf).toHaveBeenCalledWith(1)
    expect(openerRaf.pendingCount()).toBe(0)
    expect(pipRaf.pendingCount()).toBe(1)

    document.body.append(element)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(pipRaf.caf).toHaveBeenCalledWith(0)
    expect(pipRaf.pendingCount()).toBe(0)
    expect(openerRaf.pendingCount()).toBe(1)

    pipWindow.document.body.append(element)
    emit(EVENTS.RENDER_HOST_CHANGE)
    openerRaf.flushNext()
    expect(frames).toHaveLength(0)
    pipRaf.flushNext()
    expect(frames).toHaveLength(1)
    expect(frames[0].now).toBe(10_016)
    expect(pipRaf.pendingCount()).toBe(1)

    core.paused = true
    if (element instanceof HTMLVideoElement)
      element.dispatchEvent(new Event('pause'))
    else
      emit(EVENTS.PAUSED)
    document.adoptNode(element)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(handlers.onCurrentData).toHaveBeenCalledOnce()
    expect(pipRaf.pendingCount()).toBe(0)
    if (tag === 'canvas')
      expect(openerRaf.pendingCount()).toBe(1)
    unsubscribe()
    expect(openerRaf.pendingCount()).toBe(0)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(handlers.onCurrentData).toHaveBeenCalledOnce()
  }
  finally {
    iframe.remove()
  }
})

it('使用小窗 rAF 绕过停在主窗口的原生帧回调，归还后恢复原生回调', () => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  try {
    const pipWindow = iframe.contentWindow!
    const pipRaf = createFakeRafQueue(pipWindow)
    const { bus, emit } = createFakeEventBus()
    const video = document.createElement('video')
    const request = vi.fn(() => 3)
    const cancel = vi.fn()
    Object.defineProperties(video, {
      paused: { value: false },
      requestVideoFrameCallback: { value: request },
      cancelVideoFrameCallback: { value: cancel },
    })

    let totalVideoFrames = 10
    let currentTime = 1.25
    Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime })
    Object.defineProperty(video, 'getVideoPlaybackQuality', {
      configurable: true,
      value: () => ({ totalVideoFrames }),
    })

    const { frames, handlers } = createHandlers()
    const unsubscribe = createVideoFrameSource(createBinding(PlayerCoreType.Hls, video), bus, false)!.subscribe(handlers)
    expect(request).toHaveBeenCalledOnce()
    pipWindow.document.body.append(video)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(cancel).toHaveBeenCalledExactlyOnceWith(3)
    expect(request).toHaveBeenCalledOnce()
    pipRaf.flushNext(16)
    pipRaf.flushNext(32)
    expect(frames).toHaveLength(1)
    expect(pipRaf.pendingCount()).toBe(1)

    totalVideoFrames = 11
    currentTime = 1.29
    pipRaf.flushNext(48)
    expect(frames).toHaveLength(2)

    video.dispatchEvent(new Event('seeked'))
    pipRaf.flushNext(64)
    expect(frames).toHaveLength(3)

    document.adoptNode(video)
    emit(EVENTS.RENDER_HOST_CHANGE)
    expect(pipRaf.pendingCount()).toBe(0)
    expect(request).toHaveBeenCalledTimes(2)
    unsubscribe()
  }
  finally {
    iframe.remove()
  }
})
