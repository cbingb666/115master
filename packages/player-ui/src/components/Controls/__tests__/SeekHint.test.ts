// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_ACTION_KEY_BINDINGS, DEFAULT_SHORTCUT_HANDLERS, useRecordState } from '@115master/player-features'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, provide, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { useHud } from '../../../hooks/useHud'
import { usePlaybackRate } from '../../../hooks/usePlaybackRate'
import { usePlayerAudio } from '../../../hooks/usePlayerAudio'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { RATE_FEEDBACK_EXIT_MS, SEEK_FEEDBACK_EXIT_MS, SEEK_FEEDBACK_HOLD_MS, useSeekFeedback } from '../../../hooks/useSeekFeedback'
import { useShortcutsActionListener } from '../../Shortcuts/shortcuts.hooks'
import ControlBar from '../ControlBar'
import ResumePlayback from '../ResumePlayback'
import SeekHint, { computeSeekHintLeft, SEEK_HINT_EDGE_GAP } from '../SeekHint'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mount(options?: { controlsVisible?: boolean, withControlBar?: boolean }) {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const rate = ref(1.5)
  const effectiveRate = ref(rate.value)
  const mediaId = ref('episode-1')
  const controlsDisabled = ref(false)
  const controlsVisible = shallowRef(options?.controlsVisible ?? false)
  const clipModeActive = shallowRef(false)
  const clipDraggingHandle = shallowRef<'start' | 'end' | null>(null)
  const clipDragTime = shallowRef<number | null>(null)
  const clipToolbarRef = shallowRef<HTMLDivElement | null>(null)
  const resultCard = shallowRef<unknown>(null)
  const isPip = shallowRef(false)
  const isDragging = shallowRef(false)
  const isPreviewVisible = shallowRef(false)
  const progressBarWrapperRef = shallowRef<HTMLElement | null>(null)
  const core = reactive({
    duration: 2530,
    currentTime: 1200,
    canplay: true,
    manualStart: 'none' as const,
    paused: false,
    volume: 50,
    muted: false,
    isSuspended: false,
    skip: vi.fn((value: number, isPercent = false) => {
      const target = isPercent ? value * core.duration : core.currentTime + value
      core.currentTime = Math.min(core.duration, Math.max(0, target))
    }),
    seek: vi.fn().mockResolvedValue('completed'),
    pause: vi.fn().mockResolvedValue(undefined),
    play: vi.fn().mockResolvedValue(undefined),
    togglePlay: vi.fn().mockResolvedValue(undefined),
    setPlaybackRate: (value: number) => { rate.value = value },
    adjustVolume: vi.fn(),
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    resumeSuspended: vi.fn().mockResolvedValue(undefined),
    getRenderElement: () => null,
  })
  const displayedProgress = computed(() => (core.currentTime / core.duration) * 100)
  const rootRef = shallowRef<HTMLElement | null>(host)
  const sources = shallowRef([])

  let ctx!: PlayerContext
  app = createApp({
    setup() {
      ctx = {
        refs: { rootRef },
        logger: { error: vi.fn(), warn: vi.fn() },
        rootProps: shallowReactive({
          get mediaId() { return mediaId.value },
          get controlsDisabled() { return controlsDisabled.value },
          sources,
          hasPrevious: false,
          hasNext: false,
          seekSeconds: 5,
          progressBarLayout: 'separate',
        }),
        rootPropsVm: { seekSeconds: ref(5), highSpeedSeekSeconds: ref(30), percentageSeek: ref(10), playbackRate: rate, longPressPlaybackRate: ref(3) },
        rootEmit: vi.fn(),
        source: {
          current: ref(null),
          list: sources,
          isSwitching: ref(false),
          recovery: ref(undefined),
          isInterrupt: ref(false),
          fatalError: ref(undefined),
          setTemporaryPlaybackRate: (value?: number) => { effectiveRate.value = value ?? rate.value },
        },
        playerCore: shallowRef(core),
        controls: {
          visible: controlsVisible,
          mainRef: shallowRef(null),
          transportRef: shallowRef(null),
          headerRef: shallowRef(null),
          clipToolbarRef,
          clipToolbarHeight: shallowRef(0),
          lastBottomControlOffsets: shallowRef({ transport: 48, full: 96 }),
          active: shallowRef(null),
          keyboard: ref(false),
          setDragging: vi.fn(),
          setDisabledHideOnMouseLeave: vi.fn(),
          setHovering: vi.fn(),
          setLayerVisible: vi.fn(),
        },
        pictureInPicture: { isPip, canToggle: ref(true), unavailableReason: ref(''), toggle: vi.fn() },
        progressBar: {
          displayedProgress,
          isDragging,
          isSeeking: shallowRef(false),
          isPositionPending: shallowRef(false),
          isPreviewVisible,
          isHovering: shallowRef(false),
          dragProgress: shallowRef(0),
          previewProgress: shallowRef(0),
          previewTime: shallowRef(0),
          progressBarWidth: shallowRef(900),
          duration: computed(() => core.duration),
          progressBarWrapperRef,
          setThumbnailRef: vi.fn(),
          handleBarWrapperPointerDown: vi.fn(),
          handleBarWrapperPointerEnter: vi.fn(),
          handleBarWrapperPointerMove: vi.fn(),
          handleBarWrapperPointerLeave: vi.fn(),
          cancelDrag: vi.fn(),
        },
        subtitles: { current: shallowRef(null), delay: shallowRef(0) },
        capture: {
          canCapture: computed(() => true),
          isBusy: computed(() => false),
          isRecordingGif: computed(() => false),
          clipModeActive,
          clipDraggingHandle,
          clipDragTime,
          resultCard,
        },
        fullscreen: { isFullscreen: ref(false), toggleFullscreen: vi.fn() },
        popupActive: ref(false),
        modal: { active: ref(false), element: ref(null) },
        shortcuts: {
          getShortcutsTip: () => '',
          mergedActionKeyBindings: ref(DEFAULT_ACTION_KEY_BINDINGS),
        },
      } as unknown as PlayerContext

      ctx.audio = usePlayerAudio(ctx)
      ctx.hud = useHud(ctx)
      ctx.playbackRate = usePlaybackRate(ctx)
      ctx.seekFeedback = useSeekFeedback(() => mediaId.value)
      useShortcutsActionListener(ctx, useRecordState(), computed(() => DEFAULT_SHORTCUT_HANDLERS), computed(() => ({
        ...DEFAULT_ACTION_KEY_BINDINGS,
        percentageFastForward: ['e'],
        percentageFastBackward: ['q'],
      })))
      provide(PlayerSymbol, ctx)

      return () => h(PopupHost, () => [
        h(SeekHint),
        ...(options?.withControlBar
          ? [
              h(ControlBar, null, { actions: () => h('button', { type: 'button' }, '离线任务') }),
              h(ResumePlayback, { seconds: 120 }),
            ]
          : []),
        ...ctx.hud.messages.value.map(message => h('output', String(message.title))),
      ])
    },
  })
  app.mount(host)

  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 562))

  return {
    host,
    core,
    rate,
    effectiveRate,
    mediaId,
    controlsDisabled,
    controlsVisible,
    clipModeActive,
    clipDraggingHandle,
    clipDragTime,
    clipToolbarRef,
    resultCard,
    isPip,
    isDragging,
    isPreviewVisible,
    progressBarWrapperRef,
    ctx,
  }
}

