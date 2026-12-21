// @vitest-environment jsdom
import type { SeekResult, VideoSource } from '@115master/player-session'
import type { ProgressBarOptions } from '../useProgressBar.js'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, shallowReactive, shallowRef } from 'vue'
import { useProgressBar } from '../useProgressBar.js'

let app: ReturnType<typeof createApp>
afterEach(() => {
  app?.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function mountProgress(paused = false, initialPreview = true) {
  const callbacks = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callbacks.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => callbacks.delete(key))
  const seek = vi.fn<(time: number) => Promise<SeekResult>>().mockResolvedValue('completed')
  const pause = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const prepareSeek = vi.fn(() => new AbortController())
  const getRenderElement = vi.fn<() => HTMLCanvasElement | null>().mockReturnValue(null)
  const onThumbnailPreview = vi.fn()
  const sources = shallowRef<VideoSource[]>([])
  const rootProps = shallowReactive<{ sources: typeof sources, onThumbnailPreview?: typeof onThumbnailPreview }>({
    sources,
    onThumbnailPreview: initialPreview ? onThumbnailPreview : undefined,
  })
  const ctx = {
    playerCore: shallowRef<NonNullable<ProgressBarOptions['playerCore']['value']> | undefined>({ duration: 100, currentTime: 0, paused, seek, pause, play, prepareSeek, getRenderElement }),
    sources,
    getThumbnailPreview: () => rootProps.onThumbnailPreview,
    setDragging: vi.fn(),
    setDisabledHideOnMouseLeave: vi.fn(),
    holdSeekPresentation: undefined as ProgressBarOptions['holdSeekPresentation'],
  }
  let progress!: ReturnType<typeof useProgressBar>
  app = createApp({ setup() {
    progress = useProgressBar(ctx)
    return () => h('div')
  } })
  const host = document.createElement('div')
  app.mount(host)
  const rect = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100 } as DOMRect)
  progress.progressBarWrapperRef.value = host
  function frame() {
    const queued = [...callbacks.values()]
    callbacks.clear()
    for (const callback of queued)
      callback(16)
  }
  return { progress, callbacks, rect, seek, frame, pause, play, prepareSeek, ctx, getRenderElement, onThumbnailPreview, sources, rootProps }
}

it('悬停和连续拖动直接发送最新光标位置，不等待图片请求', () => {
  const { progress, frame, onThumbnailPreview } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 20 }))
  frame()
  expect(onThumbnailPreview).toHaveBeenLastCalledWith({ kind: 'observe', time: 20, observedAt: expect.any(Number) })
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
  expect(onThumbnailPreview).toHaveBeenLastCalledWith({ kind: 'observe', time: 30, observedAt: expect.any(Number) })
  document.dispatchEvent(new PointerEvent('pointermove', { clientX: 40 }))
  frame()
  expect(onThumbnailPreview).toHaveBeenLastCalledWith({ kind: 'observe', time: 40, observedAt: expect.any(Number) })
})

it('移除正在悬停的进度条时结束预览和悬停', async () => {
  const { progress, onThumbnailPreview } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  expect(progress.isHovering.value).toBe(true)
  expect(progress.isPreviewVisible.value).toBe(true)

  progress.progressBarWrapperRef.value = null
  await Promise.resolve()

  expect(progress.isHovering.value).toBe(false)
  expect(progress.isPreviewVisible.value).toBe(false)
  expect(onThumbnailPreview).toHaveBeenLastCalledWith({ kind: 'leave' })
})

it.each(['leave', 'source', 'core', 'unmount'] as const)('%s 结束预测观测', async (action) => {
  const { progress, frame, onThumbnailPreview, sources, ctx } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 20 }))
  frame()
  onThumbnailPreview.mockClear()
  if (action === 'leave')
    progress.handleBarWrapperPointerLeave()
  else if (action === 'source')
    sources.value = []
  else if (action === 'core')
    ctx.playerCore.value = undefined
  else
    app.unmount()
  await Promise.resolve()
  expect(onThumbnailPreview).toHaveBeenLastCalledWith({ kind: 'leave' })
})

