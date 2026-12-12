// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { useControls } from '../useControls'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
})

it.each(['subtitles', 'videoColor'] as const)('%s 抽屉打开时保留播放器操作，关闭后恢复自动隐藏', async (panel) => {
  vi.useFakeTimers()
  const panelOpen = ref(false)
  const host = document.createElement('div')
  const ctx = {
    refs: { rootRef: shallowRef(null) },
    rootProps: {},
    rootPropsVm: { showPlaylist: ref(false) },
    subtitles: { panelOpen: panel === 'subtitles' ? panelOpen : ref(false) },
    videoColor: { panelOpen: panel === 'videoColor' ? panelOpen : ref(false) },
    modal: { active: ref(false) },
  } as unknown as PlayerContext
  let controls: ReturnType<typeof useControls>
  app = createApp({
    setup() {
      controls = useControls(ctx)
      return () => h('output', controls.visible.value ? '播放器操作可用' : '播放器操作已隐藏')
    },
  })
  app.mount(host)
  panelOpen.value = true
  controls!.wake()
  await vi.advanceTimersByTimeAsync(1100)
  expect(host.textContent).toBe('播放器操作可用')

  panelOpen.value = false
  await nextTick()
  await vi.advanceTimersByTimeAsync(1100)
  await nextTick()
  expect(host.textContent).toBe('播放器操作已隐藏')
})

it('字幕抽屉打开时不因计时或鼠标离开而隐藏，关闭后恢复自动隐藏', async () => {
  vi.useFakeTimers()
  const modalActive = ref(false)
  const host = document.createElement('div')
  const ctx = {
    refs: { rootRef: shallowRef(host) },
    rootProps: {},
    rootPropsVm: { showPlaylist: ref(false) },
    subtitles: { previewed: shallowRef(null), panelOpen: ref(false) },
    videoColor: { panelOpen: ref(false) },
    modal: { active: modalActive },
  } as unknown as PlayerContext
  let controls: ReturnType<typeof useControls>
  app = createApp({
    setup() {
      controls = useControls(ctx)
      return () => h('output', controls.visible.value ? '播放器操作可用' : '播放器操作已隐藏')
    },
  })
  app.mount(host)
  controls!.wake()
  await vi.advanceTimersByTimeAsync(500)
  modalActive.value = true
  await nextTick()
  await vi.advanceTimersByTimeAsync(1100)
  expect(host.textContent).toBe('播放器操作可用')

  host.dispatchEvent(new MouseEvent('mouseleave'))
  await vi.advanceTimersByTimeAsync(50)
  expect(host.textContent).toBe('播放器操作可用')

  modalActive.value = false
  await nextTick()
  await vi.advanceTimersByTimeAsync(500)
  expect(host.textContent).toBe('播放器操作可用')
  await vi.advanceTimersByTimeAsync(600)
  expect(host.textContent).toBe('播放器操作已隐藏')
})

it('卸载后锁定计时器不会重新安排隐藏控制栏', async () => {
  vi.useFakeTimers()
  const ctx = {
    refs: { rootRef: shallowRef(null) },
    rootPropsVm: { showPlaylist: ref(false) },
    subtitles: { panelOpen: ref(false) },
    videoColor: { panelOpen: ref(false) },
    modal: { active: ref(false) },
  } as unknown as PlayerContext
  let controls: ReturnType<typeof useControls>
  app = createApp({
    setup() {
      controls = useControls(ctx)
      return () => h('div')
    },
  })
  app.mount(document.createElement('div'))
  controls!.lockControlsWithTimeoutUnlock()
  app.unmount()
  app = undefined
  await vi.advanceTimersByTimeAsync(2500)
  expect(controls!.visible.value).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
