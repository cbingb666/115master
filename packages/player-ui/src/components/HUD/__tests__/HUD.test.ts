// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { getByRole, getByText } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref, shallowRef } from 'vue'
import { useControls } from '../../../hooks/useControls'
import { useCssVar } from '../../../hooks/useCssVar'
import { useHud } from '../../../hooks/useHud'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import HUD from '../HUD'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount() {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout', 'clearTimeout'] })
  const root = document.createElement('div')
  const player = { volume: 25, muted: false, playbackRate: 1.5, duration: 120 }
  const isDragging = ref(false)
  const ctx = {
    refs: { rootRef: shallowRef(root) },
    playerCore: shallowRef(player),
    progressBar: { isDragging },
    rootPropsVm: { showPlaylist: ref(false) },
    subtitles: { panelOpen: ref(false) },
    videoColor: { panelOpen: ref(false) },
    modal: { active: ref(false) },
  } as unknown as PlayerContext

  app = createApp({
    setup() {
      ctx.controls = useControls(ctx)
      ctx.cssVar = useCssVar(ctx)
      ctx.hud = useHud(ctx)
      provide(PlayerSymbol, ctx)
      return () => h(HUD)
    },
  })
  app.mount(root)
  return { root, player, isDragging, hud: ctx.hud, controls: ctx.controls }
}

const surfaceSelector = '[data-app-player-hud][data-ui-floating-dock]'
const contentSelector = '[data-ui-floating-dock-content]'
const progressSelector = '[data-app-player-hud-progress]'

function expectProgress(root: HTMLElement, percentage: number) {
  const progress = root.querySelector<HTMLElement>(progressSelector)
  expect(progress?.getAttribute('data-progress')).toBe(String(percentage))
  expect(progress?.querySelector<HTMLElement>('.bg-primary')?.style.width).toBe(`${percentage}%`)
}

it('announces messages separately from the non-interactive visual overlay dock', async () => {
  const { root, hud } = mount()
  const status = getByRole(root, 'status')
  expect(status.getAttribute('aria-live')).toBe('polite')
  expect(status.getAttribute('aria-atomic')).toBe('true')
  expect(status.textContent).toBe('')
  expect(root.querySelector(surfaceSelector)).toBeNull()

  hud.showVolume()
  await nextTick()

  expect(status.textContent).toBe('音量 25%')
  const surface = root.querySelector<HTMLElement>(surfaceSelector)
  expect(surface?.classList.contains('ui-surface-overlay')).toBe(true)
  expect(surface?.classList.contains('pointer-events-none')).toBe(true)
  expect(surface?.closest('[aria-hidden="true"]')).not.toBeNull()
  expect(getByText(surface!, '音量')).toBeTruthy()
  expect(getByText(surface!, '25%')).toBeTruthy()
  expectProgress(surface!, 25)
})

it('updates the volume icon and fill in place and keeps status announcements free of leaving content', async () => {
  const { root, hud, player } = mount()
  const status = getByRole(root, 'status')
  hud.showVolume()
  await nextTick()
  const surface = root.querySelector<HTMLElement>(surfaceSelector)!
  const volume = surface.querySelector(contentSelector)
  const volumeIcon = volume?.querySelector('svg')
  const waves = volumeIcon?.querySelector('[data-wave-count]')
  expect(volumeIcon?.classList.contains('size-4.5')).toBe(true)
  expect(waves?.getAttribute('data-wave-count')).toBe('1')

  player.volume = 55
  hud.showVolume()
  await nextTick()
  expect(root.querySelector(surfaceSelector)).toBe(surface)
  expect(surface.querySelector(contentSelector)).toBe(volume)
  expect(volume?.querySelector('svg')).toBe(volumeIcon)
  expect(waves?.getAttribute('data-wave-count')).toBe('2')
  expect(status.textContent).toBe('音量 55%')
  expectProgress(surface, 55)

  player.volume = 0
  hud.showVolume()
  await nextTick()
  expect(volume?.querySelector('svg')).toBe(volumeIcon)
  expect(waves?.getAttribute('data-wave-count')).toBe('0')
  expectProgress(surface, 0)

  player.muted = true
  hud.showMute()
  await nextTick()
  expect(status.textContent).toBe('已静音')

  await vi.advanceTimersByTimeAsync(50)
  expect(root.querySelectorAll(surfaceSelector)).toHaveLength(1)
  expect(root.querySelector(surfaceSelector)).toBe(surface)
  expect(root.contains(volume ?? null)).toBe(false)
  const mute = getByText(surface, '已静音').closest(contentSelector)
  const muteIcon = mute?.querySelector('svg')
  expect(mute).not.toBe(volume)
  expect(muteIcon?.getAttribute('data-muted')).toBe('true')
  expect(surface.querySelector(progressSelector)).toBeNull()

  player.muted = false
  hud.showMute()
  await nextTick()
  expect(status.textContent).toBe('取消静音')
  expect(mute?.querySelector('svg')).toBe(muteIcon)
  expect(muteIcon?.getAttribute('data-muted')).toBe('false')

  hud.showPlaybackRate()
  await nextTick()
  expect(status.textContent).toBe('倍速 1.5×')
  await vi.advanceTimersByTimeAsync(50)
  expect(root.querySelector(surfaceSelector)).toBe(surface)
  expect(getByText(surface, '倍速').closest(contentSelector)).not.toBe(mute)
  expect(getByText(surface, '1.5×')).toBeTruthy()
})

