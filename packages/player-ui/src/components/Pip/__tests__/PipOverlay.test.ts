// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { useProgressBar } from '@115master/player-features'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, ref, shallowReactive, shallowRef, Teleport } from 'vue'
import { EventMitt, EVENTS } from '../../../events'
import { useDelayedLoading } from '../../../hooks/useDelayedLoading'
import { usePlaybackRate } from '../../../hooks/usePlaybackRate'
import { usePlayerAudio } from '../../../hooks/usePlayerAudio'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { RATE_FEEDBACK_EXIT_MS, SEEK_FEEDBACK_EXIT_MS, SEEK_FEEDBACK_HOLD_MS, useSeekFeedback } from '../../../hooks/useSeekFeedback'
import ControlBar from '../../Controls/ControlBar'
import SeekHint from '../../Controls/SeekHint'
import Loading from '../../Loading'
import PipOverlay from '../PipOverlay'

const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse())
    dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function mount(options: boolean | { withMain?: boolean, withFeedback?: boolean, withLoading?: boolean } = false) {
  const { withMain = false, withFeedback = false, withLoading = false } = typeof options === 'boolean'
    ? { withMain: options }
    : options
  vi.useFakeTimers()
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const target = pipWindow.document.createElement('div')
  const host = document.createElement('div')
  pipWindow.document.body.append(target)
  document.body.append(host)
  const setTimeout = vi.spyOn(pipWindow, 'setTimeout').mockImplementation((callback, delay) => window.setTimeout(callback, delay))
  const clearTimeout = vi.spyOn(pipWindow, 'clearTimeout').mockImplementation(timer => window.clearTimeout(timer))
  vi.spyOn(pipWindow, 'requestAnimationFrame').mockImplementation(cb => window.requestAnimationFrame(cb))
  vi.spyOn(pipWindow, 'cancelAnimationFrame').mockImplementation(id => window.cancelAnimationFrame(id))
  const eventMitt = new EventMitt()
  const mediaId = ref('media-1')
  const effectiveRate = ref(1)
  const core = reactive({
    paused: false,
    currentTime: 10,
    duration: 100,
    canplay: true,
    loaded: true,
    isLoading: false,
    manualStart: 'none' as 'none' | 'pending' | 'ready',
    volume: 50,
    muted: false,
    isSuspended: false,
    playbackRate: 1,
    togglePlay: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    getRenderElement: () => null,
    prepareSeek: vi.fn(() => new AbortController()),
    seek: vi.fn(async (seconds: number) => {
      if (withFeedback)
        core.currentTime = Math.max(0, Math.min(core.duration, seconds))
    }),
    adjustVolume: vi.fn(),
    setVolume: vi.fn(),
    skip: vi.fn((seconds: number) => {
      if (withFeedback)
        core.currentTime = Math.max(0, Math.min(core.duration, core.currentTime + seconds))
    }),
    toggleMute: vi.fn(),
    resumeSuspended: vi.fn(async () => {}),
  })
  const sources = ref([])
  const showPip = ref(true)
  const overlayHost = shallowRef<HTMLElement | null>(target)
  const ctx = {
    logger: { error: vi.fn() },
    eventMitt,
    playerCore: ref(core),
    refs: { rootRef: shallowRef(host) },
    rootProps: shallowReactive({ mediaId: 'media-1', hasPrevious: true, hasNext: true, sources, onThumbnailPreview: vi.fn() }),
    rootPropsVm: {
      seekSeconds: ref(5),
      highSpeedSeekSeconds: ref(30),
      playbackRate: ref(1),
      longPressPlaybackRate: ref(3),
    },
    rootEmit: vi.fn(),
    source: {
      scrubbing: ref(false),
      current: ref(null),
      list: sources,
      recovery: shallowRef(undefined),
      isSwitching: shallowRef(false),
      setTemporaryPlaybackRate: vi.fn((rate?: number) => {
        effectiveRate.value = rate ?? 1
      }),
    },
    subtitles: { current: ref(null), delay: ref(0) },
    popupActive: ref(false),
    controls: {
      mainRef: shallowRef<HTMLDivElement | null>(null),
      visible: ref(true),
      active: shallowRef(null),
      keyboard: ref(false),
      setLayerVisible: vi.fn(),
      setDragging: vi.fn(),
      setDisabledHideOnMouseLeave: vi.fn(),
      setHovering: vi.fn(),
    },
    fullscreen: { isFullscreen: ref(false), toggleFullscreen: vi.fn() },
    pictureInPicture: {
      overlayHost,
      canToggle: ref(true),
      isPip: showPip,
      toggle: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    },
    shortcuts: {
      getShortcutsTip: () => '',
      mergedActionKeyBindings: ref({
        togglePlay: ['k'],
        togglePictureInPicture: ['p'],
        toggleFullscreen: ['f'],
        volumeUp: ['ArrowUp'],
        toggleMute: ['m'],
        fastForward: ['ArrowRight'],
        fastBackward: ['ArrowLeft'],
        playNext: [']'],
      }),
    },
  }
  const context = ctx as unknown as PlayerContext
  const app = createApp({
    setup() {
      context.audio = usePlayerAudio(context)
      if (withFeedback) {
        context.seekFeedback = useSeekFeedback(() => mediaId.value)
        context.playbackRate = usePlaybackRate(context)
      }
      if (withMain || withLoading) {
        context.progressBar = useProgressBar({
          playerCore: context.playerCore,
          sources,
          getThumbnailPreview: () => ctx.rootProps.onThumbnailPreview,
          setDragging: ctx.controls.setDragging,
          setDisabledHideOnMouseLeave: ctx.controls.setDisabledHideOnMouseLeave,
        })
      }
      if (withLoading) {
        context.loading = useDelayedLoading(context)
      }
      provide(PlayerSymbol, context)
      return () => {
        const pip = showPip.value && overlayHost.value
          ? h(Teleport, { to: overlayHost.value }, [h(PipOverlay)])
          : null
        const nodes = []
        if (withMain)
          nodes.push(h(PopupHost, () => [h(ControlBar, null, { actions: () => '文件任务操作' }), withFeedback ? h(SeekHint) : null, pip]))
        else
          nodes.push(pip)
        if (withLoading)
          nodes.push(h(Loading))
        return nodes
      }
    },
  })
  app.mount(host)
  disposers.push(() => {
    app.unmount()
    host.remove()
    iframe.remove()
  })
  function button(label: string) {
    return target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  }
  return {
    core,
    ctx,
    context,
    eventMitt,
    mediaId,
    effectiveRate,
    overlayHost,
    target,
    button,
    pipWindow,
    setTimeout,
    clearTimeout,
    host,
    showPip,
    overlay: target.firstElementChild!,
    controls: target.querySelector<HTMLElement>('[data-app-player-pip-controls]')!,
    slider: target.querySelector<HTMLElement>('[role="slider"]')!,
  }
}

