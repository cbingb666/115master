// @vitest-environment jsdom

import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { CaptureAdapter, GifQualityPreset } from '../types.js'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { useCapture } from '../useCapture.js'

const createdUrls: string[] = []
const revokedUrls: string[] = []

function createMockCanvasContext() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    fill: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(255),
    })),
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    lineJoin: 'round',
    miterLimit: 2,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  }
}

function setupHarness(overrides: {
  coreType?: PlayerCoreType
  canplay?: boolean
  paused?: boolean
  currentTime?: number
  duration?: number
  currentSource?: VideoSource | null
  sources?: VideoSource[]
  adapter?: CaptureAdapter
  subtitleText?: string
  isOriginalAss?: boolean
  autoSave?: boolean
} = {}) {
  const video = document.createElement('video')
  Object.defineProperties(video, {
    readyState: { value: 4, configurable: true },
    videoWidth: { value: 1280, configurable: true },
    videoHeight: { value: 720, configurable: true },
  })

  const core = {
    type: overrides.coreType ?? PlayerCoreType.Hls,
    canplay: overrides.canplay ?? true,
    paused: overrides.paused ?? false,
    currentTime: overrides.currentTime ?? 25,
    duration: overrides.duration ?? 120,
    videoWidth: 1280,
    videoHeight: 720,
    play: vi.fn(async () => {
      core.paused = false
    }),
    pause: vi.fn(async () => {
      core.paused = true
    }),
    seek: vi.fn(async (sec: number) => {
      core.currentTime = sec
      return 'completed' as const
    }),
    getRenderElement: vi.fn(() => video),
  }

  const defaultSource: VideoSource = {
    name: '1080P',
    url: 'http://localhost/video.m3u8',
    type: 'hls',
    extension: 'm3u8',
    quality: 1080,
    displayQuality: '1080P',
  }

  const mediaId = ref('video-1')
  const playerCore = shallowRef<PlaybackCore | undefined>(core as unknown as PlaybackCore)
  const sources = ref<VideoSource[]>(overrides.sources ?? [defaultSource])
  const currentSource = shallowRef<VideoSource | null>(overrides.currentSource === undefined ? defaultSource : overrides.currentSource)
  const hud = { show: vi.fn() }
  const wakeControls = vi.fn()
  const includeSubtitle = ref(true)
  const gifPreset = ref<GifQualityPreset>('standard')
  const autoSaveScreenshot = ref(overrides.autoSave ?? false)
  const hasActiveSubtitle = ref(Boolean(overrides.subtitleText))

  const scope = effectScope()
  const capture = scope.run(() => useCapture({
    mediaId: () => mediaId.value,
    videoTitle: () => '测试影片.mp4',
    playerCore,
    sources,
    currentSource,
    fatalError: shallowRef(undefined),
    isInterrupted: shallowRef(false),
    isPip: shallowRef(false),
    transform: {
      rotate: shallowRef(0),
      flipX: shallowRef(false),
      flipY: shallowRef(false),
    },
    videoColor: {
      isModified: shallowRef(false),
      preview: { revision: shallowRef(0), renderSource: img => img },
    },
    hasActiveSubtitle,
    subtitleAppearance: () => undefined,
    getSubtitleAtTime: () => overrides.subtitleText
      ? { text: overrides.subtitleText, isOriginalAss: Boolean(overrides.isOriginalAss) }
      : null,
    autoSaveScreenshot,
    includeSubtitle,
    gifPreset,
    hud,
    wakeControls,
    adapter: () => overrides.adapter,
  }))!

  return {
    scope,
    capture,
    core,
    mediaId,
    currentSource,
    sources,
    hud,
    wakeControls,
    includeSubtitle,
    gifPreset,
    autoSaveScreenshot,
  }
}

