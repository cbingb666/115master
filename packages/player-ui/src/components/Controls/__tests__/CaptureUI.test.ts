// @vitest-environment jsdom

import type { CaptureContext } from '@115master/player-features'
import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { PopupHost } from '@115master/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, provide, ref, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import CaptureClipToolbar from '../CaptureClipToolbar'
import CaptureRangeBar from '../CaptureRangeBar'
import CaptureResultCard from '../CaptureResultCard'
import CaptureStatusDock from '../CaptureStatusDock'
import ControlBar from '../ControlBar'
import MoreButton from '../MoreButton'
import ProgressBar from '../ProgressBar'

const apps: ReturnType<typeof createApp>[] = []

function unmountAll() {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
}

function createMockContext(overrides: Partial<CaptureContext> = {}) {
  const clipModeActive = shallowRef(false)
  const clipRange = shallowRef({ start: 10, end: 20 })
  const clipFormat = shallowRef<'video' | 'gif'>('video')
  const clipLooping = shallowRef(false)
  const clipDraggingHandle = shallowRef<'start' | 'end' | null>(null)
  const clipDragTime = shallowRef<number | null>(null)
  const task = shallowRef<CaptureContext['task']['value']>({ kind: 'idle' })
  const resultCard = shallowRef<CaptureContext['resultCard']['value']>(null)
  const includeSubtitle = ref(true)
  const gifPreset = ref<'smooth' | 'standard' | 'clear'>('standard')
  const hasActiveSubtitle = ref(true)
  const canCapture = computed(() => true)
  const isCorsRestricted = computed(() => false)
  const isRecordingGif = computed(() => task.value.kind === 'recording-gif')
  const isBusy = computed(() => task.value.kind !== 'idle' && task.value.kind !== 'clip-done')
  const hasActiveDock = computed(() => task.value.kind !== 'idle')
  const clipDuration = computed(() => Math.max(0, Math.round((clipRange.value.end - clipRange.value.start) * 10) / 10))
  const videoClipCapabilities = computed<CaptureContext['videoClipCapabilities']['value']>(() => ({
    active: {
      kind: 'hls',
      source: { name: '1080P', url: '/1080.m3u8', type: 'hls', extension: 'm3u8', quality: 1080, displayQuality: '1080P' },
      label: 'HLS 无损快切 · 1080P',
      detail: '按关键帧对齐秒级封装为标准 MP4',
      fallbackFromOriginal: false,
    },
    options: [],
  }))
  const clipValidation = computed<CaptureContext['clipValidation']['value']>(() => {
    if (clipFormat.value === 'gif' && clipDuration.value > 15)
      return { valid: false, severity: 'error', message: 'GIF 最长支持 15 秒，请缩短区间或改存视频' }
    return { valid: true, severity: 'ok' }
  })

  const capture: CaptureContext = {
    canCapture,
    isCorsRestricted,
    isBusy,
    isRecordingGif,
    hasActiveDock,
    hasActiveSubtitle,
    autoSaveScreenshot: ref(false),
    includeSubtitle,
    gifPreset,
    task,
    resultCard,
    shutterFlashActive: shallowRef(false),
    clipModeActive,
    clipRange,
    clipDuration,
    clipFormat,
    clipLooping,
    clipDraggingHandle,
    clipDragTime,
    clipSelectedSourceUrl: shallowRef(undefined),
    videoClipCapabilities,
    clipValidation,
    canAccelerateTranscode: computed(() => false),
    screenshot: vi.fn(async () => {}),
    startQuickGif: vi.fn(async () => {}),
    stopQuickGif: vi.fn(async () => {}),
    toggleQuickGif: vi.fn(async () => {}),
    cancelActiveTask: vi.fn(),
    enterClipMode: vi.fn(() => {
      clipModeActive.value = true
    }),
    exitClipMode: vi.fn(() => {
      clipModeActive.value = false
    }),
    toggleClipMode: vi.fn(() => {
      clipModeActive.value = !clipModeActive.value
    }),
    setClipStart: vi.fn((sec: number) => {
      clipRange.value = { ...clipRange.value, start: sec }
    }),
    setClipEnd: vi.fn((sec: number) => {
      clipRange.value = { ...clipRange.value, end: sec }
    }),
    nudgeClipStart: vi.fn((delta: number) => {
      clipRange.value = { ...clipRange.value, start: clipRange.value.start + delta }
    }),
    nudgeClipEnd: vi.fn((delta: number) => {
      clipRange.value = { ...clipRange.value, end: clipRange.value.end + delta }
    }),
    setClipStartAtCurrent: vi.fn(),
    setClipEndAtCurrent: vi.fn(),
    setClipDragState: vi.fn((handle, time) => {
      clipDraggingHandle.value = handle
      clipDragTime.value = time
    }),
    toggleClipLoop: vi.fn(() => {
      clipLooping.value = !clipLooping.value
    }),
    selectClipSource: vi.fn(),
    exportClip: vi.fn(async () => {}),
    accelerateTranscode: vi.fn(async () => {}),
    copyResultScreenshot: vi.fn(async () => true),
    downloadResultCard: vi.fn(),
    dismissResultCard: vi.fn(() => {
      resultCard.value = null
    }),
    retakeGif: vi.fn(async () => {}),
    redownloadClip: vi.fn(),
    dismissClipDone: vi.fn(() => {
      task.value = { kind: 'idle' }
    }),
    pauseClipDoneAutoDismiss: vi.fn(),
    resumeClipDoneAutoDismiss: vi.fn(),
    handleEscape: vi.fn(() => false),
    ...overrides,
  }

  const ctx = {
    refs: { rootRef: shallowRef(null), playerElementRef: shallowRef(null) },
    rootProps: { progressBarLayout: 'separate', sources: ref([]), seekSeconds: 5 },
    rootPropsVm: { showPlaylist: ref(false), quality: ref(0) },
    playerCore: shallowRef({
      canplay: true,
      paused: false,
      currentTime: 15,
      duration: 100,
      volume: 80,
      muted: false,
      playbackRate: 1,
      togglePlay: vi.fn(),
      seek: vi.fn(async () => 'completed'),
    }),
    source: {
      list: ref([]),
      current: shallowRef(null),
      isSwitching: shallowRef(false),
      isInterrupt: shallowRef(false),
      fatalError: shallowRef(undefined),
      recovery: shallowRef(undefined),
    },
    audio: {
      muted: ref(false),
      volume: ref(80),
      toggleMute: vi.fn(),
      setVolume: vi.fn(),
      restoring: shallowRef(false),
      recoveryTip: computed(() => ''),
    },
    playbackRate: { current: ref(1), list: [0.5, 1, 2], set: vi.fn() },
    progressBar: {
      progressBarWrapperRef: shallowRef(null),
      progressBarWidth: ref(600),
      displayedProgress: computed(() => 15),
      isDragging: computed(() => false),
      isSeeking: shallowRef(false),
      isPositionPending: computed(() => false),
      dragProgress: shallowRef(0),
      previewTime: shallowRef(0),
      previewProgress: shallowRef(0),
      isPreviewVisible: shallowRef(false),
      isHovering: computed(() => false),
      duration: computed(() => 100),
      setThumbnailRef: vi.fn(),
      handleBarWrapperPointerDown: vi.fn(),
      handleBarWrapperPointerEnter: vi.fn(),
      handleBarWrapperPointerMove: vi.fn(),
      handleBarWrapperPointerLeave: vi.fn(),
      cancelDrag: vi.fn(),
    },
    controls: {
      visible: shallowRef(true),
      mainRef: shallowRef(null),
      transportRef: shallowRef(null),
      progressCueRef: shallowRef(null),
      clipToolbarRef: shallowRef(null),
      clipToolbarHeight: shallowRef(0),
      active: shallowRef(null),
      keyboard: shallowRef(false),
      disabledHideOnMouseLeave: shallowRef(false),
      lastBottomControlOffsets: shallowRef({ transport: 92, full: 120 }),
      setLayerVisible: vi.fn(),
      setHovering: vi.fn(),
      setHasOpenPopup: vi.fn(),
      setDisabledHideOnMouseLeave: vi.fn(),
      startAutoHideTimer: vi.fn(),
      stopAutoHideTimer: vi.fn(),
      wake: vi.fn(),
    },
    subtitles: {
      current: ref({ id: 'sub-1', label: '中文字幕', format: 'srt', srclang: 'zh', kind: 'subtitles' }),
      pending: shallowRef(null),
      delay: ref(0),
      hasSubtitles: computed(() => true),
      toggleEnabled: vi.fn(),
    },
    fullscreen: {
      isFullscreen: shallowRef(false),
      toggleFullscreen: vi.fn(),
    },
    pictureInPicture: {
      isPip: shallowRef(false),
      canToggle: computed(() => true),
      toggle: vi.fn(),
    },
    shortcuts: {
      getShortcutsTip: (action: string) => ({
        captureScreenshot: '⇧ + C',
        captureQuickGif: 'G',
        toggleClipMode: 'X',
        clipToggleLoop: 'L',
      }[action] ?? ''),
    },
    contextMenu: { openSettings: vi.fn() },
    popupActive: ref(false),
    modal: { active: ref(false), element: shallowRef(null) },
    transform: { rotate: shallowRef(0), flipX: shallowRef(false), flipY: shallowRef(false), geometry: shallowRef(null) },
    zoom: { view: shallowRef({ scale: 1, x: 0, y: 0 }), isZoomed: computed(() => false) },
    videoColor: { panelOpen: ref(false), isModified: computed(() => false), preview: { revision: shallowRef(0), renderSource: (x: unknown) => x } },
    eventMitt: { emit: vi.fn() },
    logger: { warn: vi.fn(), error: vi.fn() },
    capture,
  } as unknown as PlayerContext

  return { ctx, capture, clipModeActive, clipRange, clipFormat, task, resultCard }
}

