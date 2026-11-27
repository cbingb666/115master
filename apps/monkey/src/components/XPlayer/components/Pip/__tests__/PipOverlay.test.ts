// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, ref, shallowReactive, shallowRef, Teleport } from 'vue'
import NextEpisodeCountdown from '@/pages/video/components/NextEpisodeCountdown'
import { usePlayerAudio } from '../../../hooks/usePlayerAudio'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { useProgressBar } from '../../../hooks/useProgressBar'
import ControlBar from '../../Controls/ControlBar'
import PipOverlay from '../PipOverlay'

const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse())
    dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function mount(withMain = false) {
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
  const core = reactive({
    paused: false,
    currentTime: 10,
    duration: 100,
    canplay: true,
    volume: 50,
    muted: false,
    isSuspended: false,
    togglePlay: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    getRenderElement: () => null,
    seek: vi.fn(async (_seconds: number) => {}),
    adjustVolume: vi.fn(),
    setVolume: vi.fn(),
    skip: vi.fn(),
    toggleMute: vi.fn(),
    resumeSuspended: vi.fn(async () => {}),
  })
  const sources = ref([])
  const showPip = ref(true)
  const ctx = {
    logger: { error: vi.fn() },
    playerCore: ref(core),
    refs: { rootRef: shallowRef(host) },
    rootProps: shallowReactive({ hasPrevious: true, hasNext: true, sources, onThumbnailPreview: vi.fn() }),
    rootPropsVm: { seekSeconds: ref(5), highSpeedSeekSeconds: ref(30) },
    rootEmit: vi.fn(),
    source: { current: ref(null), list: sources },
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
      overlayHost: ref(target),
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
        playNext: [']'],
      }),
    },
  }
  const context = ctx as unknown as PlayerContext
  const app = createApp({
    setup() {
      context.audio = usePlayerAudio(context)
      if (withMain)
        context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      return () => {
        const pip = showPip.value ? h(Teleport, { to: target }, [h(PipOverlay)]) : null
        return withMain
          ? h(PopupHost, () => [h(ControlBar, null, { actions: () => '文件任务操作' }), pip])
          : pip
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
  expect(ctx.rootEmit).toHaveBeenNthCalledWith(1, 'playPrevious', ctx)
  expect(ctx.rootEmit).toHaveBeenNthCalledWith(2, 'playNext', ctx)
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
  expect(ctx.rootEmit).toHaveBeenCalledWith('playNext', ctx)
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

  track.dispatchEvent(new MouseEvent('mouseenter', { clientX: 20 }))
  track.dispatchEvent(new MouseEvent('mousedown', { clientX: 30 }))
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 60 }))
  await vi.waitFor(() => expect(core.seek).toHaveBeenCalledWith(60))
  expect(ctx.rootProps.onThumbnailPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'observe', time: 20 }))

  showPip.value = false
  await nextTick()
  expect(ctx.controls.mainRef.value?.contains(track)).toBe(true)
  expect(ctx.controls.setLayerVisible.mock.calls).toEqual([['bar', true]])
})

it('自动连播倒计时挂载到小窗时聚焦并恢复小窗内焦点', async () => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const pipDoc = pipWindow.document
  const trigger = pipDoc.createElement('button')
  const host = pipDoc.createElement('div')
  pipDoc.body.append(trigger, host)
  trigger.focus()
  const show = ref(true)
  const onCancel = vi.fn()
  const app = createApp({
    setup: () => () => show.value
      ? h(Teleport, { to: host }, [h(NextEpisodeCountdown, { remaining: 5, duration: 5, autofocus: true, onCancel })])
      : null,
  })
  app.mount(document.createElement('div'))
  disposers.push(() => {
    app.unmount()
    iframe.remove()
  })

  await nextTick()
  const nextBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('下一集'))!
  expect(pipDoc.activeElement).toBe(nextBtn)
  nextBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  expect(onCancel).toHaveBeenCalledOnce()

  show.value = false
  await nextTick()
  expect(pipDoc.activeElement).toBe(trigger)
})
