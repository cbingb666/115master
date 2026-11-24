// @vitest-environment jsdom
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

function createFakeRafQueue() {
  let nextId = 1
  const callbacks = new Map<number, FrameRequestCallback>()
  const raf = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++
    callbacks.set(id, cb)
    return id
  })
  const caf = vi.fn((id: number) => {
    callbacks.delete(id)
  })
  vi.stubGlobal('requestAnimationFrame', raf)
  vi.stubGlobal('cancelAnimationFrame', caf)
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
    const canvas = document.createElement('canvas')

    const hls = createVideoFrameSource(createBinding(PlayerCoreType.Hls, video), bus, true)
    expect(hls?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: true,
      seekSync: true,
      matchMacVideoOverlay: false,
    })

    const mp4Mac = createVideoFrameSource(createBinding(PlayerCoreType.Mp4, video), bus, true)
    expect(mp4Mac?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: true,
      seekSync: true,
      matchMacVideoOverlay: true,
    })

    const mp4Linux = createVideoFrameSource(createBinding(PlayerCoreType.Mp4, video), bus, false)
    expect(mp4Linux?.capabilities.matchMacVideoOverlay).toBe(false)

    const native = createVideoFrameSource(createBinding(PlayerCoreType.Native, video), bus, true)
    expect(native?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: false,
      seekSync: false,
      matchMacVideoOverlay: false,
    })

    const avPlayer = createVideoFrameSource(createBinding(PlayerCoreType.AvPlayer, canvas), bus, true)
    expect(avPlayer?.capabilities).toEqual({
      colorGrading: true,
      disableHdr: true,
      portraitBeauty: false,
      seekSync: false,
      matchMacVideoOverlay: false,
    })
  })

  it('skips overlay canvases marked with data-video-color-layer and tolerates uninitialized cores', () => {
    const { bus } = createFakeEventBus()

    const outputLayer = document.createElement('canvas')
    outputLayer.setAttribute(VIDEO_COLOR_LAYER_ATTR, 'output')
    expect(createVideoFrameSource(createBinding(PlayerCoreType.AvPlayer, outputLayer), bus, false)).toBeUndefined()

    const seekCoverLayer = document.createElement('canvas')
    seekCoverLayer.setAttribute(VIDEO_COLOR_LAYER_ATTR, 'seek-cover')
    expect(createVideoFrameSource(createBinding(PlayerCoreType.AvPlayer, seekCoverLayer), bus, false)).toBeUndefined()

    const throwingCore = createBinding(PlayerCoreType.Native, null, {
      getRenderElement() {
        throw new Error('videoElementRef is not found')
      },
    })
    expect(createVideoFrameSource(throwingCore, bus, false)).toBeUndefined()
  })

  it('starts and stops AvPlayer canvas rAF on PLAYING and PAUSED, and runs trailing rAF frames on SEEKED', () => {
    const rafQueue = createFakeRafQueue()
    const { bus, emit } = createFakeEventBus()
    const canvas = document.createElement('canvas')
    canvas.width = 1920
    canvas.height = 1080
    const core = {
      type: PlayerCoreType.AvPlayer,
      paused: true,
      currentTime: 4.2,
      playbackRate: 1,
      videoWidth: 1920,
      videoHeight: 1080,
      getRenderElement: () => canvas,
    }

    const source = createVideoFrameSource(core, bus, false)
    expect(source).toBeDefined()
    const { frames, handlers } = createHandlers()
    const unsubscribe = source!.subscribe(handlers)

    expect(rafQueue.pendingCount()).toBe(0)

    // AvPlayer emits PLAYING before mutating core.paused to false.
    emit(EVENTS.PLAYING)
    core.paused = false
    expect(handlers.onPlay).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(16)
    expect(frames).toHaveLength(1)
    expect(frames[0].mediaTime).toBe(4.2)
    expect(rafQueue.pendingCount()).toBe(1)

    // AvPlayer emits PAUSED before mutating core.paused to true.
    emit(EVENTS.PAUSED)
    core.paused = true
    expect(handlers.onPause).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(0)

    emit(EVENTS.SEEKING)
    expect(source!.isSeeking()).toBe(true)
    expect(handlers.onSeeking).toHaveBeenCalledTimes(1)

    core.currentTime = 12.5
    emit(EVENTS.SEEKED)
    expect(source!.isSeeking()).toBe(false)
    expect(handlers.onSeeked).toHaveBeenCalledTimes(1)
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(32)
    expect(frames).toHaveLength(2)
    expect(frames[1].mediaTime).toBe(12.5)
    expect(rafQueue.pendingCount()).toBe(1)

    rafQueue.flushNext(48)
    expect(frames).toHaveLength(3)
    expect(rafQueue.pendingCount()).toBe(0)

    const captured = source!.captureCurrentFrame()
    expect(captured?.image).toBe(canvas)
    expect(captured?.width).toBe(1920)
    expect(captured?.height).toBe(1080)
    expect(captured?.mediaTime).toBe(12.5)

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
})
