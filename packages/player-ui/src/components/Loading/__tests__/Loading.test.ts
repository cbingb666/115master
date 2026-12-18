// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../../events'
import { useDelayedLoading } from '../../../hooks/useDelayedLoading'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import Loading from '../index'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
})

function mount() {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const pip = document.implementation.createHTMLDocument().body
  const overlayHost = shallowRef<HTMLElement | null>(null)
  const core = reactive({
    type: PlayerCoreType.AvPlayer,
    stats: { bandwidth: 2 * 1024 * 1024 },
    isLoading: true,
    canplay: false,
    loaded: false,
    manualStart: 'none' as 'none' | 'pending' | 'ready',
  })
  const recovery = shallowRef<{ kind: 'switching' }>()
  const isSwitching = shallowRef(false)
  const isVideoPreviewVisible = shallowRef(false)
  const isSeeking = shallowRef(false)
  const eventMitt = new EventMitt()

  app = createApp({
    setup() {
      const ctx = {
        playerCore: shallowRef(core),
        pictureInPicture: { overlayHost },
        source: { recovery, isSwitching },
        progressBar: { isVideoPreviewVisible, isSeeking },
        eventMitt,
        rootProps: { mediaId: 'media-1' },
      } as unknown as PlayerContext
      ctx.loading = useDelayedLoading(ctx)
      provide(PlayerSymbol, ctx)
      return () => h(Loading)
    },
  })
  app.mount(host)
  return { host, pip, overlayHost, core, recovery, isVideoPreviewVisible, eventMitt }
}

it('缓冲提示随画面进入和退出小窗，恢复播放后消失', async () => {
  const { host, pip, overlayHost, core } = mount()
  const buffering = '[role="status"][aria-label="正在缓冲"]'
  expect(host.querySelector(buffering)).not.toBeNull()

  overlayHost.value = pip
  await nextTick()
  expect(host.querySelector(buffering)).toBeNull()
  expect(pip.querySelector(buffering)?.closest('.pointer-events-none')).toBeTruthy()

  core.isLoading = false
  await nextTick()
  expect(pip.querySelector(buffering)).toBeNull()

  core.isLoading = true
  await nextTick()
  expect(pip.querySelector(buffering)).not.toBeNull()
  overlayHost.value = null
  await nextTick()
  expect(pip.querySelector(buffering)).toBeNull()
  expect(host.querySelector(buffering)).not.toBeNull()
})

it('主窗口的进度预览不影响小窗缓冲提示', async () => {
  const { host, pip, overlayHost, isVideoPreviewVisible } = mount()
  isVideoPreviewVisible.value = true
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBeNull()

  overlayHost.value = pip
  await nextTick()
  expect(pip.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('正在缓冲')
  expect(pip.textContent).toContain('2 Mbps')
})

it('等待手动播放时隐藏缓冲提示，切换播放方式时只显示动画', async () => {
  const { pip, overlayHost, core, recovery } = mount()
  overlayHost.value = pip
  core.manualStart = 'ready'
  await nextTick()
  expect(pip.querySelector('[role="status"]')).toBeNull()

  recovery.value = { kind: 'switching' }
  await nextTick()
  expect(pip.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('正在切换播放方式')
  expect(pip.textContent).not.toContain('Mbps')
})

it('可播后快进寻址在 300ms 内不闪烁缓冲动画，超时后平滑淡入并同步到小窗', async () => {
  const { host, pip, overlayHost, core, eventMitt } = mount()
  const buffering = '[role="status"][aria-label="正在缓冲"]'

  core.loaded = true
  core.canplay = true
  core.isLoading = false
  await nextTick()
  expect(host.querySelector(buffering)).toBeNull()

  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(250)
  expect(host.querySelector(buffering)).toBeNull()

  await vi.advanceTimersByTimeAsync(50)
  await nextTick()
  expect(host.querySelector(buffering)).not.toBeNull()
  expect(host.textContent).toContain('2 Mbps')

  overlayHost.value = pip
  await nextTick()
  expect(pip.querySelector(buffering)).not.toBeNull()
})