it.each(['source', 'core'] as const)('%s 重置后旧排队位置不能重新激活预测', async (action) => {
  const { progress, frame, onThumbnailPreview, sources, ctx } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 20 }))
  if (action === 'source')
    sources.value = []
  else
    ctx.playerCore.value = undefined
  await Promise.resolve()
  onThumbnailPreview.mockClear()
  frame()
  expect(onThumbnailPreview).not.toHaveBeenCalled()
})

it('松手使用原始光标位置更新预测，不把实际帧时间校正作为光标移动', async () => {
  const { progress, onThumbnailPreview, seek } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  onThumbnailPreview.mockClear()
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
  progress.setThumbnailRef({ getCurrentFrameTime: () => 25 })
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 80 }))
  expect(progress.dragProgress.value).toBe(25)
  expect(onThumbnailPreview.mock.calls.map(([preview]) => preview).filter(preview => preview.kind === 'observe').map(preview => preview.time)).toEqual([30, 80])
  await vi.waitFor(() => expect(seek).toHaveBeenCalledWith(25))
})

it('松手后保持交接状态，跳转完成并经过绘制帧后再交回视频', async () => {
  const { progress, seek, frame, getRenderElement } = mountProgress()
  getRenderElement.mockReturnValue(document.createElement('canvas'))
  let finishSeek!: (result: SeekResult) => void
  seek.mockReturnValueOnce(new Promise(resolve => finishSeek = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  expect(progress.isDragging.value).toBe(false)
  expect(progress.isSeeking.value).toBe(true)
  expect(progress.dragProgress.value).toBe(60)
  await vi.waitFor(() => expect(seek).toHaveBeenCalledOnce())
  frame()
  expect(progress.isSeeking.value).toBe(true)
  finishSeek('completed')
  await vi.waitFor(() => expect(getRenderElement).toHaveBeenCalledOnce())
  frame()
  expect(progress.isSeeking.value).toBe(true)
  frame()
  await vi.waitFor(() => expect(progress.isSeeking.value).toBe(false))
})

it('先冻结画面再请求暂停，防止暂停的未磨皮帧覆盖当前画面', () => {
  const { ctx, progress, pause } = mountProgress()
  const holdSeekPresentation = vi.fn()
  ctx.holdSeekPresentation = holdSeekPresentation

  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  expect(pause).toHaveBeenCalledOnce()
  expect(holdSeekPresentation).toHaveBeenCalledBefore(pause)
})

it.each([false, true])('按下立即暂停，松开恢复原播放状态（原暂停：%s）', async (paused) => {
  const { progress, pause, play, seek, prepareSeek } = mountProgress(paused)
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  expect(pause).toHaveBeenCalledOnce()
  expect(seek).not.toHaveBeenCalled()
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 50 }))
  await vi.waitFor(() => expect(seek).toHaveBeenCalledWith(50))
  expect(play).toHaveBeenCalledTimes(paused ? 0 : 1)
  expect(prepareSeek).toHaveBeenCalledExactlyOnceWith(50, !paused)
})

it('取消触屏拖动时恢复播放且不跳转，其他指针不能结束拖动', async () => {
  const { progress, seek, play } = mountProgress()
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 8, clientX: 60 }))
  expect(progress.isDragging.value).toBe(true)
  document.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'touch', pointerId: 7 }))
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
  expect(progress.isDragging.value).toBe(false)
  expect(seek).not.toHaveBeenCalled()
})

it('非左键按下不触发拖动或暂停', () => {
  const { progress, pause } = mountProgress()
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, button: 2, clientX: 10 }))
  expect(progress.isDragging.value).toBe(false)
  expect(pause).not.toHaveBeenCalled()
})

it('快速松开时等待暂停完成再跳转和恢复播放', async () => {
  const { progress, pause, seek, play } = mountProgress()
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  progress.handleBarWrapperPointerLeave()
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  expect(progress.isDragging.value).toBe(false)
  expect(seek).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  finishPause()
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
  expect(seek).toHaveBeenCalledWith(60)
})