async function press(key: string, repeat = false) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat }))
  await nextTick()
}

it('按 12px 视口安全边距夹紧跟随播放头的水平坐标（含开头、中段、末尾及紧凑布局）', () => {
  const pillWidth = 140
  // 开头 0% / 2% -> 紧贴左侧 12px
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 0, trackWidth: 960, fraction: 0, pillWidth })).toBe(SEEK_HINT_EDGE_GAP)
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 0, trackWidth: 960, fraction: 0.02, pillWidth })).toBe(SEEK_HINT_EDGE_GAP)
  // 中段 50% -> 居中于 480 - 70 = 410
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 0, trackWidth: 960, fraction: 0.5, pillWidth })).toBe(410)
  // 末尾 97% / 100% -> 紧贴右侧 960 - 12 - 140 = 808
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 0, trackWidth: 960, fraction: 0.97, pillWidth })).toBe(808)
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 0, trackWidth: 960, fraction: 1, pillWidth })).toBe(808)
  // compact 布局（进度条左起 240px、宽 460px）
  expect(computeSeekHintLeft({ viewportWidth: 960, trackLeft: 240, trackWidth: 460, fraction: 0.5, pillWidth })).toBe(400)
  // 极窄视口不出现负值
  expect(computeSeekHintLeft({ viewportWidth: 120, trackLeft: 0, trackWidth: 120, fraction: 0.5, pillWidth })).toBe(SEEK_HINT_EDGE_GAP)
})