function mountWithContext(ctx: PlayerContext, render: () => ReturnType<typeof h>) {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    setup() {
      provide(PlayerSymbol, ctx)
      return () => h(PopupHost, null, { default: render })
    },
  })
  app.mount(host)
  apps.push(app)
  return host
}

afterEach(() => {
  unmountAll()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('player capture UI', () => {
  it('exposes a single capture submenu entry in MoreButton and never adds an external capture button in ControlBar', async () => {
    const { ctx } = createMockContext()
    const host = mountWithContext(ctx, () => h(ControlBar))
    await nextTick()

    /** 控制栏外部不应出现独立的「截取」按钮。 */
    const externalButtons = [...host.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))
    expect(externalButtons).not.toContain('截取')
    expect(externalButtons).toContain('更多')

    /** 点击「更多」展开一级菜单：仅保留一行「截取」多层子菜单入口，不平铺展开子动作。 */
    host.querySelector<HTMLButtonElement>('button[aria-label="更多"]')!.click()
    await nextTick()

    const captureEntry = document.querySelector<HTMLButtonElement>('[data-app-player-setting="capture"]')
    expect(captureEntry?.textContent).toContain('截取')
    expect(document.querySelector('[data-app-player-capture="screenshot"]')).toBeNull()

    /** 进入「截取」二级菜单后应清晰看到三项截取入口、快捷键与含字幕开关。 */
    captureEntry!.click()
    await nextTick()

    const screenshotBtn = document.querySelector<HTMLButtonElement>('[data-app-player-capture="screenshot"]')
    const gifBtn = document.querySelector<HTMLButtonElement>('[data-app-player-capture="gif"]')
    const clipBtn = document.querySelector<HTMLButtonElement>('[data-app-player-capture="clip"]')
    expect(screenshotBtn?.textContent).toContain('截取当前画面')
    expect(screenshotBtn?.textContent).toContain('⇧ + C')
    expect(gifBtn?.textContent).toContain('快速录制 GIF')
    expect(gifBtn?.textContent).toContain('G')
    expect(clipBtn?.textContent).toContain('截取 A-B 片段')
    expect(clipBtn?.textContent).toContain('X')
    expect(document.querySelector('[aria-label="截图包含字幕"]')).not.toBeNull()

    /** 返回一级菜单时应回到主列表。 */
    document.querySelector<HTMLButtonElement>('button[aria-label="返回"]')!.click()
    await nextTick()
    expect(document.querySelector('[data-app-player-setting="capture"]')).not.toBeNull()
  })

  it('shows active capture status on MoreButton root entry and dynamic labels/CORS hint inside capture submenu', async () => {
    const { ctx, task, clipModeActive } = createMockContext({
      isCorsRestricted: computed(() => true),
    })
    task.value = {
      kind: 'recording-gif',
      startedAt: 0,
      startMediaTime: 10,
      elapsedMs: 3200,
      maxDurationMs: 10_000,
      frameCount: 30,
      preset: 'standard',
    }
    clipModeActive.value = true

    const host = mountWithContext(ctx, () => h(MoreButton))
    host.querySelector<HTMLButtonElement>('button[aria-label="更多"]')!.click()
    await nextTick()

    const captureEntry = document.querySelector<HTMLButtonElement>('[data-app-player-setting="capture"]')!
    expect(captureEntry.textContent).toContain('录制中')

    task.value = { kind: 'idle' }
    await nextTick()
    expect(captureEntry.textContent).toContain('选区中')

    task.value = {
      kind: 'recording-gif',
      startedAt: 0,
      startMediaTime: 10,
      elapsedMs: 3200,
      maxDurationMs: 10_000,
      frameCount: 30,
      preset: 'standard',
    }
    await nextTick()

    captureEntry.click()
    await nextTick()

    expect(document.querySelector('[data-app-player-capture="gif"]')?.textContent).toContain('停止录制 GIF')
    expect(document.querySelector('[data-app-player-capture="clip"]')?.textContent).toContain('退出片段截取')
    expect(document.querySelector('[data-app-player-capture-cors]')?.textContent).toContain('跨域限制')
  })

  it('supports A-B toolbar nudge, GIF > 15s validation disable, and keyboard handle adjustment', async () => {
    const { ctx, capture, clipRange, clipFormat } = createMockContext()
    clipRange.value = { start: 10, end: 30 }

    const host = mountWithContext(ctx, () => h('div', [h(CaptureClipToolbar), h(CaptureRangeBar)]))
    await nextTick()

    expect(host.querySelector('[data-app-capture-duration]')?.textContent).toContain('20.0s')

    // 切到 GIF 模式时 > 15s 应提示警告并禁用主按钮。
    clipFormat.value = 'gif'
    await nextTick()
    expect(host.querySelector('[data-app-capture-validation]')?.textContent).toContain('GIF 最长支持 15 秒')
    expect(host.querySelector<HTMLButtonElement>('[data-app-capture-export]')?.disabled).toBe(true)

    // 缩短至 10s 后恢复可导出。
    clipRange.value = { start: 10, end: 20 }
    await nextTick()
    expect(host.querySelector<HTMLButtonElement>('[data-app-capture-export]')?.disabled).toBe(false)

    /** 键盘微调 A 手柄（ArrowRight +0.5s, Shift+ArrowRight +5s）。 */
    const startHandle = host.querySelector<HTMLElement>('[data-app-capture-handle="start"]')!
    startHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(capture.nudgeClipStart).toHaveBeenCalledWith(0.5)
    startHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))
    expect(capture.nudgeClipStart).toHaveBeenCalledWith(5)
  })

  it('renders CaptureResultCard with clipboard fallback and hover-paused 4s auto-dismiss', async () => {
    vi.useFakeTimers()
    const copyResultScreenshot = vi.fn(async () => false)
    const { ctx, capture, resultCard } = createMockContext({ copyResultScreenshot })
    resultCard.value = {
      kind: 'screenshot',
      id: 1,
      blob: new Blob([new Uint8Array(10)], { type: 'image/png' }),
      blobUrl: 'blob:demo-png',
      filename: '星际轨道_00-01-14.png',
      width: 1920,
      height: 1080,
      mediaTime: 74,
      autoSaved: false,
    }

    const host = mountWithContext(ctx, () => h(CaptureResultCard))
    await nextTick()

    const card = host.querySelector<HTMLElement>('[data-app-capture-result-card="screenshot"]')!
    expect(card).not.toBeNull()
    expect(card.textContent).toContain('1920×1080')
    expect(card.textContent).toContain('星际轨道_00-01-14.png')

    // 悬停暂停 4s 自动消失。
    card.dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(capture.dismissResultCard).not.toHaveBeenCalled()

    /** 剪贴板失败温柔降级提示。 */
    const copyBtn = [...card.querySelectorAll('button')].find(btn => btn.textContent?.includes('复制'))!
    copyBtn.click()
    await nextTick()
    await Promise.resolve()
    await nextTick()
    expect(card.querySelector('[data-app-capture-note]')?.textContent).toBe('复制受限，请直接保存')

    // 移出后 1.5s 自动关闭。
    card.dispatchEvent(new MouseEvent('mouseleave'))
    await vi.advanceTimersByTimeAsync(1600)
    expect(capture.dismissResultCard).toHaveBeenCalledOnce()
  })

  it('renders top CaptureStatusDock across recording, encoding, exporting, and done states', async () => {
    const { ctx, task } = createMockContext()
    const host = mountWithContext(ctx, () => h(CaptureStatusDock))

    task.value = {
      kind: 'recording-gif',
      startedAt: 0,
      startMediaTime: 5,
      elapsedMs: 4200,
      maxDurationMs: 10_000,
      frameCount: 50,
      preset: 'standard',
    }
    await nextTick()
    expect(host.querySelector('[data-app-capture-dock="recording-gif"]')?.textContent).toContain('4.2s / 10s')

    task.value = {
      kind: 'encoding-gif',
      progress: 68,
      origin: 'quick',
      stage: 'encoding',
      message: '正在生成 GIF · 68%',
    }
    await nextTick()
    expect(host.querySelector('[data-app-capture-dock="encoding-gif"]')?.textContent).toContain('正在生成 GIF · 68%')

    task.value = {
      kind: 'clip-done',
      filename: 'demo_00-00-01-00-00-05.mp4',
      duration: 4.0,
      sizeBytes: 2 * 1024 * 1024,
      blobUrl: 'blob:clip-done',
    }
    await nextTick()
    expect(host.querySelector('[data-app-capture-dock="clip-done"]')?.textContent).toContain('再次下载')
  })

  it('hides validation pill while options/nudge popovers are open and isolates only arrow keys inside SegmentedControl', async () => {
    const { ctx, clipRange, clipFormat } = createMockContext()
    clipRange.value = { start: 10, end: 30 }
    clipFormat.value = 'gif'

    const host = mountWithContext(ctx, () => h(CaptureClipToolbar))
    await nextTick()

    expect(host.querySelector('[data-app-capture-validation]')).not.toBeNull()

    host.querySelector<HTMLButtonElement>('[data-app-capture-options]')!.click()
    await nextTick()
    expect(host.querySelector('[data-app-capture-validation]')).toBeNull()

    host.querySelector<HTMLButtonElement>('[data-app-capture-options]')!.click()
    await nextTick()
    expect(host.querySelector('[data-app-capture-validation]')).not.toBeNull()

    host.querySelector<HTMLButtonElement>('[data-app-capture-point="start"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-app-capture-validation]')).toBeNull()

    host.querySelector<HTMLButtonElement>('[data-app-capture-point="start"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-app-capture-validation]')).not.toBeNull()

    const bubbled: string[] = []
    const onHostKeydown = (event: KeyboardEvent) => bubbled.push(event.key)
    host.addEventListener('keydown', onHostKeydown)

    const radio = host.querySelector<HTMLInputElement>('input[type="radio"]')!
    radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    radio.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    radio.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }))
    host.removeEventListener('keydown', onHostKeydown)

    expect(bubbled).toEqual([' ', 'Escape', 'x'])
  })

  it('applies compact handle-badge bottomClearance in clip mode without inflating by top toolbar height and resets on exit', async () => {
    const { ctx, clipModeActive } = createMockContext()
    const toolbarHeight = ctx.controls.clipToolbarHeight as unknown as ReturnType<typeof shallowRef<number>>
    clipModeActive.value = true
    toolbarHeight.value = 128

    const host = mountWithContext(ctx, () => h(ProgressBar))
    await nextTick()

    const previewWrapper = host.querySelector<HTMLElement>('[data-app-player-thumbnail]')!.parentElement!
    expect(previewWrapper.style.transform).toContain('calc(-100% - 12px)')

    clipModeActive.value = false
    await nextTick()
    expect(previewWrapper.style.transform).toContain('calc(-100% - 0px)')
  })

  it('renders a flat video quality list matching GIF presets and auto-closes options popup on selection', async () => {
    const mp4Option = {
      kind: 'mp4-range' as const,
      source: { name: 'Ultra', url: '/ultra.mp4', type: 'auto' as const, extension: 'mp4', quality: 2160, displayQuality: 'Ultra' },
      label: 'MP4 无损快切 · Ultra',
      detail: '按关键帧对齐直切原画 MP4，无需重编码',
      fallbackFromOriginal: false as const,
    }
    const hlsOption = {
      kind: 'hls' as const,
      source: { name: '1080P', url: '/1080.m3u8', type: 'hls' as const, extension: 'm3u8', quality: 1080, displayQuality: '1080P' },
      label: 'HLS 无损快切 · 1080P',
      detail: '按关键帧对齐秒级封装为标准 MP4',
      fallbackFromOriginal: false,
    }
    const { ctx, capture, clipFormat } = createMockContext({
      videoClipCapabilities: computed(() => ({
        active: hlsOption,
        options: [mp4Option, hlsOption],
      })),
    })

    const host = mountWithContext(ctx, () => h(CaptureClipToolbar))
    await nextTick()

    const optionsBtn = host.querySelector<HTMLButtonElement>('[data-app-capture-options]')!
    optionsBtn.click()
    await nextTick()

    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="截取参数与来源"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).not.toContain('切换导出片源')
    expect(dialog.textContent).not.toContain('按关键帧对齐秒级封装为标准 MP4')

    const videoRadios = [...dialog.querySelectorAll<HTMLButtonElement>('button[role="radio"]')]
    expect(videoRadios.map(el => el.textContent?.trim())).toEqual(['MP4 无损快切Ultra', 'HLS 无损快切1080P'])
    expect(videoRadios[1]!.getAttribute('aria-checked')).toBe('true')

    videoRadios[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await nextTick()
    expect(capture.selectClipSource).toHaveBeenCalledWith('/ultra.mp4')
    expect(optionsBtn.getAttribute('aria-expanded')).toBe('false')

    clipFormat.value = 'gif'
    await nextTick()
    optionsBtn.click()
    await nextTick()

    const gifDialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="截取参数与来源"]')!
    const clearBtn = [...gifDialog.querySelectorAll<HTMLButtonElement>('button[role="radio"]')]
      .find(btn => btn.textContent?.includes('清晰'))!
    clearBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await nextTick()

    expect(capture.gifPreset.value).toBe('clear')
    expect(optionsBtn.getAttribute('aria-expanded')).toBe('false')
  })

  it('clamps CaptureRangeBar handles inside track bounds at 0% and 100% and uses semantic muted text on result card', async () => {
    const { ctx, clipRange, resultCard } = createMockContext()
    clipRange.value = { start: 0, end: 100 }
    resultCard.value = {
      id: 1,
      kind: 'screenshot',
      blob: new Blob(['x'], { type: 'image/png' }),
      blobUrl: 'blob:test',
      filename: 'demo.png',
      width: 1920,
      height: 1080,
      mediaTime: 12,
      autoSaved: false,
      note: '已保存',
    }
    const host = mountWithContext(ctx, () => h('div', [h(CaptureRangeBar), h(CaptureResultCard)]))
    await nextTick()

    const startHandle = host.querySelector<HTMLElement>('[data-app-capture-handle="start"]')!
    const endHandle = host.querySelector<HTMLElement>('[data-app-capture-handle="end"]')!
    expect(startHandle.style.getPropertyValue('--capture-handle-pos')).toBe('0%')
    expect(endHandle.style.getPropertyValue('--capture-handle-pos')).toBe('100%')
    expect(startHandle.className).toContain('left-[clamp(9px,var(--capture-handle-pos),calc(100%-9px))]')
    expect(endHandle.className).toContain('left-[clamp(9px,var(--capture-handle-pos),calc(100%-9px))]')
    expect(startHandle.className).toContain('before:-left-[3px]')
    expect(endHandle.className).toContain('before:-right-[3px]')

    const filename = host.querySelector<HTMLElement>('[data-app-capture-filename]')!
    const note = host.querySelector<HTMLElement>('[data-app-capture-note]')!
    expect(filename.className).toContain('ui-text-muted')
    expect(note.className).toContain('ui-text-muted')
  })

  it('positions CaptureClipToolbar at the top safe area with downward popups and validation below the capsule', async () => {
    const { ctx, clipRange, clipFormat } = createMockContext()
    clipRange.value = { start: 10, end: 30 }
    clipFormat.value = 'gif'

    const host = mountWithContext(ctx, () => h(CaptureClipToolbar))
    await nextTick()

    const toolbar = host.querySelector<HTMLElement>('[data-app-capture-clip-toolbar]')!
    expect(toolbar.className).toContain('top-4')
    expect(toolbar.style.transform).toContain('--x-player-safe-area-top')
    expect(ctx.controls.clipToolbarRef.value).toBe(toolbar)

    const capsule = toolbar.querySelector<HTMLElement>('[data-app-capture-toolbar-capsule]')!
    const validation = toolbar.querySelector<HTMLElement>('[data-app-capture-validation]')!
    expect(capsule.compareDocumentPosition(validation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    host.querySelector<HTMLButtonElement>('[data-app-capture-options]')!.click()
    await nextTick()
    const optionsPopup = document.querySelector<HTMLElement>('[data-ui-popup][aria-label="截取参数与来源"]')!
    expect(optionsPopup.getAttribute('data-ui-popup-placement')).toBe('bottom-end')

    host.querySelector<HTMLButtonElement>('[data-app-capture-point="start"]')!.click()
    await nextTick()
    const nudgePopup = document.querySelector<HTMLElement>('[data-ui-popup][aria-label="微调 A 点时间"]')!
    expect(nudgePopup.getAttribute('data-ui-popup-placement')).toBe('bottom')
  })

  it('positions CaptureResultCard at top-right below header safe area and yields to top clip toolbar or status dock', async () => {
    const { ctx, clipModeActive, task, resultCard } = createMockContext()
    const toolbarHeight = ctx.controls.clipToolbarHeight as unknown as ReturnType<typeof shallowRef<number>>
    toolbarHeight.value = 44
    resultCard.value = {
      id: 1,
      kind: 'screenshot',
      blob: new Blob(['x'], { type: 'image/png' }),
      blobUrl: 'blob:top-right',
      filename: 'demo.png',
      width: 1920,
      height: 1080,
      mediaTime: 12,
      autoSaved: false,
    }

    const host = mountWithContext(ctx, () => h('div', [
      h(ControlBar, null, { actions: () => h('button', { type: 'button' }, '离线任务') }),
      h(CaptureResultCard),
    ]))
    await nextTick()

    const card = host.querySelector<HTMLElement>('[data-app-capture-result-card="screenshot"]')!
    expect(card.style.top).toContain('--x-player-safe-area-top')
    expect(card.style.bottom).toBe('')

    /** 结果卡在右上角时，底栏右侧任务操作不被误隐藏且底栏不再挂载 A-B 工具栏。 */
    const actions = host.querySelector<HTMLElement>('[role="group"][aria-label="文件任务操作"]')!
    expect(actions.closest('.invisible')).toBeNull()

    clipModeActive.value = true
    await nextTick()
    expect(host.querySelector('[data-app-capture-clip-toolbar]')).toBeNull()
    expect(card.style.top).toContain('+ 52px')

    task.value = {
      kind: 'recording-gif',
      startedAt: 0,
      startMediaTime: 5,
      elapsedMs: 1000,
      maxDurationMs: 10_000,
      frameCount: 10,
      preset: 'standard',
    }
    await nextTick()
    expect(card.style.top).toContain('+ 100px')
  })
})
