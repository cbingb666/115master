// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { ThumbnailFrame, ThumbnailRequest } from '../../../types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import Thumbnail from '../index.vue'

let app: ReturnType<typeof createApp> | undefined
const drawImage = vi.fn()
const clearRect = vi.fn()
const arc = vi.fn()
let reducedMotion = false
let motionChanged: ((event: MediaQueryListEvent) => void) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  reducedMotion = false
  motionChanged = undefined
  vi.stubGlobal('matchMedia', () => ({
    get matches() { return reducedMotion },
    addEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => motionChanged = listener,
    removeEventListener: () => {},
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, clearRect, arc, beginPath: vi.fn(), stroke: vi.fn() } as unknown as CanvasRenderingContext2D)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
})

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function frame(time: number): NonNullable<ThumbnailFrame> {
  return { img: { width: 320, height: 180 } as ImageBitmap, seekTime: time, seekBlurTime: time, frameTime: time, consumedTime: 0 }
}

function mount(onThumbnailRequest: ThumbnailRequest) {
  const props = reactive({ visible: false, position: 0, time: 0, progressBarWidth: 1000 })
  const sources = shallowRef([])
  const host = document.createElement('div')
  document.body.append(host)
  const track = document.createElement('div')
  host.append(track)
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1064, 600))
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(32, 500, 1000, 24))
  app = createApp({ render: () => h(Thumbnail, props) })
  app.provide(PlayerSymbol, { refs: { rootRef: shallowRef(host) }, progressBar: { progressBarWrapperRef: shallowRef(track) }, rootProps: { onThumbnailRequest }, source: { list: sources } } as unknown as PlayerContext)
  app.mount(track)
  async function hover(time: number) {
    Object.assign(props, { visible: true, position: time, time })
    await nextTick()
    await Promise.resolve()
    await nextTick()
  }
  return { props, host, hover, sources }
}