beforeEach(() => {
  createdUrls.length = 0
  revokedUrls.length = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:capture-test-${createdUrls.length + 1}`
    createdUrls.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    revokedUrls.push(url)
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const mockCtx = createMockCanvasContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
    cb(new Blob([new Uint8Array([0x89, 0x50, 0x4E, 0x47])], { type: 'image/png' }))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('useCapture state machine', () => {
  it('blocks actions with HUD feedback when video is not ready', async () => {
    const { scope, capture, hud } = setupHarness({ canplay: false })
    expect(capture.canCapture.value).toBe(false)

    await capture.screenshot()
    expect(hud.show).toHaveBeenCalledWith(expect.objectContaining({ title: '视频尚未就绪' }))

    capture.enterClipMode()
    expect(capture.clipModeActive.value).toBe(false)
    scope.stop()
  })

  it('captures PNG screenshot, renders ASS fallback notice, and replaces previous card cleanly', async () => {
    const { scope, capture } = setupHarness({
      subtitleText: '你好，世界',
      isOriginalAss: true,
    })

    await capture.screenshot()
    expect(capture.resultCard.value).toMatchObject({
      kind: 'screenshot',
      width: 1280,
      height: 720,
      note: '特效字幕已按文本合成',
      autoSaved: false,
    })
    const firstUrl = capture.resultCard.value!.blobUrl

    await capture.screenshot()
    expect(revokedUrls).toContain(firstUrl)
    expect(capture.resultCard.value!.blobUrl).not.toBe(firstUrl)
    scope.stop()
  })

  it('detects Native CORS SecurityError and shows explicit warning without silent black image', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {
      throw new DOMException('Tainted canvases may not be exported.', 'SecurityError')
    })
    const { scope, capture, hud } = setupHarness({
      coreType: PlayerCoreType.Native,
      currentSource: {
        name: 'Ultra',
        url: 'https://cdn.example.com/movie.mp4',
        type: 'auto',
        extension: 'mp4',
        quality: 0,
      },
    })

    expect(capture.isCorsRestricted.value).toBe(true)
    await capture.screenshot()
    expect(capture.resultCard.value).toBeNull()
    expect(hud.show).toHaveBeenCalledWith(expect.objectContaining({
      key: 'capture-cors',
      title: expect.stringContaining('跨域限制'),
    }))
    scope.stop()
  })

  it('handles A-B clip mode entry, I/O shortcuts, non-blocking export, and episode change abort', async () => {
    let resolveExport: ((value: { blob: Blob, actualStart: number, actualEnd: number }) => void) | undefined
    let capturedSignal: AbortSignal | undefined
    const exportVideoClip = vi.fn(({ signal, onProgress }) => {
      capturedSignal = signal
      onProgress({ stage: 'downloading', progress: 50, completedSegments: 1, totalSegments: 2 })
      return new Promise<{ blob: Blob, actualStart: number, actualEnd: number }>((resolve) => {
        resolveExport = resolve
      })
    })

    const { scope, capture, hud, mediaId } = setupHarness({
      currentTime: 30,
      duration: 120,
      adapter: { exportVideoClip },
    })

    capture.setClipStartAtCurrent()
    expect(capture.clipModeActive.value).toBe(true)
    expect(capture.clipRange.value).toEqual({ start: 30, end: 40 })

    // 进入 A-B 模式应自动关闭残留的截图结果卡并释放 blob URL。
    capture.exitClipMode()
    await capture.screenshot()
    expect(capture.resultCard.value).not.toBeNull()
    capture.toggleClipMode()
    expect(capture.clipModeActive.value).toBe(true)
    expect(capture.resultCard.value).toBeNull()

    const exportPromise = capture.exportClip()
    // 点击导出后立即退出 A-B 选区模式恢复观影。
    expect(capture.clipModeActive.value).toBe(false)
    expect(capture.task.value).toMatchObject({ kind: 'exporting-clip', progress: 50 })

    // 导出中拒绝并发启动快速录制。
    await capture.startQuickGif()
    expect(hud.show).toHaveBeenCalledWith(expect.objectContaining({ key: 'capture-busy' }))

    resolveExport!({
      blob: new Blob([new Uint8Array(1024)], { type: 'video/mp4' }),
      actualStart: 30,
      actualEnd: 40,
    })
    await exportPromise

    expect(capture.task.value).toMatchObject({ kind: 'clip-done', sizeBytes: 1024 })
    expect(capturedSignal?.aborted).toBe(false)

    // 切集自动清理完成态与选区。
    capture.enterClipMode()
    mediaId.value = 'video-2'
    await Promise.resolve()
    expect(capture.clipModeActive.value).toBe(false)
    expect(capture.task.value.kind).toBe('idle')
    scope.stop()
  })

  it('handles quick GIF recording auto-play, short-duration guard, and Escape cancel', async () => {
    vi.useFakeTimers()
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const rafQueue: FrameRequestCallback[] = []
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})

    const { scope, capture, core, hud } = setupHarness({ paused: true })
    await capture.startQuickGif()
    expect(core.play).toHaveBeenCalledOnce()
    expect(capture.isRecordingGif.value).toBe(true)

    // < 500ms 停止提示过短并取消。
    now = 1200
    await capture.stopQuickGif('manual')
    expect(capture.task.value.kind).toBe('idle')
    expect(hud.show).toHaveBeenCalledWith(expect.objectContaining({ title: '录制时间过短' }))

    // 重新开录并按 Esc 取消。
    now = 2000
    await capture.startQuickGif()
    expect(capture.handleEscape()).toBe(true)
    expect(capture.task.value.kind).toBe('idle')
    scope.stop()
  })
})