it('挂载与退场无警告，进度条上方提示展示中文步进秒数与目标时间且不触发顶部 HUD', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { host, core } = mount()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  await press('ArrowRight')
  expect(core.skip).toHaveBeenLastCalledWith(5)
  const pill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  expect(pill).not.toBeNull()
  expect(pill?.parentElement?.getAttribute('data-snap')).toBe('true')
  expect(pill?.dataset.direction).toBe('forward')
  expect(pill?.dataset.kind).toBe('seek')
  expect(pill?.textContent).toContain('快进 5 秒')
  expect(pill?.textContent).toContain('20:05')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('快进 5 秒，当前 20:05')
  expect(host.querySelector('output')).toBeNull()

  await vi.advanceTimersByTimeAsync(40)
  await nextTick()
  expect(pill?.parentElement?.getAttribute('data-snap')).toBe('false')

  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_HOLD_MS - 40)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')?.getAttribute('data-fading')).toBe('true')

  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
  expect(warn).not.toHaveBeenCalled()
})

it('连按同方向原地累加不重挂载胶囊与文字，改为触发双箭头接力扫光，反向与超时后重置', async () => {
  const { host } = mount()
  await press('ArrowRight')
  const firstPill = host.querySelector('[data-app-player-seek-hint]')
  const firstLabel = host.querySelector('[data-app-player-seek-hint-label]')
  const firstSvg = firstPill?.querySelector('svg')
  expect(firstSvg?.getAttribute('data-wave')).toBe('false')

  await vi.advanceTimersByTimeAsync(500)
  await press('ArrowRight')
  const secondPill = host.querySelector('[data-app-player-seek-hint]')
  const secondLabel = host.querySelector('[data-app-player-seek-hint-label]')
  const secondSvg = secondPill?.querySelector('svg')
  expect(secondPill).toBe(firstPill)
  expect(secondLabel).toBe(firstLabel)
  expect(secondSvg).not.toBe(firstSvg)
  expect(secondSvg?.getAttribute('data-wave')).toBe('true')
  expect(secondSvg?.querySelectorAll('path')).toHaveLength(2)
  expect(secondPill?.textContent).toContain('快进 10 秒')
  expect(secondPill?.textContent).toContain('20:10')

  await press('ArrowLeft')
  const backwardPill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  const backwardSvg = backwardPill?.querySelector('svg')
  expect(backwardPill?.dataset.direction).toBe('backward')
  expect(backwardSvg?.getAttribute('data-wave')).toBe('false')
  expect(backwardSvg?.classList.contains('rotate-180')).toBe(true)
  expect(backwardPill?.textContent).toContain('快退 5 秒')

  await press('ArrowLeft')
  const secondBackwardSvg = host.querySelector('[data-app-player-seek-hint] svg')
  expect(secondBackwardSvg?.getAttribute('data-wave')).toBe('true')
  expect(secondBackwardSvg?.classList.contains('rotate-180')).toBe(true)

  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_HOLD_MS + SEEK_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  app?.unmount()
  app = undefined
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['ArrowUp', 30, 'forward', '快进 30 秒'],
  ['ArrowDown', -30, 'backward', '快退 30 秒'],
  ['e', 253, 'forward', '快进 253 秒'],
  ['q', -253, 'backward', '快退 253 秒'],
] as const)('%s 快捷键正确显示大步/百分比快进快退胶囊且不弹顶部 HUD', async (key, seconds, direction, label) => {
  const { host, core } = mount()
  await press(key)
  expect(core.skip).toHaveBeenLastCalledWith(seconds)
  const pill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  expect(pill?.dataset.direction).toBe(direction)
  expect(pill?.textContent).toContain(label)
  expect(host.querySelector('output')).toBeNull()
})