function key(target: EventTarget, value: string, options: KeyboardEventInit = {}) {
  return target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options }))
}

it('空白区单击切换播放，双击直接返回，播放按钮立即响应', () => {
  const { overlay, button, ctx, core } = mount()
  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  vi.advanceTimersByTime(350)
  expect(core.togglePlay).toHaveBeenCalledOnce()

  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
  overlay.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
  vi.advanceTimersByTime(350)
  expect(ctx.pictureInPicture.close).toHaveBeenCalledOnce()
  expect(core.togglePlay).toHaveBeenCalledOnce()
  button('暂停').click()
  expect(core.togglePlay).toHaveBeenCalledTimes(2)
  button('返回主窗口').click()
  expect(ctx.pictureInPicture.close).toHaveBeenCalledTimes(2)
})

it('在小窗内捕获指针，松手提交进度，取消拖动保留原进度', async () => {
  const { slider, core, controls } = mount()
  const addDocumentListener = vi.spyOn(document, 'addEventListener')
  const capture = vi.fn()
  Object.defineProperty(slider, 'setPointerCapture', { value: capture })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 200, 16))

  function pointer(type: string, clientX: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX })
    Object.defineProperty(event, 'pointerId', { value: 4 })
    slider.dispatchEvent(event)
  }

  pointer('pointerdown', 40)
  pointer('pointermove', 120)
  expect(capture).toHaveBeenCalledWith(4)
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(slider.getAttribute('aria-valuenow')).toBe('50')
  expect(controls.textContent).toContain('00:50 / 01:40')
  expect(controls.classList.contains('opacity-0')).toBe(false)
  expect(core.seek).not.toHaveBeenCalled()
  pointer('pointerup', 170)
  expect(core.seek).toHaveBeenLastCalledWith(75)

  pointer('pointerdown', 140)
  pointer('pointercancel', 160)
  pointer('pointerup', 160)
  expect(core.seek).toHaveBeenCalledOnce()
  key(slider, 'End')
  expect(core.seek).toHaveBeenLastCalledWith(100)
  expect(addDocumentListener.mock.calls.some(([name]) => name.startsWith('pointer'))).toBe(false)
})

