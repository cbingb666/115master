// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { useProgressBar } from '@115master/player-features'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref, shallowReactive, shallowRef } from 'vue'
import { usePlayerAudio } from '../../../hooks/usePlayerAudio'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import ControlBar from '../ControlBar'
import ControlHeader from '../ControlHeader'

let app: ReturnType<typeof createApp>

afterEach(() => {
  app.unmount()
  vi.restoreAllMocks()
})

function mountControls() {
  const host = document.createElement('div')
  let finishSeek!: () => void
  const pendingSeek = new Promise<void>(resolve => finishSeek = resolve)
  const core = shallowReactive({
    canplay: true,
    currentTime: 10,
    duration: 100,
    paused: true,
    volume: 50,
    muted: false,
    isSuspended: false,
    pause: vi.fn().mockResolvedValue(undefined),
    play: vi.fn().mockResolvedValue(undefined),
    togglePlay: vi.fn().mockResolvedValue(undefined),
    seek: vi.fn(() => pendingSeek),
    adjustVolume: vi.fn(),
    setVolume: vi.fn(),
    skip: vi.fn(),
    toggleMute: vi.fn(),
    resumeSuspended: vi.fn().mockResolvedValue(undefined),
    getRenderElement: () => null,
  })
  const sources = shallowRef([])
  const context = {
    logger: { error: vi.fn(), warn: vi.fn() },
    rootProps: shallowReactive({ sources, hasPrevious: false, hasNext: false }),
    rootPropsVm: { seekSeconds: ref(5), highSpeedSeekSeconds: ref(30) },
    rootEmit: vi.fn(),
    refs: { rootRef: shallowRef(host) },
    source: { current: ref(null), list: sources },
    playerCore: shallowRef(core),
    subtitles: { current: shallowRef(null), delay: shallowRef(0) },
    popupActive: ref(false),
    fullscreen: { isFullscreen: ref(false), toggleFullscreen: vi.fn() },
    pictureInPicture: { isPip: ref(false), canToggle: ref(true), unavailableReason: ref(''), toggle: vi.fn() },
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
    controls: {
      mainRef: shallowRef<HTMLDivElement | null>(null),
      transportRef: shallowRef<HTMLDivElement | null>(null),
      headerRef: shallowRef<HTMLDivElement | null>(null),
      visible: shallowRef(true),
      active: shallowRef(null),
      keyboard: ref(false),
      setDragging: vi.fn(),
      setDisabledHideOnMouseLeave: vi.fn(),
      setHovering: vi.fn(),
      setLayerVisible: vi.fn(),
    },
  } as unknown as PlayerContext
  app = createApp({
    setup() {
      context.audio = usePlayerAudio(context)
      context.progressBar = useProgressBar({
        playerCore: context.playerCore,
        sources,
        getThumbnailPreview: () => undefined,
        setDragging: context.controls.setDragging,
        setDisabledHideOnMouseLeave: context.controls.setDisabledHideOnMouseLeave,
      })
      provide(PlayerSymbol, context)
      return () => h(PopupHost, () => [
        h(ControlHeader),
        h(ControlBar, null, { actions: () => h('button', { type: 'button' }, '离线任务') }),
      ])
    },
  })
  app.mount(host)

  const track = host.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24))
  const played = track.querySelector<HTMLElement>('[data-app-player-progress-value]')!
  const highlight = track.querySelector<HTMLElement>('[data-app-player-progress-value] + div')!
  const header = host.querySelector<HTMLElement>('[data-app-player-control-header]')!
  const actions = host.querySelector<HTMLElement>('[role="group"][aria-label="文件任务操作"]')!

  async function hoverProgress() {
    track.dispatchEvent(new PointerEvent('pointerenter', { clientX: 30 }))
    await nextTick()
  }

  async function leaveProgress() {
    track.dispatchEvent(new PointerEvent('pointerleave', { clientX: 30 }))
    await nextTick()
  }

  async function startDrag(withHover = true) {
    if (withHover)
      track.dispatchEvent(new PointerEvent('pointerenter', { clientX: 30 }))
    track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
    await nextTick()
  }

  async function releaseDrag() {
    document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
    await nextTick()
  }

  return { core, finishSeek, hoverProgress, leaveProgress, startDrag, releaseDrag, played, highlight, header, actions }
}

it('松手立即恢复进度条悬停高亮，已播放进度在交接期间固定在跳转目标', async () => {
  const { core, finishSeek, startDrag, releaseDrag, played, highlight } = mountControls()
  expect(played.style.transform).toBe('scaleX(0.1)')
  await startDrag()
  expect(highlight.style.display).toBe('none')
  expect(played.style.transform).toBe('scaleX(0.3)')

  await releaseDrag()
  expect(highlight.style.display).toBe('')
  expect(highlight.style.transform).toBe('scaleX(0.6)')
  expect(played.style.transform).toBe('scaleX(0.6)')
  expect(played.classList.contains('transition-none')).toBe(true)
  await vi.waitFor(() => expect(core.seek).toHaveBeenCalledWith(60))

  core.currentTime = 65
  finishSeek()
  await vi.waitFor(() => expect(played.style.transform).toBe('scaleX(0.65)'))
  expect(played.classList.contains('transition-none')).toBe(false)
})

it('顶部控制栏拖动时隐藏，松手后在跳转交接期间立即恢复', async () => {
  const { finishSeek, startDrag, releaseDrag, header } = mountControls()
  expect(header.classList.contains('hidden')).toBe(false)
  await startDrag()
  expect(header.classList.contains('hidden')).toBe(true)

  await releaseDrag()
  expect(header.classList.contains('hidden')).toBe(false)
  finishSeek()
})

it('右下角文件任务操作在悬停预览和拖动预览时隐藏并禁止交互，离开后立即恢复', async () => {
  const { finishSeek, hoverProgress, leaveProgress, startDrag, releaseDrag, actions } = mountControls()
  const expectHidden = (hidden: boolean) => {
    expect(actions.classList.contains('invisible')).toBe(hidden)
    expect(actions.classList.contains('pointer-events-none')).toBe(hidden)
    expect(actions.hasAttribute('inert')).toBe(hidden)
  }

  expectHidden(false)

  await hoverProgress()
  expectHidden(true)

  await leaveProgress()
  expectHidden(false)

  await startDrag(false)
  expectHidden(true)
  await releaseDrag()
  expectHidden(false)
  finishSeek()

  await startDrag(true)
  expectHidden(true)
  await releaseDrag()
  expectHidden(true)
  await leaveProgress()
  expectHidden(false)

  await startDrag(true)
  await leaveProgress()
  expectHidden(true)
  await releaseDrag()
  expectHidden(false)
})