it('长按快进原地切换为 3× 倍速胶囊，松手、切集与窗口失焦时恢复原速并收起', async () => {
  const { host, rate, effectiveRate, mediaId } = mount()
  await press('ArrowRight')
  const seekPill = host.querySelector('[data-app-player-seek-hint]')

  await press('ArrowRight', true)
  expect(effectiveRate.value).toBe(3)
  expect(rate.value).toBe(1.5)
  const ratePill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  expect(ratePill).toBe(seekPill)
  expect(ratePill?.dataset.kind).toBe('rate')
  expect(ratePill?.querySelector('svg')?.getAttribute('data-wave')).toBe('false')
  expect(ratePill?.querySelector('[data-pulse]')?.getAttribute('data-pulse')).toBe('true')
  expect(ratePill?.textContent).toContain('3× 倍速')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('快速播放 3 倍')

  await vi.advanceTimersByTimeAsync(2000)
  expect(ratePill?.dataset.fading).toBe('false')

  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }))
  await nextTick()
  expect(effectiveRate.value).toBe(1.5)
  expect(host.querySelector('[data-app-player-seek-hint]')?.getAttribute('data-fading')).toBe('true')
  await vi.advanceTimersByTimeAsync(RATE_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  // 切集清理
  await press('ArrowRight', true)
  expect(host.querySelector('[data-app-player-seek-hint]')).not.toBeNull()
  mediaId.value = 'episode-2'
  await nextTick()
  expect(effectiveRate.value).toBe(1.5)
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  // 失焦清理
  await press('ArrowRight', true)
  expect(effectiveRate.value).toBe(3)
  window.dispatchEvent(new Event('blur'))
  await nextTick()
  expect(effectiveRate.value).toBe(1.5)
  await vi.advanceTimersByTimeAsync(RATE_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
})

it('控制栏展开态下与悬停预览互斥、自动避让任务与恢复按钮，画中画与禁用控制态下不显示', async () => {
  const { host, controlsVisible, isPreviewVisible, isDragging, isPip, controlsDisabled } = mount({
    controlsVisible: true,
    withControlBar: true,
  })
  const actions = host.querySelector<HTMLElement>('[role="group"][aria-label="文件任务操作"]')!
  expect(actions.closest('.invisible')).toBeNull()
  expect(host.textContent).toContain('恢复到')

  await press('ArrowRight')
  expect(host.querySelector('[data-app-player-seek-hint]')).not.toBeNull()
  // 快进胶囊可见期间，控制栏附属任务操作与恢复播放按钮自动让位
  expect(actions.closest('.invisible')).not.toBeNull()
  expect(host.textContent).not.toContain('恢复到')

  // 鼠标悬停触发 TimelinePreview 时立即互斥隐藏快进胶囊
  isPreviewVisible.value = true
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  isPreviewVisible.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).not.toBeNull()

  // 拖拽进度条时同样互斥隐藏
  isDragging.value = true
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
  isDragging.value = false
  await nextTick()

  // 画中画开启时主视口不叠放快进胶囊（Document PiP 由小窗宿主承载，原生 video PiP 静默），退出后重新落位不跨屏飞移
  isPip.value = true
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
  isPip.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')?.parentElement?.getAttribute('data-snap')).toBe('true')

  // controlsDisabled 时隐藏
  controlsDisabled.value = true
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
  controlsDisabled.value = false
  await nextTick()

  // 胶囊超时退场后，附属任务与恢复按钮自动恢复
  controlsVisible.value = true
  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_HOLD_MS + SEEK_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(actions.closest('.invisible')).toBeNull()
  expect(host.textContent).toContain('恢复到')
})