it('切集遵守可用状态，挂起时按钮和快捷键共用一次音频恢复', async () => {
  const { button, ctx, core, pipWindow } = mount()
  button('上一集').click()
  button('下一集').click()
  expect(ctx.rootEmit).toHaveBeenNthCalledWith(1, 'playPrevious')
  expect(ctx.rootEmit).toHaveBeenNthCalledWith(2, 'playNext')
  ctx.rootProps.hasNext = false
  await nextTick()
  expect(button('下一集').disabled).toBe(true)

  button('静音').click()
  expect(core.toggleMute).toHaveBeenCalledOnce()
  core.isSuspended = true
  await nextTick()
  button('恢复音频').click()
  key(pipWindow, 'm')
  expect(core.resumeSuspended).toHaveBeenCalledOnce()
  expect(core.toggleMute).toHaveBeenCalledOnce()
  expect(button('恢复音频').ownerDocument).toBe(pipWindow.document)
  expect(button('恢复音频').title).toBe('恢复音频')
})

it('只在小窗处理配置中的安全快捷键，忽略编辑控件', () => {
  const { ctx, core, pipWindow, slider } = mount()
  key(window, 'k')
  expect(core.togglePlay).not.toHaveBeenCalled()
  expect(key(pipWindow, 'k')).toBe(false)
  expect(core.togglePlay).toHaveBeenCalledOnce()
  key(pipWindow, 'ArrowUp')
  expect(core.adjustVolume).toHaveBeenCalledWith(5)
  key(pipWindow, 'ArrowRight')
  expect(core.skip).toHaveBeenCalledWith(5)
  key(slider, 'ArrowRight')
  expect(core.seek).toHaveBeenCalledWith(15)
  expect(core.skip).toHaveBeenCalledOnce()

  expect(key(pipWindow, 'f')).toBe(true)
  expect(ctx.fullscreen.toggleFullscreen).not.toHaveBeenCalled()
  key(pipWindow, ']')
  expect(ctx.rootEmit).toHaveBeenCalledWith('playNext')
  key(pipWindow, 'p')
  expect(ctx.pictureInPicture.close).toHaveBeenCalledOnce()
  const input = pipWindow.document.createElement('input')
  pipWindow.document.body.append(input)
  expect(key(input, 'p')).toBe(true)
  expect(ctx.pictureInPicture.close).toHaveBeenCalledOnce()
})

it('小窗定时淡出，移动指针恢复，暂停时保留播控', async () => {
  const { overlay, controls, setTimeout, clearTimeout, core, pipWindow } = mount()
  expect(overlay.hasAttribute('data-theme')).toBe(false)
  expect(controls.getAttribute('data-theme')).toBe('dark')
  expect(controls.classList.contains('bg-transparent')).toBe(true)
  expect(setTimeout).toHaveBeenCalled()
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(true)
  expect(controls.classList.contains('pointer-events-none')).toBe(true)
  expect(pipWindow.document.documentElement.style.getPropertyValue('--x-player-pip-controls-offset')).toBe('0px')

  overlay.dispatchEvent(new MouseEvent('pointermove'))
  controls.dispatchEvent(new MouseEvent('pointerenter'))
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(false)
  expect(clearTimeout).toHaveBeenCalled()

  controls.dispatchEvent(new MouseEvent('pointerleave'))
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(true)

  core.paused = true
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(false)
})

