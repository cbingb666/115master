// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { useImmersiveProgress } from '../useImmersiveProgress'
import { useSeekFeedback } from '../useSeekFeedback'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
})

function mount() {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const controlsVisible = shallowRef(false)
  const controlsLeaving = shallowRef(false)
  const playerCore = shallowRef<{ canplay: boolean } | undefined>({ canplay: true })
  const ctx = {
    controls: { visible: controlsVisible, fullyHidden: computed(() => !controlsVisible.value && !controlsLeaving.value) },
    playbackRate: { fastForward: shallowRef(false) },
    playerCore,
    rootProps: { sources: shallowRef([]) },
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext
  app = createApp({
    setup() {
      ctx.seekFeedback = useSeekFeedback(() => 'episode-1', () => 1)
      const visible = useImmersiveProgress(ctx)
      return () => visible.value ? h('output', '播放进度') : null
    },
  })
  app.mount(host)
  return { host, ctx, controlsLeaving, playerCore }
}

it('seek 后显示，连续触发从最后一次重新计时 1 秒', async () => {
  const { host, ctx } = mount()
  expect(host.textContent).toBe('')
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(host.textContent).toBe('播放进度')
  await vi.advanceTimersByTimeAsync(500)
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await vi.advanceTimersByTimeAsync(999)
  expect(host.textContent).toBe('播放进度')
  await vi.advanceTimersByTimeAsync(1)
  expect(host.textContent).toBe('')
})

it('控制层可见时的触发不预留提示，唤醒控制层会清理已有提示', async () => {
  const { host, ctx } = mount()
  ctx.controls.visible.value = true
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(host.textContent).toBe('')
  ctx.controls.visible.value = false
  await nextTick()
  expect(host.textContent).toBe('')
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(host.textContent).toBe('播放进度')
  ctx.controls.visible.value = true
  await nextTick()
  expect(host.textContent).toBe('')
  ctx.controls.visible.value = false
  await nextTick()
  expect(host.textContent).toBe('')
})

it.each(['seek', 'keyboard'] as const)('控制层退场期间的 %s 被忽略，完全隐藏后需重新触发', async (action) => {
  const { host, ctx, controlsLeaving } = mount()
  controlsLeaving.value = true
  if (action === 'seek')
    ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  else
    ctx.seekFeedback.show(5)
  await nextTick()
  expect(host.textContent).toBe('')
  controlsLeaving.value = false
  await nextTick()
  expect(host.textContent).toBe('')
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(host.textContent).toBe('播放进度')
})

it('长按超过 1 秒持续显示，松手 1 秒后隐藏', async () => {
  const { host, ctx } = mount()
  ctx.playbackRate.fastForward.value = true
  await nextTick()
  expect(host.textContent).toBe('播放进度')
  await vi.advanceTimersByTimeAsync(2000)
  expect(host.textContent).toBe('播放进度')
  ctx.playbackRate.fastForward.value = false
  await nextTick()
  await vi.advanceTimersByTimeAsync(999)
  expect(host.textContent).toBe('播放进度')
  await vi.advanceTimersByTimeAsync(1)
  expect(host.textContent).toBe('')
})

it('键盘快进反馈立即显示，反馈淡出不会延长 1 秒期限', async () => {
  const { host, ctx } = mount()
  ctx.seekFeedback.show(5)
  await nextTick()
  expect(host.textContent).toBe('播放进度')
  await vi.advanceTimersByTimeAsync(1000)
  expect(host.textContent).toBe('')
})

it.each(['source', 'core', 'unmount'] as const)('%s 清理提示和未结束的倒计时', async (action) => {
  const { host, ctx, playerCore } = mount()
  ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(host.textContent).toBe('播放进度')
  if (action === 'source') {
    ctx.rootProps.sources.value = []
  }
  else if (action === 'core') {
    playerCore.value = undefined
  }
  else {
    app?.unmount()
    app = undefined
  }
  await nextTick()
  expect(host.textContent).toBe('')
  expect(vi.getTimerCount()).toBe(0)
  if (action === 'unmount') {
    ctx.eventMitt.emit(EVENTS.SEEKING, undefined)
    expect(vi.getTimerCount()).toBe(0)
  }
})
