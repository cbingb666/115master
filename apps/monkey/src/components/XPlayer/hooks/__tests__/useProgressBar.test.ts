// @vitest-environment jsdom
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, shallowRef } from 'vue'
import { useProgressBar } from '../useProgressBar'

let app: ReturnType<typeof createApp>
afterEach(() => {
  app?.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function mountProgress() {
  const callbacks = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callbacks.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => callbacks.delete(key))
  const seek = vi.fn()
  const ctx = { playerCore: shallowRef({ duration: 100, currentTime: 0, seek }), controls: { setDragging: vi.fn(), setDisabledHideOnMouseLeave: vi.fn() } } as unknown as PlayerContext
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
  return { progress, callbacks, rect, seek, frame }
}

it('拖动事件按帧合并，松开后不再执行排队更新', () => {
  const { progress, callbacks, rect, seek, frame } = mountProgress()
  progress.handleBarWrapperMouseDown(new MouseEvent('mousedown', { clientX: 10 }))
  rect.mockClear()
  for (let x = 20; x <= 30; x++)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: x }))
  expect(rect).not.toHaveBeenCalled()
  expect(callbacks.size).toBe(1)
  frame()
  expect(progress.previewTime.value).toBe(30)
  expect(rect).toHaveBeenCalledOnce()
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40 }))
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 50 }))
  expect(seek).toHaveBeenCalledWith(50)
  expect(callbacks.size).toBe(0)
})

it('悬停移动按帧使用最新位置，停下后仍显示最后一个事件的位置', () => {
  const { progress, callbacks, rect, frame } = mountProgress()
  progress.handleBarWrapperMouseEnter()
  rect.mockClear()
  for (let x = 20; x <= 30; x++)
    progress.handleBarWrapperMouseMove(new MouseEvent('mousemove', { clientX: x }))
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
  progress.handleBarWrapperMouseEnter()
  progress.handleBarWrapperMouseMove(new MouseEvent('mousemove', { clientX: 30 }))
  expect(callbacks.size).toBe(1)
  if (action === 'leave')
    progress.handleBarWrapperMouseLeave()
  else
    app.unmount()
  expect(callbacks.size).toBe(0)
  frame()
  expect(progress.previewTime.value).toBe(0)
})

it('悬停切换到拖动时取消旧位置，离开进度条后仍跟随拖动', () => {
  const { progress, callbacks, frame } = mountProgress()
  progress.handleBarWrapperMouseEnter()
  progress.handleBarWrapperMouseMove(new MouseEvent('mousemove', { clientX: 20 }))
  progress.handleBarWrapperMouseDown(new MouseEvent('mousedown', { clientX: 30 }))
  expect(callbacks.size).toBe(0)
  progress.handleBarWrapperMouseMove(new MouseEvent('mousemove', { clientX: 40 }))
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40 }))
  progress.handleBarWrapperMouseLeave()
  expect(callbacks.size).toBe(1)
  frame()
  expect(progress.dragProgress.value).toBe(40)
  expect(progress.previewTime.value).toBe(40)
})