it('小窗宽度变化时切换时间格式和字幕避让距离', async () => {
  const { controls, pipWindow, overlay } = mount()
  const rootStyle = pipWindow.document.documentElement.style
  let width = 480
  Object.defineProperty(pipWindow, 'innerWidth', { configurable: true, get: () => width })
  let height = 80
  Object.defineProperty(controls, 'offsetHeight', { get: () => height })
  pipWindow.dispatchEvent(new Event('resize'))
  await nextTick()
  expect(overlay.textContent).toContain('00:10 / 01:40')
  expect(rootStyle.getPropertyValue('--x-player-pip-controls-offset')).toBe('80px')

  width = 359
  height = 62
  pipWindow.dispatchEvent(new Event('resize'))
  await nextTick()
  expect(overlay.textContent).toContain('00:10')
  expect(overlay.textContent).not.toContain('01:40')
  expect(rootStyle.getPropertyValue('--x-player-pip-controls-offset')).toBe('62px')

  width = 360
  height = 80
  pipWindow.dispatchEvent(new Event('resize'))
  await nextTick()
  expect(overlay.textContent).toContain('00:10 / 01:40')
  expect(rootStyle.getPropertyValue('--x-player-pip-controls-offset')).toBe('80px')
})

it('小窗音量键通过小窗焦点展开并操作音量滑杆', async () => {
  const { button, controls, core, pipWindow } = mount()
  const volume = controls.querySelector<HTMLInputElement>('input[aria-label="音量"]')!
  expect(volume.closest('[inert]')).not.toBeNull()

  vi.advanceTimersByTime(2300)
  await nextTick()
  button('静音').focus()
  await nextTick()
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(false)
  expect(volume.closest('[inert]')).toBeNull()
  volume.focus()
  expect(pipWindow.document.activeElement).toBe(volume)
  volume.value = '35'
  volume.dispatchEvent(new Event('input', { bubbles: true }))
  expect(core.setVolume).toHaveBeenCalledWith(35)
  volume.blur()
  vi.advanceTimersByTime(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(true)
})

it('主窗口保留更多与文件操作，小窗共用播控而且主进度条仍能拖动', async () => {
  const { button, controls, core, ctx, host, showPip } = mount(true)
  await nextTick()
  const track = host.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24))
  expect(host.querySelector('button[aria-label="更多"]')).not.toBeNull()
  expect(host.querySelector('[role="group"][aria-label="文件任务操作"]')).not.toBeNull()
  expect(controls.querySelector('button[aria-haspopup], button[title="全屏"]')).toBeNull()
  expect(button('更多')).toBeNull()
  expect(button('贴合画面比例')).toBeNull()
  expect(controls.textContent).not.toContain('文件任务操作')
  expect(button('暂停').closest('.x-player-control-surface')).not.toBeNull()
  expect(ctx.controls.mainRef.value?.contains(track)).toBe(true)
  expect(ctx.controls.setLayerVisible.mock.calls).toEqual([['bar', true]])

  track.dispatchEvent(new PointerEvent('pointerenter', { clientX: 20 }))
  track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  await vi.waitFor(() => expect(core.seek).toHaveBeenCalledWith(60))
  expect(core.prepareSeek).toHaveBeenCalledWith(60, true)
  expect(ctx.rootProps.onThumbnailPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'observe', time: 20 }))

  showPip.value = false
  await nextTick()
  expect(ctx.controls.mainRef.value?.contains(track)).toBe(true)
  expect(ctx.controls.setLayerVisible.mock.calls).toEqual([['bar', true]])
})

it('画中画在手动播放就绪后支持首次播放前跳转', async () => {
  const { core, slider } = mount()
  Object.assign(core, { canplay: false, manualStart: 'ready', currentTime: 0, paused: true })
  await nextTick()
  expect(slider.getAttribute('aria-disabled')).toBe('false')
  expect(slider.tabIndex).toBe(0)
  key(slider, 'ArrowRight')
  expect(core.seek).toHaveBeenCalledWith(5)
  expect(core.play).not.toHaveBeenCalled()
})