it('连续两次快速拖动等待先前暂停结束，只提交最后一次位置', async () => {
  const { progress, pause, seek, play } = mountProgress()
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 30 }))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 40 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  await Promise.resolve()
  await Promise.resolve()
  expect(seek).not.toHaveBeenCalled()
  finishPause()
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
  expect(seek).toHaveBeenCalledExactlyOnceWith(60)
})

it('跳转失败后仍恢复拖动前的播放状态', async () => {
  const { progress, seek, play } = mountProgress()
  seek.mockRejectedValueOnce(new Error('跳转失败'))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
})

it('松开时立即提交恢复意图，跳转完成后不覆盖用户后续的暂停', async () => {
  const { progress, seek, play, pause } = mountProgress()
  let finishSeek!: (result: SeekResult) => void
  seek.mockReturnValueOnce(new Promise(resolve => finishSeek = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  await vi.waitFor(() => expect(seek).toHaveBeenCalledOnce())
  expect(play).toHaveBeenCalledOnce()
  await pause()
  play.mockClear()
  finishSeek('completed')
  await Promise.resolve()
  await Promise.resolve()
  expect(play).not.toHaveBeenCalled()
})

it.each(['unmount', 'core'] as const)('暂停尚未完成时 %s 不再提交旧拖动', async (action) => {
  const { progress, pause, seek, play, ctx } = mountProgress()
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  if (action === 'unmount')
    app.unmount()
  else
    ctx.playerCore.value = undefined
  finishPause()
  await Promise.resolve()
  await Promise.resolve()
  expect(seek).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
})

it('拖动事件按帧合并，松开后不再执行排队更新', async () => {
  const { progress, callbacks, rect, seek, frame } = mountProgress()
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  rect.mockClear()
  for (let x = 20; x <= 30; x++)
    document.dispatchEvent(new PointerEvent('pointermove', { clientX: x }))
  expect(rect).not.toHaveBeenCalled()
  expect(callbacks.size).toBe(1)
  frame()
  expect(progress.previewTime.value).toBe(30)
  expect(rect).toHaveBeenCalledOnce()
  document.dispatchEvent(new PointerEvent('pointermove', { clientX: 40 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 50 }))
  await vi.waitFor(() => expect(seek).toHaveBeenCalledWith(50))
  expect(callbacks.size).toBe(0)
})

it('悬停移动按帧使用最新位置，停下后仍显示最后一个事件的位置', () => {
  const { progress, callbacks, rect, frame } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  rect.mockClear()
  for (let x = 20; x <= 30; x++)
    progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: x }))
  expect(rect).not.toHaveBeenCalled()
  expect(callbacks.size).toBe(1)
  frame()
  expect(progress.previewTime.value).toBe(30)
  expect(progress.previewProgress.value).toBe(30)
  expect(rect).toHaveBeenCalledOnce()
  expect(callbacks.size).toBe(0)
})

it.each(['leave', 'unmount'] as const)('%s 取消悬停的待绘制更新', (action) => {
  const { progress, callbacks, frame } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 30 }))
  expect(callbacks.size).toBe(1)
  if (action === 'leave')
    progress.handleBarWrapperPointerLeave()
  else
    app.unmount()
  expect(callbacks.size).toBe(0)
  frame()
  expect(progress.previewTime.value).toBe(0)
})

it('悬停切换到拖动时取消旧位置，离开进度条后仍跟随拖动', () => {
  const { progress, callbacks, frame } = mountProgress()
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 20 }))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 30 }))
  expect(callbacks.size).toBe(0)
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 40 }))
  document.dispatchEvent(new PointerEvent('pointermove', { clientX: 40 }))
  progress.handleBarWrapperPointerLeave()
  expect(callbacks.size).toBe(1)
  frame()
  expect(progress.dragProgress.value).toBe(40)
  expect(progress.previewTime.value).toBe(40)
})