it('compact 单行布局抬升至同排按钮顶边之上避免首尾碰撞，换行或 separate 保持紧贴 8px 轨道 10px', async () => {
  const { host, ctx, controlsVisible, progressBarWrapperRef } = mount({ controlsVisible: true })
  const transport = document.createElement('div')
  const wrapper = document.createElement('div')
  const trackOuter = document.createElement('span')
  const trackValue = document.createElement('span')
  trackValue.setAttribute('data-app-player-progress-value', '')
  trackOuter.append(trackValue)
  wrapper.append(trackOuter)
  transport.append(wrapper)
  host.append(transport)

  ctx.controls.transportRef.value = transport
  progressBarWrapperRef.value = wrapper

  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 720))
  // 50px 高同排按钮顶边 646，居中 8px 轨道顶边 667
  vi.spyOn(transport, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 646, 1232, 50))
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(390, 651, 560, 40))
  vi.spyOn(trackOuter, 'getBoundingClientRect').mockReturnValue(new DOMRect(390, 667, 560, 8))

  ctx.rootProps.progressBarLayout = 'compact'
  controlsVisible.value = true
  await press('ArrowLeft')
  const compactAnchor = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')!.parentElement!
  // 720 - 646 + 10 = 84px（按钮顶边 646 上方精确留 10px，零碰撞）
  expect(compactAnchor.style.bottom).toBe('84px')

  // separate 布局（进度条满宽独立一行）保持紧贴 8px 轨道上方 10px：720 - 667 + 10 = 63px
  ctx.rootProps.progressBarLayout = 'separate'
  await nextTick()
  expect(compactAnchor.style.bottom).toBe('63px')

  // 窄视口下 compact 换行后 wrapper 满宽与 transport 同宽，同样紧贴 8px 轨道上方 10px
  ctx.rootProps.progressBarLayout = 'compact'
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 600, 1232, 40))
  vi.spyOn(trackOuter, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 616, 1232, 8))
  await press('ArrowRight')
  expect(host.querySelector<HTMLElement>('[data-app-player-seek-hint]')!.parentElement!.style.bottom).toBe('114px')
})

it('悬停预览抑制期间进入淡出态后移出鼠标，绝不首次挂载退场中幽灵胶囊', async () => {
  const { host, isPreviewVisible } = mount({ controlsVisible: true })
  isPreviewVisible.value = true
  await nextTick()

  await press('ArrowRight')
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  // 进入 800-960ms fading: true 窗口后解除悬停抑制
  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_HOLD_MS + 20)
  await nextTick()
  isPreviewVisible.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
})

it('胶囊可见期间视口大幅缩窄时立即启用 snap 瞬时重落位，零过渡裁切', async () => {
  const callbacks: Array<ResizeObserverCallback> = []
  const OriginalResizeObserver = window.ResizeObserver
  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callbacks.push(cb)
    }

    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

  try {
    const { host, core } = mount()
    let width = 1280
    let height = 720
    vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, height))

    core.currentTime = core.duration
    await press('ArrowRight')
    const pill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')!
    Object.defineProperty(pill, 'offsetWidth', { configurable: true, value: 134 })
    await press('ArrowRight')

    // 等待双帧解除初始 snap，进入平滑跟随态
    await vi.advanceTimersByTimeAsync(40)
    await nextTick()
    const anchor = pill.parentElement!
    expect(anchor.getAttribute('data-snap')).toBe('false')
    expect(anchor.style.transform).toBe('translate3d(1134px, 0, 0)')

    // 实时缩窄视口至 390×240 并触发 ResizeObserver
    width = 390
    height = 240
    for (const cb of callbacks)
      cb([], {} as ResizeObserver)
    await nextTick()

    expect(anchor.getAttribute('data-snap')).toBe('true')
    // 390 - 12 - 134 = 244px
    expect(anchor.style.transform).toBe('translate3d(244px, 0, 0)')

    await vi.advanceTimersByTimeAsync(40)
    await nextTick()
    expect(anchor.getAttribute('data-snap')).toBe('false')
  }
  finally {
    window.ResizeObserver = OriginalResizeObserver
  }
})

it('seekHint 与 Loading 样式均将 @variant motion-reduce 嵌套在选择器内以支持局部子树降动效', () => {
  const seekHintCss = readFileSync(resolve(import.meta.dirname, '../SeekHint.module.css'), 'utf8')
  const loadingCss = readFileSync(resolve(import.meta.dirname, '../../Loading/style.module.css'), 'utf8')
  expect(seekHintCss).not.toMatch(/^@variant motion-reduce/m)
  expect(loadingCss).not.toMatch(/^@variant motion-reduce/m)
  expect(seekHintCss).toMatch(/\.seek-hint-pill\[data-fading='true'\][\s\S]*animation:\s*none/)
})

