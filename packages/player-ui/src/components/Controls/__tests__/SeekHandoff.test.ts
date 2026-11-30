// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { useProgressBar } from '@115master/player-features'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, shallowReactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import ControlHeader from '../ControlHeader'
import ProgressBar from '../ProgressBar'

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
    pause: vi.fn().mockResolvedValue(undefined),
    seek: vi.fn(() => pendingSeek),
    getRenderElement: () => null,
  })
  const sources = shallowRef([])
  const context = {
    rootProps: { sources },
    refs: { rootRef: shallowRef(host) },
    source: { list: sources },
    playerCore: shallowRef(core),
    subtitles: { current: shallowRef(null), delay: shallowRef(0) },
    controls: {
      visible: shallowRef(true),
      setDragging: vi.fn(),
      setDisabledHideOnMouseLeave: vi.fn(),
      setHovering: vi.fn(),
      setLayerVisible: vi.fn(),
    },
  } as unknown as PlayerContext
  app = createApp({
    setup() {
      context.progressBar = useProgressBar({
        playerCore: context.playerCore,
        sources,
        getThumbnailPreview: () => undefined,
        setDragging: context.controls.setDragging,
        setDisabledHideOnMouseLeave: context.controls.setDisabledHideOnMouseLeave,
      })
      provide(PlayerSymbol, context)
      return () => [h(ControlHeader), h(ProgressBar)]
    },
  })
  app.mount(host)

  const track = host.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24))
  const played = track.querySelector<HTMLElement>('[data-app-player-progress-value]')!
  const highlight = track.querySelector<HTMLElement>('[data-app-player-progress-value] + div')!

  async function startDrag() {
    track.dispatchEvent(new PointerEvent('pointerenter', { clientX: 30 }))
    track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
    await nextTick()
  }

  async function releaseDrag() {
    document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
    await nextTick()
  }

  return { core, finishSeek, startDrag, releaseDrag, played, highlight, header: host.firstElementChild! }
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