it('初始化时无预览回调，后续启用后切换视频源仍取消排队帧并通知离开', () => {
  const { progress, callbacks, frame, onThumbnailPreview, sources, rootProps } = mountProgress(false, false)
  rootProps.onThumbnailPreview = onThumbnailPreview
  progress.handleBarWrapperPointerEnter(new PointerEvent('pointerenter'))
  progress.handleBarWrapperPointerMove(new PointerEvent('pointermove', { clientX: 25 }))
  expect(callbacks.size).toBe(1)
  onThumbnailPreview.mockClear()

  sources.value = []
  expect(callbacks.size).toBe(0)
  expect(onThumbnailPreview).toHaveBeenCalledExactlyOnceWith({ kind: 'leave' })
  onThumbnailPreview.mockClear()
  frame()
  expect(onThumbnailPreview).not.toHaveBeenCalled()
})

it('跳转被取消时结束等待，无需等待下一次画面呈现', async () => {
  const { progress, seek, callbacks, getRenderElement } = mountProgress()
  getRenderElement.mockReturnValue(document.createElement('canvas'))
  seek.mockResolvedValueOnce('cancelled')
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  await vi.waitFor(() => expect(progress.isSeeking.value).toBe(false))
  expect(seek).toHaveBeenCalledOnce()
  expect(callbacks.size).toBe(0)
})

it('松手时同步交给会话观察最终目标，不等临时暂停，也不提前操作内核', async () => {
  const { progress, prepareSeek, pause, seek, play } = mountProgress()
  const pending = new AbortController()
  prepareSeek.mockReturnValueOnce(pending)
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  expect(prepareSeek).not.toHaveBeenCalled()
  progress.setThumbnailRef({ getCurrentFrameTime: () => 59 })
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  expect(prepareSeek).toHaveBeenCalledExactlyOnceWith(59, true)
  expect(seek).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  app.unmount()
  expect(pending.signal.aborted).toBe(true)
  finishPause()
  await Promise.resolve()
  expect(play).not.toHaveBeenCalled()
})

it.each(['resolve', 'reject'] as const)('已撤销的松手请求不会因临时暂停迟到的 %s 重放', async (result) => {
  const { progress, prepareSeek, pause, seek, play } = mountProgress()
  const pending = new AbortController()
  prepareSeek.mockReturnValueOnce(pending)
  let finish!: () => void
  pause.mockReturnValueOnce(new Promise((resolve, reject) => {
    finish = result === 'resolve' ? resolve : () => reject(new Error('旧暂停'))
  }))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 60 }))
  pending.abort()
  expect(progress.isSeeking.value).toBe(false)
  finish()
  await new Promise(resolve => setImmediate(resolve))
  expect(seek).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
})

it.each([true, false])('等待临时暂停时改变播放意图，重拖仍只提交最后目标（原暂停：%s）', async (paused) => {
  const { progress, pause, seek, play, ctx, prepareSeek } = mountProgress(paused)
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  for (const clientX of [40, 60]) {
    progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
    document.dispatchEvent(new PointerEvent('pointerup', { clientX }))
    Object.assign(ctx.playerCore.value!, { paused: !paused })
  }
  expect(prepareSeek).toHaveBeenLastCalledWith(60, paused)
  expect(seek).not.toHaveBeenCalled()
  finishPause()
  await vi.waitFor(() => expect(seek).toHaveBeenCalledExactlyOnceWith(60))
  expect(play).toHaveBeenCalledTimes(paused ? 1 : 0)
})

it.each([true, false])('等待临时暂停时点击播放或暂停不丢目标（原暂停：%s）', async (paused) => {
  const { progress, pause, seek, play, ctx } = mountProgress(paused)
  let finishPause!: () => void
  pause.mockReturnValueOnce(new Promise(resolve => finishPause = resolve))
  progress.handleBarWrapperPointerDown(new PointerEvent('pointerdown', { isPrimary: true, clientX: 10 }))
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 50 }))
  Object.assign(ctx.playerCore.value!, { paused: !paused })
  finishPause()
  await vi.waitFor(() => expect(seek).toHaveBeenCalledExactlyOnceWith(50))
  expect(play).toHaveBeenCalledTimes(paused ? 1 : 0)
})