it('uses the captured speaker state for audio resume feedback', async () => {
  const { root, hud, player } = mount()
  player.volume = 75
  hud.showResumeSuspended()
  player.volume = 0
  player.muted = true
  await nextTick()

  expect(getByRole(root, 'status').textContent).toBe('音频已恢复')
  const icon = root.querySelector(`${surfaceSelector} svg`)
  expect(icon?.getAttribute('data-muted')).toBe('false')
  expect(icon?.querySelector('[data-wave-count]')?.getAttribute('data-wave-count')).toBe('2')
  expect(root.querySelector(progressSelector)).toBeNull()
})

it('keeps text-only messages and zero-valued metrics readable', async () => {
  const { root, hud } = mount()
  const status = getByRole(root, 'status')
  hud.show({ value: 'IINA 播放' })
  await nextTick()
  expect(status.textContent).toBe('IINA 播放')
  expect(root.querySelector(progressSelector)).toBeNull()

  hud.show({ title: '亮度', value: 0 })
  await vi.advanceTimersByTimeAsync(50)
  expect(status.textContent).toBe('亮度 0')
  const surface = root.querySelector<HTMLElement>(surfaceSelector)!
  expect(getByText(surface, '亮度')).toBeTruthy()
  expect(getByText(surface, '0')).toBeTruthy()
})

it('scales and clamps progress to its range, including an empty range', async () => {
  const { root, hud } = mount()
  hud.showProgressJump(5)
  await nextTick()
  expect(getByRole(root, 'status').textContent).toBe('跳转到 50% 1:00')
  expectProgress(root, 50)

  for (const [max, value, percentage] of [[60, 30, 25], [60, 70, 100], [60, 10, 0], [20, 20, 0]]) {
    hud.show({ title: '进度', progress: { min: 20, max, value } })
    await vi.advanceTimersByTimeAsync(50)
    expectProgress(root, percentage)
  }
})

it('holds the header safe area while ControlHeader fades out and clears it immediately during scrubbing', async () => {
  const observers = new Map<Element, ResizeObserverCallback>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { observers.set(target, this.callback) }
    disconnect() {}
  })
  const { root, controls, isDragging } = mount()
  const safeArea = () => root.style.getPropertyValue('--x-player-safe-area-top')
  expect(safeArea()).toBe('0px')

  const header = document.createElement('div')
  Object.defineProperty(header, 'offsetHeight', { value: 64 })
  controls.headerRef.value = header
  controls.setLayerVisible('header', true)
  await nextTick()
  expect(safeArea()).toBe('64px')

  const resize = observers.get(header)
  expect(resize).toBeDefined()
  resize?.([{ contentRect: new DOMRect(0, 0, 320, 80) } as ResizeObserverEntry], {} as ResizeObserver)
  await nextTick()
  expect(safeArea()).toBe('80px')

  isDragging.value = true
  await nextTick()
  expect(safeArea()).toBe('0px')

  isDragging.value = false
  await nextTick()
  expect(safeArea()).toBe('80px')

  controls.visible.value = false
  controls.headerRef.value = null
  await nextTick()
  expect(safeArea()).toBe('80px')

  controls.setLayerVisible('header', false)
  await nextTick()
  expect(safeArea()).toBe('0px')

  controls.visible.value = true
  controls.headerRef.value = header
  controls.setLayerVisible('header', true)
  await nextTick()
  expect(safeArea()).toBe('64px')
})