it('画中画沉浸态按快进不唤醒整套底栏，显示底边细条与胶囊并触发双箭头接力扫光', async () => {
  const { controls, overlay, pipWindow, target } = mount({ withFeedback: true })
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270))

  // 等待小窗初始底栏淡出进入沉浸态
  await vi.advanceTimersByTimeAsync(2300)
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(true)

  key(pipWindow, 'ArrowRight')
  await nextTick()
  expect(controls.classList.contains('opacity-0')).toBe(true)
  expect(target.querySelector('[data-app-player-pip-immersive-progress]')).not.toBeNull()

  const firstPill = target.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  const firstLabel = target.querySelector('[data-app-player-seek-hint-label]')
  const firstSvg = firstPill?.querySelector('svg')
  expect(firstPill?.dataset.pip).toBe('true')
  expect(firstPill?.parentElement?.style.bottom).toBe('10px')
  expect(firstPill?.textContent).toContain('快进 5 秒')
  expect(firstSvg?.getAttribute('data-wave')).toBe('false')

  // 连按累加：文字与胶囊原地不重挂载，双箭头触发接力扫光
  await vi.advanceTimersByTimeAsync(150)
  key(pipWindow, 'ArrowRight')
  await nextTick()
  const secondPill = target.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  const secondLabel = target.querySelector('[data-app-player-seek-hint-label]')
  const secondSvg = secondPill?.querySelector('svg')
  expect(secondPill).toBe(firstPill)
  expect(secondLabel).toBe(firstLabel)
  expect(secondSvg).not.toBe(firstSvg)
  expect(secondSvg?.getAttribute('data-wave')).toBe('true')
  expect(secondPill?.textContent).toContain('快进 10 秒')

  // 胶囊 800+160ms 退场，底边细条 1000ms 后进入退场并移除
  await vi.advanceTimersByTimeAsync(SEEK_FEEDBACK_HOLD_MS + SEEK_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(target.querySelector('[data-app-player-seek-hint]')).toBeNull()
  await vi.advanceTimersByTimeAsync(250)
  await nextTick()
  expect(target.querySelector('[data-app-player-pip-immersive-progress]')).toBeNull()
})

it('画中画底栏展开态胶囊锚定进度条上方并按宽窄窗安全夹紧，拖拽进度条时互斥隐藏', async () => {
  const { core, overlay, pipWindow, slider, target } = mount({ withFeedback: true })
  let width = 320
  const height = 180
  Object.defineProperty(pipWindow, 'innerWidth', { configurable: true, get: () => width })
  pipWindow.dispatchEvent(new Event('resize'))
  await nextTick()

  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, height))
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(4, 122, width - 8, 20))
  const trackBar = slider.querySelector<HTMLElement>('[data-app-player-progress-value]')!.parentElement!
  vi.spyOn(trackBar, 'getBoundingClientRect').mockReturnValue(new DOMRect(4, 130, width - 8, 4))

  // 末尾 100% 位置：窄窗 compact=true，右边距应夹紧为 8px
  core.currentTime = 98
  key(pipWindow, 'ArrowRight')
  await nextTick()
  const pill = target.querySelector<HTMLElement>('[data-app-player-seek-hint]')!
  Object.defineProperty(pill, 'offsetWidth', { configurable: true, value: 120 })
  Object.defineProperty(pill, 'offsetHeight', { configurable: true, value: 24 })
  key(pipWindow, 'ArrowRight')
  await nextTick()

  const anchor = pill.parentElement!
  // 180 - 130 + 6 = 56px（紧贴小窗紧凑进度条上方 6px）
  expect(anchor.style.bottom).toBe('56px')
  // 320 - 8 - 120 = 192px（右侧 8px 安全夹紧）
  expect(anchor.style.transform).toBe('translate3d(192px, 0, 0)')

  // 切到常规宽度 480px 且在开头 0%：左边距夹紧为 10px
  width = 480
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270))
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 204, 460, 20))
  vi.spyOn(trackBar, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 211, 460, 6))
  pipWindow.dispatchEvent(new Event('resize'))
  core.currentTime = 2
  key(pipWindow, 'ArrowLeft')
  await nextTick()
  const leftPill = target.querySelector<HTMLElement>('[data-app-player-seek-hint]')!
  Object.defineProperty(leftPill, 'offsetWidth', { configurable: true, value: 120 })
  Object.defineProperty(leftPill, 'offsetHeight', { configurable: true, value: 24 })
  key(pipWindow, 'ArrowLeft')
  await nextTick()
  expect(leftPill.parentElement!.style.bottom).toBe('67px')
  expect(leftPill.parentElement!.style.transform).toBe('translate3d(10px, 0, 0)')

  const capture = vi.fn()
  Object.defineProperty(slider, 'setPointerCapture', { value: capture })
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 100 })
  Object.defineProperty(down, 'pointerId', { value: 7 })
  slider.dispatchEvent(down)
  await nextTick()
  expect(target.querySelector('[data-app-player-seek-hint]')).toBeNull()
})

