// @vitest-environment jsdom
import type { AvPlayerRuntimeInfo } from '../../hooks/playerCore/avPlayerRuntimeInfo'
import type { BeautyAnalysis, BeautyFrame } from '../beauty'
import type { RenderFrameInput } from '../engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventMitt, EVENTS } from '../../events'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { NEUTRAL_COLOR_GRADE } from '../engine'
import { createVideoFrameSource } from '../frameSource'
import { createVideoColorPipeline } from '../pipeline'

const createWorker = vi.hoisted(() => vi.fn())
vi.mock('../beauty/analyze.worker?worker&inline', () => ({
  default: class {
    constructor() {
      return createWorker()
    }
  },
}))

function bitmap() {
  return { width: 64, height: 64, close: vi.fn() } as unknown as ImageBitmap
}

function setup(mode: 'worker' | 'mse' | 'mp4' | 'hls') {
  let now = 0
  let nextRaf = 0
  const rafs = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    rafs.set(++nextRaf, callback)
    return nextRaf
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => rafs.delete(id))

  const samples: BeautyFrame[] = []
  const worker = {
    onmessage: undefined as ((event: { data: BeautyAnalysis }) => void) | undefined,
    postMessage: (sample: BeautyFrame) => samples.push(sample),
    terminate: vi.fn(),
  }
  createWorker.mockReturnValue(worker)
  vi.stubGlobal('OffscreenCanvas', class {
    transferToImageBitmap = bitmap
    getContext() { return { drawImage: vi.fn() } }
  })

  const element = document.createElement(mode === 'worker' ? 'canvas' : 'video')
  const bus = new EventMitt()
  let mediaTime = 0.45
  let seeking = false
  const coreType = mode === 'mp4'
    ? PlayerCoreType.Mp4
    : mode === 'hls'
      ? PlayerCoreType.Hls
      : PlayerCoreType.AvPlayer
  const core = {
    type: coreType,
    paused: true,
    currentTime: mediaTime,
    playbackRate: 1,
    videoWidth: 64,
    videoHeight: 64,
    runtimeInfo: coreType === PlayerCoreType.AvPlayer
      ? ((mode === 'worker'
          ? { mode: 'custom', videoRenderer: 'webgl', workers: { videoRenderer: true } }
          : { mode: 'mse', videoRenderer: 'browser' }) satisfies AvPlayerRuntimeInfo)
      : undefined,
    getRenderElement: () => element,
    getRenderTime: () => mediaTime,
  }
  if (mode !== 'worker') {
    Object.defineProperties(element, {
      paused: { get: () => core.paused },
      currentTime: { get: () => mediaTime },
      seeking: { get: () => seeking },
      readyState: { value: 4 },
      videoWidth: { value: 64 },
      videoHeight: { value: 64 },
    })
  }
  const host = document.createElement('div')
  const draws: RenderFrameInput[] = []
  const pipeline = createVideoColorPipeline({}, {
    createRenderer: () => ({
      setSkin: vi.fn(),
      draw: (frame) => {
        draws.push(frame)
        return { x: 0, y: 0, width: frame.width, height: frame.height }
      },
      trimMemory: vi.fn(),
      restore: vi.fn(),
      dispose: vi.fn(),
    }),
  })
  pipeline.attach(createVideoFrameSource(core, bus, false), host)

  function notify(data: BeautyAnalysis) {
    worker.onmessage?.({ data })
  }

  return {
    element,
    host,
    setSmoothing(smoothing: number) {
      pipeline.reconcile({
        colorGrade: NEUTRAL_COLOR_GRADE,
        disabledHDR: false,
        panelOpen: false,
        beauty: { mode: 'guided', smoothing },
        debugVisible: false,
      })
    },
    startAnalysis() {
      notify({ kind: 'ready' })
    },
    setPaused(paused: boolean, time = now) {
      now = time
      core.paused = paused
      if (mode === 'worker')
        bus.emit(paused ? EVENTS.PAUSED : EVENTS.PLAYING, undefined)
      else
        element.dispatchEvent(new Event(paused ? 'pause' : 'play'))
    },
    beginSeek() {
      seeking = true
      if (mode === 'worker')
        bus.emit(EVENTS.SEEKING, undefined)
      else
        element.dispatchEvent(new Event('seeking'))
    },
    endSeek(time: number) {
      seeking = false
      mediaTime = time
      if (mode === 'worker')
        bus.emit(EVENTS.SEEKED, undefined)
      else
        element.dispatchEvent(new Event('seeked'))
    },
    frame(at: number, time = mediaTime) {
      now = at
      mediaTime = time
      const pending = [...rafs.values()]
      rafs.clear()
      for (const callback of pending)
        callback(now)
    },
    takeSample() {
      const sample = samples.shift()
      expect(sample).toBeDefined()
      notify({ kind: 'accepted', sequence: sample!.sequence })
      return sample!
    },
    finishSample(sample: BeautyFrame, hasFace = true) {
      const mask = bitmap()
      notify({ ...sample, kind: 'mask', skin: hasFace ? { mask, bounds: [0, 0, 1, 1] } : undefined })
      return mask
    },
    get drawCount() { return draws.length },
    get lastDraw() { return draws[draws.length - 1] },
    holdSeekPresentation: pipeline.holdSeekPresentation,
    resetSource: pipeline.resetSource,
    dispose: pipeline.dispose,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('portrait smoothing time on AvPlayer', () => {
  it.each(['worker', 'mse'] as const)('applies the live slider at full strength on %s', (mode) => {
    const h = setup(mode)
    try {
      h.setSmoothing(0.5)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      expect(h.lastDraw?.beauty?.strength).toBe(0.5)
      h.setPaused(false)

      h.setSmoothing(0.2)
      h.frame(100, mode === 'worker' ? 0.45 : 0.55)
      reportSample()
      expect(h.lastDraw?.beauty?.strength).toBe(0.2)
      h.frame(280, mode === 'worker' ? 0.45 : 0.73)
      reportSample()
      h.frame(440, mode === 'worker' ? 0.45 : 0.89)
      const beforeStep = h.takeSample()
      h.setSmoothing(1)
      h.frame(500, 0.95)
      expect(h.lastDraw?.beauty?.strength).toBe(1)
      h.finishSample(beforeStep)
      expect(h.takeSample().mediaTime).toBe(0.95)
      h.frame(810, mode === 'worker' ? 0.95 : 1.26)
      expect(h.lastDraw?.beauty?.strength).toBe(1)
    }
    finally {
      h.dispose()
    }

    function reportSample() {
      h.finishSample(h.takeSample())
    }
  })

  it.each(['worker', 'mse'] as const)('keeps the paused picture through a second seek on %s until its own analysis finishes', (mode) => {
    const h = setup(mode)
    try {
      h.setSmoothing(0.6)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)
      const draws = h.drawCount

      h.beginSeek()
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)
      h.endSeek(4)
      h.frame(16)
      const first = h.takeSample()
      expect(first.mediaTime).toBe(4)
      h.beginSeek()
      h.endSeek(2)
      h.frame(32)
      const second = h.takeSample()
      expect(second.mediaTime).toBe(2)

      expect(h.finishSample(first).close).toHaveBeenCalledOnce()
      expect(h.drawCount).toBe(draws)
      h.finishSample(second)
      expect(h.drawCount).toBe(draws + 1)
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)
    }
    finally {
      h.dispose()
    }
  })

  it('keeps smoothing when dragging the progress bar pauses playback before the seek', () => {
    const h = setup('worker')
    try {
      h.setSmoothing(0.6)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      h.setPaused(false)
      h.frame(100)
      h.takeSample()
      const draws = h.drawCount

      h.holdSeekPresentation()
      h.setPaused(true, 115)
      const pausedSample = h.takeSample()
      expect(h.drawCount).toBe(draws)
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)

      h.beginSeek()
      h.endSeek(4)
      h.frame(133)
      const target = h.takeSample()
      expect(h.finishSample(pausedSample).close).toHaveBeenCalledOnce()
      expect(h.drawCount).toBe(draws)
      h.finishSample(target)
      expect(h.drawCount).toBe(draws + 1)
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)
    }
    finally {
      h.dispose()
    }
  })

  it('ignores a no-face result for an earlier playing frame when the seek target is now paused', () => {
    const h = setup('mse')
    try {
      h.setSmoothing(0.6)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      h.setPaused(false)
      const draws = h.drawCount
      h.beginSeek()
      h.endSeek(4)
      h.frame(16)
      const playing = h.takeSample()
      h.frame(24, 4.1)
      h.setPaused(true, 30)
      const paused = h.takeSample()

      h.finishSample(playing, false)
      expect(h.drawCount).toBe(draws)
      h.finishSample(paused)
      expect(h.drawCount).toBe(draws + 1)
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)
    }
    finally {
      h.dispose()
    }
  })

  it.each(['no face', 'timeout', 'disabled', 'context lost', 'source reset'] as const)('releases a paused seek hold on %s', (outcome) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = setup('mse')
    try {
      h.setSmoothing(0.6)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      const draws = h.drawCount
      h.beginSeek()
      h.endSeek(4)
      const sample = h.takeSample()
      expect(h.drawCount).toBe(draws)

      const canvas = h.host.querySelector('canvas')
      if (outcome === 'no face') {
        h.finishSample(sample, false)
      }
      else if (outcome === 'timeout') {
        vi.runOnlyPendingTimers()
      }
      else if (outcome === 'disabled') {
        h.setSmoothing(0)
      }
      else if (outcome === 'context lost') {
        canvas?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
        vi.runOnlyPendingTimers()
      }
      else {
        h.resetSource()
        expect(h.finishSample(sample).close).toHaveBeenCalledOnce()
        vi.runOnlyPendingTimers()
      }

      if (outcome === 'disabled' || outcome === 'context lost' || outcome === 'source reset') {
        expect(canvas?.hidden).toBe(true)
      }
      else {
        expect(canvas?.hidden).toBe(false)
        expect(h.drawCount).toBe(draws + 1)
        expect(h.lastDraw?.beauty).toBeUndefined()
      }
    }
    finally {
      h.dispose()
    }
  })

  it.each(['paused', 'resumed'] as const)('resamples the paused frame and invalidates on seek, with a result while %s', (completion) => {
    const h = setup('worker')
    try {
      h.setSmoothing(1)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      h.setPaused(false)
      h.frame(100)
      const liveSample = h.takeSample()
      const drawsBeforePause = h.drawCount
      h.setPaused(true, 115)
      const pausedSample = h.takeSample()
      expect(pausedSample.mediaTime).toBe(liveSample.mediaTime)
      expect(h.finishSample(liveSample).close).toHaveBeenCalledOnce()
      expect(h.drawCount).toBe(drawsBeforePause)
      expect(h.lastDraw?.beauty?.strength).toBe(1)
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)
      const resumedAt = completion === 'paused' ? 701 : 117
      if (completion === 'paused') {
        h.frame(700)
        h.finishSample(pausedSample)
        expect(h.drawCount).toBe(drawsBeforePause + 1)
        expect(h.lastDraw?.beauty?.strength).toBe(1)
      }
      h.setPaused(false, resumedAt)
      if (completion === 'resumed')
        h.finishSample(pausedSample)

      h.frame(resumedAt + 34)
      expect(h.lastDraw?.beauty?.strength).toBe(1)
      const preSeekSample = h.takeSample()
      const sourceCanvas = h.element as HTMLCanvasElement
      const draws = h.drawCount
      h.beginSeek()
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)
      h.endSeek(4)
      const staleMask = h.finishSample(preSeekSample)
      expect(staleMask.close).toHaveBeenCalledOnce()
      sourceCanvas.width = 500
      h.frame(resumedAt + 49)
      h.frame(resumedAt + 74)
      expect(h.drawCount).toBe(draws)
      const freshSample = h.takeSample()
      expect(freshSample.mediaTime).toBe(4)
      h.finishSample(freshSample)
      h.frame(resumedAt + 90)
      expect(h.lastDraw).toMatchObject({ source: sourceCanvas, width: 500, beauty: { strength: 1 } })
    }
    finally {
      h.dispose()
    }
  })

  it.each(['worker', 'mse', 'mp4', 'hls'] as const)('holds smoothed output on %s pause until paused analysis completes or releases on no-face/timeout', (mode) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = setup(mode)
    try {
      h.setSmoothing(0.6)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      h.setPaused(false, 0)
      h.frame(100, mode === 'worker' ? 0.45 : 0.55)
      const liveSample = h.takeSample()
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)

      if (mode !== 'worker')
        h.frame(125, 0.58)
      const drawsBeforePause = h.drawCount
      h.setPaused(true, 130)
      const pausedSample = h.takeSample()
      expect(pausedSample.immediate).toBe(true)
      expect(h.drawCount).toBe(drawsBeforePause)
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)

      h.finishSample(liveSample, false)
      expect(h.drawCount).toBe(drawsBeforePause)

      h.finishSample(pausedSample, false)
      expect(h.drawCount).toBe(drawsBeforePause + 1)
      expect(h.lastDraw?.beauty).toBeUndefined()
      expect(h.host.querySelector('canvas')?.hidden).toBe(false)

      h.setPaused(false, 200)
      h.frame(260, mode === 'worker' ? 0.45 : 0.7)
      h.finishSample(h.takeSample(), true)
      h.frame(270, mode === 'worker' ? 0.45 : 0.71)
      h.frame(410, mode === 'worker' ? 0.45 : 0.85)
      expect(h.lastDraw?.beauty?.strength).toBe(0.6)
      h.takeSample()

      const drawsBeforeSecondPause = h.drawCount
      if (mode !== 'worker')
        h.frame(440, 0.88)
      const drawsAtSecondPause = h.drawCount
      h.setPaused(true, 450)
      h.takeSample()
      expect(h.drawCount).toBe(drawsAtSecondPause)

      vi.runOnlyPendingTimers()
      expect(h.drawCount).toBe(drawsAtSecondPause + 1)
      expect(h.lastDraw?.beauty).toBeUndefined()
      expect(drawsAtSecondPause).toBeGreaterThanOrEqual(drawsBeforeSecondPause)
    }
    finally {
      h.dispose()
    }
  })

  it('holds smoothed output across rapid playing and paused canvas resizes without applying stale-geometry masks', () => {
    const resizeCallbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb)
      }

      observe() {}
      disconnect() {}
    })

    const h = setup('worker')
    const sourceCanvas = h.element as HTMLCanvasElement
    sourceCanvas.width = 640
    sourceCanvas.height = 360
    let clientW = 640
    let clientH = 360
    Object.defineProperty(sourceCanvas, 'clientWidth', { configurable: true, get: () => clientW })
    Object.defineProperty(sourceCanvas, 'clientHeight', { configurable: true, get: () => clientH })

    const fireRO = (w: number, hVal: number) => {
      clientW = w
      clientH = hVal
      const entry = { contentRect: { width: w, height: hVal } } as unknown as ResizeObserverEntry
      for (const cb of resizeCallbacks)
        cb([entry], {} as ResizeObserver)
    }

    try {
      h.setSmoothing(0.75)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      expect(h.lastDraw).toMatchObject({ width: 640, height: 360, beauty: { strength: 0.75 } })

      h.setPaused(false, 0)
      h.frame(50)
      const preResizeSample = h.takeSample()
      const drawsBeforeRO = h.drawCount
      fireRO(480, 360)
      h.frame(66)
      expect(h.drawCount).toBe(drawsBeforeRO + 1)
      expect(h.lastDraw).toMatchObject({ width: 640, height: 360, beauty: { strength: 0.75 } })

      const drawsBeforeBackingChange = h.drawCount
      sourceCanvas.width = 480
      sourceCanvas.height = 360
      h.frame(82)
      expect(h.drawCount).toBe(drawsBeforeBackingChange)
      expect(h.finishSample(preResizeSample).close).toHaveBeenCalledOnce()

      const resizedSample = h.takeSample()
      h.frame(98)
      expect(h.drawCount).toBe(drawsBeforeBackingChange)
      h.finishSample(resizedSample)
      h.frame(104)
      expect(h.drawCount).toBe(drawsBeforeBackingChange + 1)
      expect(h.lastDraw).toMatchObject({ width: 480, height: 360, beauty: { strength: 0.75 } })

      h.setPaused(true, 130)
      h.finishSample(h.takeSample())
      expect(h.lastDraw).toMatchObject({ width: 480, height: 360, beauty: { strength: 0.75 } })
      const drawsBeforePausedResize = h.drawCount

      fireRO(520, 320)
      h.frame(146)
      expect(h.drawCount).toBe(drawsBeforePausedResize)

      fireRO(400, 300)
      sourceCanvas.width = 520
      sourceCanvas.height = 320
      h.frame(162)
      const intermediateSample = h.takeSample()
      expect(h.drawCount).toBe(drawsBeforePausedResize)

      sourceCanvas.width = 400
      sourceCanvas.height = 300
      h.frame(178)
      const finalSample = h.takeSample()
      expect(h.finishSample(intermediateSample).close).toHaveBeenCalledOnce()
      expect(h.drawCount).toBe(drawsBeforePausedResize)

      fireRO(400, 300)
      h.finishSample(finalSample)
      expect(h.drawCount).toBe(drawsBeforePausedResize + 1)
      expect(h.lastDraw).toMatchObject({ width: 400, height: 300, beauty: { strength: 0.75 } })
    }
    finally {
      h.dispose()
    }
  })

  it('keeps seek blocking when resize or pause overlaps an active seek', () => {
    const h = setup('worker')
    const sourceCanvas = h.element as HTMLCanvasElement
    sourceCanvas.width = 640
    sourceCanvas.height = 360
    try {
      h.setSmoothing(0.8)
      h.startAnalysis()
      h.finishSample(h.takeSample())
      h.setPaused(false, 0)
      h.frame(50)
      const preSeekSample = h.takeSample()
      const draws = h.drawCount

      h.beginSeek()
      sourceCanvas.width = 500
      sourceCanvas.height = 320
      h.frame(66)
      h.setPaused(true, 80)
      expect(h.finishSample(preSeekSample).close).toHaveBeenCalledOnce()
      expect(h.drawCount).toBe(draws)

      h.endSeek(6)
      h.frame(96)
      const seekSample = h.takeSample()
      expect(seekSample.mediaTime).toBe(6)
      expect(h.drawCount).toBe(draws)
      h.finishSample(seekSample)
      expect(h.drawCount).toBe(draws + 1)
      expect(h.lastDraw).toMatchObject({ width: 500, height: 320, beauty: { strength: 0.8 } })
    }
    finally {
      h.dispose()
    }
  })

  it.each(['mp4', 'hls'] as const)('keeps full smoothing across rapid pause-play toggles and VideoFrame timestamp offsets on %s', (mode) => {
    let frameTimestampUs = 433_333
    vi.stubGlobal('VideoFrame', class {
      timestamp = frameTimestampUs
      close = vi.fn()
      clone() {
        return { close: vi.fn() }
      }
    })
    const h = setup(mode)
    try {
      h.setSmoothing(0.8)
      h.startAnalysis()
      const initialSample = h.takeSample()
      expect(initialSample.mediaTime).toBeCloseTo(0.433333, 6)
      h.finishSample(initialSample)
      expect(h.lastDraw?.beauty?.strength).toBe(0.8)

      h.setPaused(false, 0)
      frameTimestampUs = 500_000
      h.frame(60, 0.52)
      h.finishSample(h.takeSample())
      expect(h.lastDraw?.beauty?.strength).toBe(0.8)

      frameTimestampUs = 600_000
      const drawsBeforeRapidToggle = h.drawCount
      h.setPaused(true, 100)
      const pausedSample = h.takeSample()
      expect(pausedSample.immediate).toBe(true)
      expect(h.drawCount).toBe(drawsBeforeRapidToggle)

      h.setPaused(false, 120)
      frameTimestampUs = 633_333
      h.frame(136, 0.65)
      expect(h.drawCount).toBe(drawsBeforeRapidToggle + 1)
      expect(h.lastDraw?.beauty?.strength).toBe(0.8)

      h.finishSample(pausedSample)
      frameTimestampUs = 666_667
      h.frame(152, 0.68)
      expect(h.lastDraw?.beauty?.strength).toBe(0.8)
    }
    finally {
      h.dispose()
    }
  })
})