it('连续移动到未缓存位置时保持同一加载反馈，命中缓存后立即结束反馈', async () => {
  let resolveCache!: (value: ThumbnailFrame) => void
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(undefined)
  const { hover, host, props } = mount(request)
  await hover(10)
  const loading = host.querySelector('[role="status"]')
  expect(loading?.getAttribute('aria-label')).toBe('预览加载中')

  request.mockImplementationOnce(() => new Promise(resolve => resolveCache = resolve))
  await hover(20)
  expect(host.querySelector('[role="status"]')).toBe(loading)
  resolveCache(undefined)
  await nextTick()
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBe(loading)

  request.mockResolvedValue(frame(30))
  await hover(30)
  expect(host.querySelector('[role="status"]')).toBeNull()

  request.mockResolvedValue(undefined)
  await hover(40)
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('预览加载中')
  props.visible = false
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('缩略图生成完成后关闭加载指示', async () => {
  let resolveFrame!: (value: ThumbnailFrame) => void
  const request: ThumbnailRequest = ({ type, isLast }) => {
    if (type === 'Must' && isLast)
      return new Promise(resolve => resolveFrame = resolve)
    return Promise.resolve(undefined)
  }
  const { hover, host } = mount(request)
  await hover(10)
  await vi.advanceTimersByTimeAsync(60)
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('预览加载中')
  resolveFrame(frame(10))
  await nextTick()
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('在现有缩略图画布中持续绘制加载圆环，后续帧只清理圆环所在区域', async () => {
  const { hover, host } = mount(async () => undefined)
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelectorAll('canvas')).toHaveLength(1)
  expect(arc).toHaveBeenCalled()
  const firstAngle = arc.mock.calls[arc.mock.calls.length - 1]![3]
  clearRect.mockClear()
  arc.mockClear()
  await vi.advanceTimersByTimeAsync(32)
  expect(arc).toHaveBeenCalled()
  expect(arc.mock.calls[arc.mock.calls.length - 1]![3]).not.toBe(firstAngle)
  const canvas = host.querySelector('canvas')!
  for (const [, , width, height] of clearRect.mock.calls)
    expect(width * height).toBeLessThan(canvas.width * canvas.height)
  expect(drawImage).not.toHaveBeenCalled()
})

it.each(['leave', 'image', 'error', 'source', 'unmount'] as const)('%s 后停止圆环绘制', async (action) => {
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(undefined)
  const { hover, props, sources } = mount(request)
  await hover(10)
  await vi.advanceTimersByTimeAsync(32)
  expect(arc).toHaveBeenCalled()
  if (action === 'leave') {
    props.visible = false
  }
  else if (action === 'image') {
    request.mockResolvedValue(frame(20))
    await hover(20)
  }
  else if (action === 'error') {
    request.mockRejectedValue(new Error('预览加载失败'))
    await hover(20)
  }
  else if (action === 'source') {
    sources.value = []
  }
  else {
    app?.unmount()
    app = undefined
  }
  await nextTick()
  await vi.advanceTimersByTimeAsync(32)
  const count = arc.mock.calls.length
  await vi.advanceTimersByTimeAsync(100)
  expect(arc).toHaveBeenCalledTimes(count)
  if (action === 'image')
    expect(drawImage).toHaveBeenCalled()
})

it('减弱动态效果时绘制静态圆环，恢复偏好后继续旋转', async () => {
  reducedMotion = true
  const { hover } = mount(async () => undefined)
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(arc).toHaveBeenCalled()
  const count = arc.mock.calls.length
  await vi.advanceTimersByTimeAsync(100)
  expect(arc).toHaveBeenCalledTimes(count)
  reducedMotion = false
  motionChanged?.({ matches: false } as MediaQueryListEvent)
  await nextTick()
  await vi.advanceTimersByTimeAsync(32)
  expect(arc.mock.calls.length).toBeGreaterThan(count)
})

it('往返移动后只为最后一次停留生成预览', async () => {
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(undefined)
  const { hover } = mount(request)
  await hover(10)
  await vi.advanceTimersByTimeAsync(20)
  await hover(20)
  await vi.advanceTimersByTimeAsync(20)
  await hover(10)
  await vi.advanceTimersByTimeAsync(15)
  expect(request.mock.calls.filter(([options]) => options.isLast)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(40)
  expect(request.mock.calls.filter(([options]) => options.type === 'Must' && options.isLast)).toHaveLength(1)
})

it('离开后取消生成，迟到的缓存结果不能覆盖新的预览', async () => {
  let resolveOld!: (value: ThumbnailFrame) => void
  const request = vi.fn<ThumbnailRequest>().mockImplementationOnce(() => new Promise(resolve => resolveOld = resolve)).mockResolvedValue(frame(20))
  const { hover, props, host } = mount(request)
  await hover(10)
  const signal = request.mock.calls[0]![0].signal
  props.visible = false
  await nextTick()
  expect(signal?.aborted).toBe(true)
  await hover(20)
  resolveOld(frame(10))
  await nextTick()
  await nextTick()
  expect(host.textContent).toContain('00:20')
  expect(host.textContent).not.toContain('00:10')
})

it('收起时保留最后的画面和时间，立即取消请求且不再绘制', async () => {
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(frame(20))
  const { hover, props, host } = mount(request)
  await hover(20)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledOnce()
  clearRect.mockClear()
  const count = request.mock.calls.length
  const signal = request.mock.calls[0]![0].signal

  Object.assign(props, { visible: false, position: 0, time: 0 })
  await nextTick()
  await vi.advanceTimersByTimeAsync(300)
  expect(signal?.aborted).toBe(true)
  expect(host.textContent).toContain('00:20')
  expect(clearRect).not.toHaveBeenCalled()
  expect(drawImage).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledTimes(count)
})

it('在起点显示、收起后原地重新显示都能绘制预览', async () => {
  const { hover, props } = mount(async () => frame(0))
  await hover(0)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledOnce()
  props.visible = false
  await nextTick()
  await hover(0)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledTimes(2)
})

it('重新显示同一缓存画面时复用画布，不重复绘制', async () => {
  const cached = frame(20)
  const { hover, props } = mount(async () => cached)
  await hover(20)
  await vi.advanceTimersByTimeAsync(16)
  props.visible = false
  await nextTick()
  await hover(20)
  await vi.advanceTimersByTimeAsync(300)
  expect(drawImage).toHaveBeenCalledOnce()
})