it('画中画内长按快进原地切换为 3× 倍速，松手与小窗失焦后自动恢复并淡出', async () => {
  const { effectiveRate, pipWindow, target } = mount({ withFeedback: true })
  key(pipWindow, 'ArrowRight', { repeat: true })
  await nextTick()
  expect(effectiveRate.value).toBe(3)
  const pill = target.querySelector<HTMLElement>('[data-app-player-seek-hint]')
  expect(pill?.dataset.kind).toBe('rate')
  expect(pill?.textContent).toContain('3× 倍速')

  pipWindow.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
  await nextTick()
  expect(effectiveRate.value).toBe(1)
  expect(target.querySelector('[data-app-player-seek-hint]')?.getAttribute('data-fading')).toBe('true')
  await vi.advanceTimersByTimeAsync(RATE_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(target.querySelector('[data-app-player-seek-hint]')).toBeNull()

  // 小窗失焦时兜底释放倍速
  key(pipWindow, 'ArrowRight', { repeat: true })
  await nextTick()
  expect(effectiveRate.value).toBe(3)
  pipWindow.dispatchEvent(new Event('blur'))
  await nextTick()
  expect(effectiveRate.value).toBe(1)
})

it('画中画内长按 3× 倍速期间直接关闭小窗，主窗口恢复原速且绝不闪现幽灵 3× 胶囊', async () => {
  const { context, effectiveRate, host, overlayHost, pipWindow, showPip, target } = mount({ withMain: true, withFeedback: true })
  key(pipWindow, 'ArrowRight', { repeat: true })
  await nextTick()
  expect(effectiveRate.value).toBe(3)
  expect(target.querySelector('[data-app-player-seek-hint]')?.textContent).toContain('3× 倍速')
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  // 模拟直接关闭 Document PiP 窗口或点击返回主窗口
  showPip.value = false
  overlayHost.value = null
  await nextTick()
  expect(effectiveRate.value).toBe(1)
  expect(context.seekFeedback.message.value).toBeNull()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()

  await vi.advanceTimersByTimeAsync(RATE_FEEDBACK_EXIT_MS)
  await nextTick()
  expect(host.querySelector('[data-app-player-seek-hint]')).toBeNull()
})

it('画中画内快捷键寻址遵循 300ms 缓冲延迟，切集冷启动 0ms 立即显三点', async () => {
  const { core, ctx, eventMitt, pipWindow, target } = mount({ withFeedback: true, withLoading: true })
  const buffering = '[role="status"][aria-label="正在缓冲"]'
  expect(target.querySelector(buffering)).toBeNull()

  // 播放中按快进触发短寻址（200ms < 300ms）：小窗不闪出三点
  core.skip.mockImplementation((seconds: number) => {
    core.currentTime = Math.max(0, Math.min(core.duration, core.currentTime + seconds))
    core.isLoading = true
    eventMitt.emit(EVENTS.SEEKING, undefined)
  })
  key(pipWindow, 'ArrowRight')
  await nextTick()
  await vi.advanceTimersByTimeAsync(200)
  await nextTick()
  expect(target.querySelector(buffering)).toBeNull()

  // 超过 300ms 慢网寻址才柔和淡入小窗三点
  await vi.advanceTimersByTimeAsync(100)
  await nextTick()
  expect(target.querySelector(buffering)).not.toBeNull()

  // 寻址结束立即收起
  core.isLoading = false
  await nextTick()
  expect(target.querySelector(buffering)).toBeNull()

  // 切集/首播冷启动：0ms 立即显示三点不延迟
  core.canplay = false
  core.loaded = false
  core.isLoading = true
  ctx.rootProps.mediaId = 'media-2'
  await nextTick()
  expect(target.querySelector(buffering)).not.toBeNull()
})

it.each(['pointerup', 'pointercancel', 'lostpointercapture', '离开小窗'])('小窗拖动只暂停缓冲检测，%s 后释放并保留播放意图', async (end) => {
  const { slider, ctx, core, showPip } = mount()
  Object.defineProperty(slider, 'setPointerCapture', { value: vi.fn() })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 16))
  function pointer(type: string, clientX: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX })
    Object.defineProperty(event, 'pointerId', { value: 3 })
    slider.dispatchEvent(event)
  }
  pointer('pointerdown', 30)
  pointer('pointermove', 60)
  vi.advanceTimersByTime(13000)
  expect(ctx.source.scrubbing.value).toBe(true)
  if (end === '离开小窗') {
    showPip.value = false
    await nextTick()
  }
  else {
    pointer(end, 65)
  }
  expect(ctx.source.scrubbing.value).toBe(false)
  expect(core.prepareSeek).not.toHaveBeenCalled()
  if (end === 'pointerup')
    expect(core.seek).toHaveBeenCalledWith(65)
  else
    expect(core.seek).not.toHaveBeenCalled()
  expect(core.play).not.toHaveBeenCalled()
  expect(core.pause).not.toHaveBeenCalled()
})

