// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { LOADING_DELAY_MS, useDelayedLoading } from '../useDelayedLoading'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
})

function mount(initial?: {
  type?: PlayerCoreType
  isLoading?: boolean
  canplay?: boolean
  loaded?: boolean
  manualStart?: 'none' | 'pending' | 'ready'
}) {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const core = reactive({
    type: initial?.type ?? PlayerCoreType.Native,
    isLoading: initial?.isLoading ?? true,
    canplay: initial?.canplay ?? false,
    loaded: initial?.loaded ?? false,
    manualStart: initial?.manualStart ?? ('none' as const),
  })
  const playerCore = shallowRef<typeof core | undefined>(core)
  const mediaId = shallowRef('media-1')
  const overlayHost = shallowRef<HTMLElement | null>(null)
  const isVideoPreviewVisible = shallowRef(false)
  const isSeeking = shallowRef(false)
  const recovery = shallowRef<{ kind: 'switching' } | undefined>()
  const isSwitching = shallowRef(false)
  const eventMitt = new EventMitt()

  let loading!: ReturnType<typeof useDelayedLoading>
  app = createApp({
    setup() {
      loading = useDelayedLoading({
        playerCore,
        pictureInPicture: { overlayHost },
        progressBar: { isVideoPreviewVisible, isSeeking },
        source: { recovery, isSwitching },
        eventMitt,
        rootProps: { get mediaId() { return mediaId.value } },
      } as unknown as PlayerContext)
      return () => h('div')
    },
  })
  app.mount(host)

  return {
    core,
    playerCore,
    mediaId,
    overlayHost,
    isVideoPreviewVisible,
    isSeeking,
    recovery,
    isSwitching,
    eventMitt,
    loading,
  }
}

it('首次冷启动加载 0ms 立即显示，首帧就绪后清除', async () => {
  const { core, loading } = mount({ isLoading: true, canplay: false })
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('initial')
  expect(loading.delayed.value).toBe(false)

  core.canplay = true
  core.isLoading = false
  await nextTick()
  expect(loading.visible.value).toBe(false)
  expect(loading.reason.value).toBe('none')
})

it('切核、切画质或切集重建核心时 0ms 立即显示', async () => {
  const { core, playerCore, mediaId, recovery, isSwitching, loading } = mount({ isLoading: false, canplay: true })
  expect(loading.visible.value).toBe(false)

  // recovery switching -> 0ms
  recovery.value = { kind: 'switching' }
  await nextTick()
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('switching')
  expect(loading.delayed.value).toBe(false)

  recovery.value = undefined
  await nextTick()
  expect(loading.visible.value).toBe(false)

  // 手动切核 isSwitching -> 0ms
  isSwitching.value = true
  await nextTick()
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('switching')
  isSwitching.value = false
  await nextTick()
  expect(loading.visible.value).toBe(false)

  // 切集 / 切换画质生成新核心 -> 0ms initial
  mediaId.value = 'media-2'
  playerCore.value = reactive({ ...core, isLoading: true, canplay: false, loaded: false })
  await nextTick()
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('initial')
  expect(loading.delayed.value).toBe(false)
})

it('播放中快进短缓冲（< 300ms）全程不显示，慢网超过 300ms 才淡入', async () => {
  const { core, eventMitt, loading } = mount({ isLoading: false, canplay: true })

  // 短 seek: 180ms 内 seeked，全程不闪出
  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(180)
  expect(loading.visible.value).toBe(false)

  core.isLoading = false
  eventMitt.emit(EVENTS.SEEKED, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(500)
  expect(loading.visible.value).toBe(false)

  // 慢网 seek: 满 300ms 才显现并标记 delayed
  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS.seek - 1)
  expect(loading.visible.value).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('seek')
  expect(loading.delayed.value).toBe(true)

  core.isLoading = false
  eventMitt.emit(EVENTS.SEEKED, undefined)
  await nextTick()
  expect(loading.visible.value).toBe(false)
})

it('seek 期间紧随的 waiting 事件不会穿透 300ms 延迟', async () => {
  const { core, eventMitt, loading } = mount({ isLoading: false, canplay: true })

  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()

  // 模拟浏览器 seeking 后 10ms 紧发 waiting
  await vi.advanceTimersByTimeAsync(10)
  eventMitt.emit(EVENTS.WAITING, undefined)
  await nextTick()

  // 经过 200ms（> stall 150ms，仍 < seek 300ms）依然保持隐藏
  await vi.advanceTimersByTimeAsync(200)
  expect(loading.visible.value).toBe(false)

  // 满 300ms 才出现
  await vi.advanceTimersByTimeAsync(90)
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('seek')
})

it('连续快进重置 300ms 计时，停手后若最终目标慢缓冲才显示', async () => {
  const { core, eventMitt, loading } = mount({ isLoading: false, canplay: true })

  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()

  // 连按 3 次，每次间隔 180ms（总计 540ms > 300ms），全程未出现
  await vi.advanceTimersByTimeAsync(180)
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await vi.advanceTimersByTimeAsync(180)
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await vi.advanceTimersByTimeAsync(180)
  expect(loading.visible.value).toBe(false)

  // 停手后再过 120ms（距最后一次 SEEKING 满 300ms）才显示
  await vi.advanceTimersByTimeAsync(120)
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('seek')
})

it('播放中非 seek 网络卡顿采用 150ms 短防抖', async () => {
  const { core, eventMitt, loading } = mount({ isLoading: false, canplay: true })

  // 100ms 瞬时抖动被过滤
  core.isLoading = true
  eventMitt.emit(EVENTS.WAITING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(100)
  expect(loading.visible.value).toBe(false)
  core.isLoading = false
  await nextTick()
  await vi.advanceTimersByTimeAsync(200)
  expect(loading.visible.value).toBe(false)

  // 真实卡顿满 150ms 显示
  core.isLoading = true
  eventMitt.emit(EVENTS.WAITING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS.stall - 1)
  expect(loading.visible.value).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('stall')
  expect(loading.delayed.value).toBe(true)
})

it('使用 AvPlayer 时以 loaded 判定首次就绪，后续 seek 同样遵循 300ms 延迟', async () => {
  const { core, eventMitt, loading } = mount({
    type: PlayerCoreType.AvPlayer,
    isLoading: true,
    canplay: false,
    loaded: false,
  })
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('initial')

  core.loaded = true
  core.isLoading = false
  await nextTick()
  expect(loading.visible.value).toBe(false)

  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  await vi.advanceTimersByTimeAsync(299)
  expect(loading.visible.value).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(loading.visible.value).toBe(true)
  expect(loading.reason.value).toBe('seek')
})

it('手动起播就绪与主窗拖拽预览隐藏缓冲提示，卸载时清理全部计时器', async () => {
  const { core, eventMitt, isVideoPreviewVisible, loading } = mount({ isLoading: false, canplay: true })

  core.isLoading = true
  eventMitt.emit(EVENTS.SEEKING, undefined)
  await nextTick()
  expect(vi.getTimerCount()).toBe(1)

  // 主窗预览显示时立即隐藏并清计时器
  isVideoPreviewVisible.value = true
  await nextTick()
  expect(loading.visible.value).toBe(false)
  expect(vi.getTimerCount()).toBe(0)

  // 预览消失但核心仍在 seek 加载，保持 seek 归属重新走 300ms
  isVideoPreviewVisible.value = false
  await nextTick()
  await vi.advanceTimersByTimeAsync(200)
  expect(loading.visible.value).toBe(false)

  // 卸载清理全部定时器
  app?.unmount()
  app = undefined
  expect(vi.getTimerCount()).toBe(0)
})