it('a-B 片段截取模式下快进胶囊抬升至工具栏上方，拖拽选区手柄时自动隐藏避免与缩略图重叠', async () => {
  const { host, controlsVisible, progressBarWrapperRef, clipModeActive, clipDraggingHandle, clipDragTime, clipToolbarRef } = mount({ controlsVisible: true })
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 720))

  const wrapper = document.createElement('div')
  const track = document.createElement('div')
  const value = document.createElement('div')
  value.setAttribute('data-app-player-progress-value', '')
  track.appendChild(value)
  wrapper.appendChild(track)
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 628, 1232, 40))
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 644, 1232, 8))
  progressBarWrapperRef.value = wrapper

  const toolbar = document.createElement('div')
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(new DOMRect(360, 580, 560, 44))
  clipToolbarRef.value = toolbar
  clipModeActive.value = true
  controlsVisible.value = true
  await nextTick()

  await press('ArrowRight')
  const pill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  expect(pill).not.toBeNull()
  // 工具栏顶边 580，底边 720 -> 720 - 580 + 10 = 150px，确保位于 A-B 工具栏上方且留 10px 间距
  expect(pill?.parentElement?.style.bottom).toBe('150px')

  // 拖拽 A-B 选区手柄时隐藏快进胶囊，避免与进度条缩略图预览重叠
  clipDraggingHandle.value = 'start'
  clipDragTime.value = 100
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
})

it('截图结果卡可见时快进胶囊水平避让至结果卡左侧，超窄视口则抬升至结果卡上方', async () => {
  expect(computeSeekHintLeft({
    viewportWidth: 1280,
    trackLeft: 24,
    trackWidth: 1232,
    fraction: 0.95,
    pillWidth: 134,
    maxRight: 980,
  })).toBe(846)

  const { host, core, controlsVisible, progressBarWrapperRef, resultCard } = mount({ controlsVisible: true })
  let viewportWidth = 1280
  vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, viewportWidth, 720))

  const wrapper = document.createElement('div')
  const track = document.createElement('div')
  const value = document.createElement('div')
  value.setAttribute('data-app-player-progress-value', '')
  track.appendChild(value)
  wrapper.appendChild(track)
  vi.spyOn(wrapper, 'getBoundingClientRect').mockImplementation(() => new DOMRect(24, 628, viewportWidth - 48, 40))
  vi.spyOn(track, 'getBoundingClientRect').mockImplementation(() => new DOMRect(24, 644, viewportWidth - 48, 8))
  progressBarWrapperRef.value = wrapper

  const card = document.createElement('aside')
  card.setAttribute('data-app-capture-result-card', 'screenshot')
  host.appendChild(card)
  vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => new DOMRect(viewportWidth - 292, 420, 268, 224))
  resultCard.value = { id: 1, kind: 'screenshot' }
  core.currentTime = 2480
  controlsVisible.value = true
  await nextTick()

  await press('ArrowRight')
  const pill = host.querySelector<HTMLElement>('[data-app-player-seek-hint]')!
  expect(pill).not.toBeNull()
  vi.spyOn(pill, 'offsetWidth', 'get').mockReturnValue(134)
  vi.spyOn(pill, 'offsetHeight', 'get').mockReturnValue(28)
  resultCard.value = { id: 2, kind: 'screenshot' }
  await nextTick()

  // 1280 - 292 - 8 - 134 = 846px，完全位于结果卡左侧（988px）之外
  expect(pill.parentElement?.style.transform).toBe('translate3d(846px, 0, 0)')

  // 超窄视口 360px：结果卡左侧空间不足 134px，自动抬升至结果卡顶边之上 (720 - 420 + 10 = 310px)
  viewportWidth = 360
  resultCard.value = { id: 3, kind: 'screenshot' }
  await nextTick()
  expect(pill.parentElement?.style.bottom).toBe('310px')
})
