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
it('拖动事件按帧合并，松开后不再执行排队更新', () => {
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
  progress.handleBarWrapperMouseDown(new MouseEvent('mousedown', { clientX: 10 }))
  rect.mockClear()
  for (let x = 20; x <= 30; x++)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: x }))
  expect(rect).not.toHaveBeenCalled()
  expect(callbacks.size).toBe(1)
  const callback = [...callbacks.values()][0]!
  callbacks.clear()
  callback(16)
  expect(progress.previewTime.value).toBe(30)
  expect(rect).toHaveBeenCalledOnce()
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40 }))
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 50 }))
  expect(seek).toHaveBeenCalledWith(50)
  expect(callbacks.size).toBe(0)
})