it('临时暂停期间主窗与小窗共用按钮提示、图标和键盘切换后的续播意图', async () => {
  const { core, host, button, pipWindow } = mount({ withMain: true })
  await nextTick()
  let finishPause!: () => void
  core.pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  core.togglePlay.mockImplementation(async () => {
    core.paused = !core.paused
  })
  const track = host.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24))
  track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 20 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  key(pipWindow, 'k')
  await nextTick()
  for (const control of [button('播放'), host.querySelector<HTMLButtonElement>('button[aria-label="播放"]')!]) {
    expect(control.title).toBe('播放')
    expect(control.querySelector('svg')?.getAttribute('data-paused')).toBe('true')
  }
  button('播放').click()
  await nextTick()
  expect(button('暂停').title).toBe('暂停')
  expect(button('暂停').querySelector('svg')?.getAttribute('data-paused')).toBe('false')
  expect(core.seek).not.toHaveBeenCalled()
  finishPause()
  await vi.waitFor(() => expect(core.seek).toHaveBeenCalledExactlyOnceWith(60))
  expect(core.play).toHaveBeenCalledOnce()
})

it.each([false, true])('主窗临时暂停未完成时小窗改拖，只提交新目标并保留播放意图（主动暂停：%s）', async (paused) => {
  const { core, host, slider, showPip } = mount({ withMain: true })
  await nextTick()
  let finishPause!: () => void
  core.pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  const track = host.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24))
  track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 50 }))
  core.paused = paused
  Object.defineProperty(slider, 'setPointerCapture', { value: vi.fn() })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 16))
  slider.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, clientX: 50 }))
  slider.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, clientX: 75 }))
  await nextTick()
  expect(core.seek).not.toHaveBeenCalled()
  expect(core.pause).toHaveBeenCalledOnce()
  expect(core.prepareSeek).toHaveBeenLastCalledWith(75, !paused)
  expect(slider.getAttribute('aria-valuenow')).toBe('75')
  showPip.value = false
  await nextTick()
  finishPause()
  await vi.waitFor(() => expect(core.seek).toHaveBeenCalledExactlyOnceWith(75))
  expect(core.play).toHaveBeenCalledTimes(paused ? 0 : 1)
})
