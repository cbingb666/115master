// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle, ThumbnailFrame, ThumbnailRequest } from '../../../types'
import { setMotionPreference } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { useVideoZoom } from '../../../hooks/useVideoZoom'
import Thumbnail from '../index'
import { TimelinePreview } from '../TimelinePreview'

let app: ReturnType<typeof createApp> | undefined
const drawImage = vi.fn()
const clearRect = vi.fn()
let reducedMotion = false

beforeEach(() => {
  vi.useFakeTimers()
  reducedMotion = false
  vi.stubGlobal('matchMedia', () => ({
    get matches() { return reducedMotion },
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  setMotionPreference('standard')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, clearRect } as unknown as CanvasRenderingContext2D)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
})

afterEach(() => {
  app?.unmount()
  setMotionPreference('system')
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function frame(time: number, height = 180): NonNullable<ThumbnailFrame> {
  return { img: { width: 320, height } as ImageBitmap, seekTime: time, seekBlurTime: time, frameTime: time, consumedTime: 0 }
}

function mount(onThumbnailRequest?: ThumbnailRequest, hoverInViewport = false) {
  const props = reactive({ visible: false, position: 0, time: 0, progressBarWidth: 1000 })
  const rootProps = reactive<{ onThumbnailRequest?: ThumbnailRequest }>({ onThumbnailRequest })
  const sources = shallowRef([])
  const isDragging = shallowRef(false)
  const isSeeking = shallowRef(false)
  const previewRevision = shallowRef(0)
  const renderSource = vi.fn((img: ImageBitmap) => img as CanvasImageSource)
  const subtitles = { current: shallowRef<Subtitle | null>(null), delay: shallowRef(0) }
  const transform = {
    geometry: shallowRef<PlayerContext['transform']['geometry']['value']>(null),
    rotate: shallowRef(0),
    flipX: shallowRef(false),
    flipY: shallowRef(false),
  }
  const zoom = useVideoZoom(transform.geometry)
  const pictureInPicture = { isPip: shallowRef(false) }
  const thumbnail = shallowRef<{ getCurrentFrameTime: () => number | null }>()
  const host = document.createElement('div')
  document.body.append(host)
  const previewHost = document.createElement('div')
  previewHost.dataset.appPlayerScrubPreviewHost = ''
  host.append(previewHost)
  const track = document.createElement('div')
  host.append(track)
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1064, 600))
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(32, 500, 1000, 24))
  const progressBar = {
    progressBarWrapperRef: shallowRef<HTMLElement | null>(track),
    isDragging: computed(() => isDragging.value),
    isSeeking,
  }
  app = createApp({
    render: () => hoverInViewport
      ? h(TimelinePreview, { ...props, ref: thumbnail, progressBar, previewHost, hoverInViewport, request: onThumbnailRequest })
      : h(Thumbnail, { ...props, ref: thumbnail }),
  })
  app.provide(PlayerSymbol, {
    refs: { rootRef: shallowRef(host) },
    progressBar,
    rootProps,
    subtitles,
    source: { list: sources },
    videoColor: { preview: { revision: previewRevision, renderSource } },
    transform,
    zoom,
    pictureInPicture,
  } as unknown as PlayerContext)
  app.mount(track)
  async function hover(time: number) {
    Object.assign(props, { visible: true, position: time, time })
    await nextTick()
    await Promise.resolve()
    await nextTick()
  }
  return { props, rootProps, host, hover, sources, subtitles, isDragging, isSeeking, thumbnail, previewRevision, renderSource, transform, zoom, pictureInPicture }
}

it('悬停、拖动和跳转交接都沿用当前画面的裁切、旋转和翻转', async () => {
  const cached = frame(10, 240)
  const { hover, host, isDragging, isSeeking, transform, zoom, pictureInPicture } = mount(async () => cached)
  transform.geometry.value = { viewportWidth: 800, viewportHeight: 600, fittedWidth: 450, fittedHeight: 600, rotationScale: 0.75 }
  transform.rotate.value = 90
  transform.flipX.value = true
  zoom.adjust({ wheelPixels: -Math.log(2) / 0.002, anchor: { x: 40, y: -150 } })
  vi.advanceTimersByTime(300)

  function expectCrop(canvas: HTMLCanvasElement | null) {
    expect(canvas?.style).toMatchObject({
      position: 'absolute',
      left: '45%',
      top: '75%',
      width: '75%',
      height: '75%',
      transform: 'translate(-50%, -50%) rotate(90deg) scale(-2, 2)',
    })
  }

  await hover(10)
  const hoverCanvas = host.querySelector<HTMLCanvasElement>('[data-app-player-thumbnail] canvas')
  expectCrop(hoverCanvas)
  expect(hoverCanvas?.parentElement?.style).toMatchObject({ width: '187.5px', height: '140.625px' })
  expect(drawImage).toHaveBeenLastCalledWith(cached.img, 0, 0, 250, 140)

  isDragging.value = true
  await nextTick()
  const dragCanvas = host.querySelector<HTMLCanvasElement>('[data-app-player-scrub-preview] canvas')
  expectCrop(dragCanvas)
  expect(drawImage).toHaveBeenLastCalledWith(cached.img, 0, 0, 320, 240)

  isSeeking.value = true
  isDragging.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview] canvas')).toBe(dragCanvas)
  expectCrop(dragCanvas)
  expectCrop(hoverCanvas)

  pictureInPicture.isPip.value = true
  await nextTick()
  expect(hoverCanvas?.style.transform).toBe('')
  expect(dragCanvas?.style.transform).toBe('')
})

it.each([false, true])('新图尚未就绪时，画面时间与松手目标仍保留已绘制帧，就绪后当帧立即绘制（拖动：%s）', async (dragging) => {
  const release = vi.fn()
  const retained = { ...frame(10), retain: vi.fn(() => release) }
  const latest = frame(20)
  let resolveLatest!: (value: ThumbnailFrame) => void
  const { hover, host, isDragging, thumbnail } = mount(async ({ time }) => time === 10 ? retained : new Promise(resolve => resolveLatest = resolve))
  isDragging.value = dragging
  await hover(10)
  drawImage.mockClear()

  await hover(20)
  expect(drawImage).not.toHaveBeenCalled()
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:10')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)
  expect(release).not.toHaveBeenCalled()

  resolveLatest(latest)
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await nextTick()
  expect(drawImage.mock.calls[drawImage.mock.calls.length - 1]?.[0]).toBe(latest.img)
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:20')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(20)
  expect(release).toHaveBeenCalledOnce()
})

it('快速连续拖动命中缓存时当帧同步绘制最新视频帧，不滞后到下一动画帧', async () => {
  const frames = new Map([
    [10, frame(10)],
    [20, frame(20)],
    [30, frame(30)],
  ])
  const { hover, host, isDragging, thumbnail } = mount(async ({ time }) => frames.get(time))
  isDragging.value = true

  for (const [time, expected] of frames) {
    drawImage.mockClear()
    await hover(time)
    expect(drawImage).toHaveBeenCalledOnce()
    expect(drawImage.mock.calls[0]?.[0]).toBe(expected.img)
    expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain(`00:${time}`)
    expect(thumbnail.value?.getCurrentFrameTime()).toBe(time)
  }
})

it('已显示悬停图后按下并立即松手，沿用用户已见的帧时间与画面', async () => {
  const retained = frame(9.9)
  const latest = frame(19.9)
  let resolveLatest!: (value: ThumbnailFrame) => void
  const { hover, host, props, isDragging, isSeeking, thumbnail } = mount(async ({ time }) => time === 10 || time === 9.9 ? retained : new Promise(resolve => resolveLatest = resolve))
  await hover(10)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)

  isDragging.value = true
  await hover(20)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)
  isDragging.value = false
  isSeeking.value = true
  props.time = 9.9
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview] canvas')).not.toBeNull()
  expect(drawImage).toHaveBeenCalledWith(retained.img, 0, 0, 320, 180)
  drawImage.mockClear()
  resolveLatest(latest)
  await nextTick()
  await nextTick()
  expect(drawImage.mock.calls.some(([img]) => img === latest.img)).toBe(false)
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:09')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)
})

it('新图到达前松手交接时保留已显示的画面，不显示迟到的新图', async () => {
  const retained = frame(10)
  const latest = frame(20)
  let resolveLatest!: (value: ThumbnailFrame) => void
  const { hover, host, props, isDragging, isSeeking, thumbnail } = mount(async ({ time }) => time === 10 ? retained : new Promise(resolve => resolveLatest = resolve))
  isDragging.value = true
  await hover(10)
  await hover(20)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)

  isSeeking.value = true
  isDragging.value = false
  props.time = 10
  await nextTick()
  drawImage.mockClear()
  resolveLatest(latest)
  await nextTick()
  await nextTick()
  expect(drawImage.mock.calls.some(([img]) => img === latest.img)).toBe(false)
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:10')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)
})

it('松手对齐实际帧时间后立即复用画面，同时恢复前景预览与显示视频区交接提示', async () => {
  const releaseFrame = frame(9.9)
  const request = vi.fn<ThumbnailRequest>().mockResolvedValueOnce(frame(2)).mockResolvedValueOnce(releaseFrame).mockResolvedValue(undefined)
  const { hover, host, isDragging, isSeeking, props, thumbnail } = mount(request)
  await hover(2)
  isDragging.value = true
  await hover(10)
  const videoCanvas = host.querySelector<HTMLCanvasElement>('[data-app-player-scrub-preview] canvas')!
  const hoverCanvas = host.querySelector<HTMLCanvasElement>('[data-app-player-thumbnail] canvas')!
  expect(hoverCanvas.parentElement?.parentElement?.style.display).toBe('none')
  drawImage.mockClear()
  request.mockClear()

  isSeeking.value = true
  isDragging.value = false
  props.time = 9.9
  await nextTick()

  expect(hoverCanvas.parentElement?.parentElement?.style.display).toBe('')
  expect(hoverCanvas.style.display).toBe('')
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(releaseFrame.img, expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)
  expect(videoCanvas.style.display).toBe('')
  expect(host.querySelector('[data-app-player-scrub-preview] [role="status"]')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(60)
  expect(request).not.toHaveBeenCalled()

  isSeeking.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(hoverCanvas.parentElement?.parentElement?.style.display).toBe('')
})

it('交接期间悬停到新位置后再次按下拖动，沿用当前悬停帧而不回退到旧交接帧', async () => {
  const firstFrame = frame(10)
  const secondFrame = frame(30)
  let resolveNext!: (value: ThumbnailFrame) => void
  const { hover, host, isDragging, isSeeking, thumbnail } = mount(async ({ time }) => {
    if (time === 10)
      return firstFrame
    if (time === 30)
      return secondFrame
    return new Promise(resolve => resolveNext = resolve)
  })
  isDragging.value = true
  await hover(10)
  isSeeking.value = true
  isDragging.value = false
  await nextTick()

  await hover(30)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(30)

  isSeeking.value = false
  isDragging.value = true
  await hover(40)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(30)
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:30')
  resolveNext(frame(40))
})

it('交接期间悬停到未加载位置后再次按下拖动，不继承上一次交接帧作为跳转目标', async () => {
  const firstFrame = frame(10)
  const { hover, isDragging, isSeeking, thumbnail } = mount(async ({ time, type }) => {
    if (time === 10)
      return firstFrame
    if (type === 'Cache')
      return undefined
    return new Promise(() => {})
  })
  isDragging.value = true
  await hover(10)
  isSeeking.value = true
  isDragging.value = false
  await nextTick()

  await hover(30)
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()

  isSeeking.value = false
  isDragging.value = true
  await nextTick()
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()
})

it('拖到未缓存位置后松手对齐交接帧时间，前景直接复用交接帧而不重新加载', async () => {
  const retained = frame(9.9)
  const request = vi.fn<ThumbnailRequest>(async ({ time, type }) => {
    if (time === 10)
      return retained
    if (type === 'Cache')
      return undefined
    return new Promise(() => {})
  })
  const { hover, host, props, isDragging, isSeeking, thumbnail } = mount(request)
  isDragging.value = true
  await hover(10)
  await hover(20)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)
  drawImage.mockClear()
  request.mockClear()

  isSeeking.value = true
  isDragging.value = false
  props.time = 9.9
  await nextTick()

  const hoverBox = host.querySelector('[data-app-player-thumbnail]')!
  const hoverCanvas = hoverBox.querySelector<HTMLCanvasElement>('canvas')!
  expect(hoverCanvas.parentElement?.parentElement?.style.display).toBe('')
  expect(hoverCanvas.style.display).toBe('')
  expect(hoverBox.querySelector('[role="status"]')).toBeNull()
  expect(drawImage).toHaveBeenCalledWith(retained.img, 0, 0, 320, 180)
  expect(hoverCanvas).toMatchObject({ width: 250, height: 140 })
  expect(drawImage).toHaveBeenLastCalledWith(retained.img, 0.5, 0, 249, 140)
  expect(drawImage).toHaveBeenCalledTimes(2)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(9.9)
  await vi.advanceTimersByTimeAsync(60)
  expect(request).not.toHaveBeenCalled()
})

it.each(['empty', 'error'] as const)('拖动显示预览后移到新位置返回 %s，清除旧帧使松手回退指针位置且不保留旧交接图', async (result) => {
  const firstFrame = frame(10)
  let finish!: () => void
  const { hover, host, isDragging, isSeeking, thumbnail } = mount(async ({ time, type }) => {
    if (time === 10)
      return firstFrame
    if (type === 'Cache')
      return undefined
    return new Promise((resolve, reject) => {
      finish = () => result === 'error' ? reject(new Error('预览失败')) : resolve(undefined)
    })
  })
  isDragging.value = true
  await hover(10)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)

  await hover(90)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)
  finish()
  await vi.advanceTimersByTimeAsync(16)

  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()
  isSeeking.value = true
  isDragging.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
})

it('拖动加载新位置时显示黑幕和唯一加载动画，保留时间、字幕和松手目标', async () => {
  const retained = frame(10.1)
  const latest = frame(19.9)
  let resolveLatest!: (value: ThumbnailFrame) => void
  const request: ThumbnailRequest = async ({ time, type }) => {
    if (time === 10)
      return retained
    if (type === 'Cache')
      return undefined
    return new Promise(resolve => resolveLatest = resolve)
  }
  const { hover, host, subtitles, isDragging, thumbnail } = mount(request)
  subtitles.current.value = { id: 'sample', label: '示例', kind: 'subtitles', srclang: 'zh', format: 'srt', raw: subtitleRaw('1\n00:00:10,000 --> 00:00:11,000\n保留画面字幕\n\n2\n00:00:19,000 --> 00:00:20,000\n新画面字幕') }
  isDragging.value = true
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledWith(retained.img, 0, 0, 320, 180)

  drawImage.mockClear()
  await hover(20)
  await vi.advanceTimersByTimeAsync(16)
  const preview = host.querySelector('[data-app-player-scrub-preview]')!
  expect(preview.querySelector('canvas')?.style.display).toBe('none')
  const loading = host.querySelectorAll('[role="status"]:not([aria-hidden="true"])')
  expect(loading).toHaveLength(1)
  expect(loading[0]?.getAttribute('aria-label')).toBe('预览加载中')
  expect(drawImage).not.toHaveBeenCalled()
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:10')
  expect(host.textContent).toContain('保留画面字幕')
  expect(host.textContent).not.toContain('新画面字幕')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10.1)

  resolveLatest(latest)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledWith(latest.img, 0, 0, 320, 180)
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:19')
  expect(host.textContent).toContain('新画面字幕')
  expect(host.textContent).not.toContain('保留画面字幕')
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(19.9)
})

it('连续拖动时立即申请最新位置，旧请求迟到的画面和错误不能覆盖最新预览', async () => {
  const pending = new Map<number, { signal?: AbortSignal, resolve: (value: ThumbnailFrame) => void, reject: (error: Error) => void }>()
  const request = vi.fn<ThumbnailRequest>(async ({ time, type, signal }) => type === 'Cache' ? undefined : new Promise((resolve, reject) => pending.set(time, { signal, resolve, reject })))
  const { hover, host, isDragging } = mount(request)
  isDragging.value = true
  await hover(10)
  await hover(20)
  await hover(30)
  expect([...pending.keys()]).toEqual([10, 20, 30])
  expect(pending.get(10)!.signal?.aborted).toBe(true)
  expect(pending.get(20)!.signal?.aborted).toBe(true)
  expect(pending.get(30)!.signal?.aborted).toBe(false)
  const latest = frame(30)
  pending.get(30)!.resolve(latest)
  await vi.advanceTimersByTimeAsync(16)
  const canvas = host.querySelector<HTMLCanvasElement>('[data-app-player-scrub-preview] canvas')
  expect(canvas?.getAttribute('aria-label')).toBe('拖动预览')
  expect(drawImage).toHaveBeenCalledWith(latest.img, 0, 0, 320, 180)
  const old = frame(10)
  pending.get(10)!.resolve(old)
  pending.get(20)!.reject(new Error('旧位置预览失败'))
  await vi.advanceTimersByTimeAsync(16)
  expect(host.textContent).toContain('00:30')
  expect(host.textContent).not.toContain('旧位置预览失败')
  expect(drawImage.mock.calls.some(([img]) => img === old.img)).toBe(false)
  await hover(40)
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelector('[data-app-player-scrub-preview] canvas')).toBe(canvas)
  expect(canvas?.getAttribute('aria-label')).toBe('拖动预览')
  expect(pending.has(40)).toBe(true)
})

it.each([
  { mode: '播放页拖动', dragging: true, hoverInViewport: false },
  { mode: '卡片悬停', dragging: false, hoverInViewport: true },
  { mode: '卡片拖动', dragging: true, hoverInViewport: true },
])('$mode 等待首帧和新位置时都显示加载动画', async ({ dragging, hoverInViewport }) => {
  const pending = new Map<number, (value: ThumbnailFrame) => void>()
  const request: ThumbnailRequest = async ({ time, type }) => type === 'Cache'
    ? undefined
    : new Promise(resolve => pending.set(time, resolve))
  const { hover, host, isDragging, props, thumbnail } = mount(request, hoverInViewport)
  const preview = () => host.querySelector('[data-app-player-scrub-preview]')
  const loading = () => host.querySelectorAll('[data-app-player-scrub-preview] [role="status"][aria-label="预览加载中"]')
  isDragging.value = dragging
  await hover(10)
  expect(loading()).toHaveLength(1)
  const canvas = preview()?.querySelector('canvas')
  expect(canvas?.style.display).toBe('none')
  const first = frame(10)
  expect(pending.has(10)).toBe(true)
  pending.get(10)?.(first)
  await vi.advanceTimersByTimeAsync(0)
  expect(preview()?.querySelector('canvas')).toBe(canvas)
  expect(canvas?.style.display).toBe('')
  expect(loading()).toHaveLength(0)
  expect(drawImage).toHaveBeenLastCalledWith(first.img, 0, 0, 320, 180)

  await hover(20)
  await hover(30)
  expect([...pending.keys()]).toEqual([10, 20, 30])
  expect(preview()?.querySelector('canvas')).toBe(canvas)
  expect(canvas?.style.display).toBe('none')
  expect(loading()).toHaveLength(1)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)

  const latest = frame(30)
  pending.get(30)?.(latest)
  await vi.advanceTimersByTimeAsync(0)
  expect(canvas?.style.display).toBe('')
  expect(loading()).toHaveLength(0)
  expect(drawImage).toHaveBeenLastCalledWith(latest.img, 0, 0, 320, 180)
  pending.get(20)?.(frame(20))
  await vi.advanceTimersByTimeAsync(0)
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(30)
  expect(drawImage).toHaveBeenLastCalledWith(latest.img, 0, 0, 320, 180)

  await hover(40)
  expect(loading()).toHaveLength(1)
  isDragging.value = false
  props.visible = false
  await nextTick()
  expect(preview()).toBeNull()
  pending.get(40)?.(frame(40))
  await vi.advanceTimersByTimeAsync(0)
  expect(preview()).toBeNull()
})

it.each([
  [false, 'empty'],
  [false, 'error'],
  [true, 'empty'],
  [true, 'error'],
] as const)('卡片预览无法取到新帧时恢复视频画面（拖动：%s，结果：%s）', async (dragging, result) => {
  const first = frame(10)
  let finish: (() => void) | undefined
  const request: ThumbnailRequest = async ({ time, type }) => {
    if (time === 10)
      return first
    if (type === 'Cache')
      return undefined
    return new Promise((resolve, reject) => {
      finish = () => result === 'error' ? reject(new Error('预览不可用')) : resolve(undefined)
    })
  }
  const { hover, host, isDragging, thumbnail } = mount(request, true)
  isDragging.value = dragging
  await hover(10)
  await hover(20)
  expect(host.querySelector('[data-app-player-scrub-preview] [aria-label="预览加载中"]')).not.toBeNull()
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)
  expect(finish).toBeDefined()
  finish?.()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()
})

it('拖动命中最新位置缓存时不等待旧生成任务，也不再次申请生成', async () => {
  let resolveOld!: (value: ThumbnailFrame) => void
  const cached = frame(20)
  const request = vi.fn<ThumbnailRequest>(async ({ time, type }) => {
    if (time === 20 && type === 'Cache')
      return cached
    if (type === 'Must')
      return new Promise(resolve => resolveOld = resolve)
  })
  const { hover, host, isDragging } = mount(request)
  isDragging.value = true
  await hover(10)
  const signal = request.mock.calls.find(([options]) => options.type === 'Must')![0].signal
  await hover(20)
  await vi.advanceTimersByTimeAsync(16)
  expect(signal?.aborted).toBe(true)
  expect(drawImage).toHaveBeenCalledWith(cached.img, 0, 0, 320, 180)
  expect(request.mock.calls.filter(([options]) => options.type === 'Must')).toHaveLength(1)
  resolveOld(frame(10))
  await vi.advanceTimersByTimeAsync(16)
  expect(host.textContent).toContain('00:20')
})

it('松手离开进度条后在最后预览上叠加加载提示，视频画面交接完成才移除', async () => {
  const { hover, host, isDragging, isSeeking, props } = mount(async () => frame(10))
  isDragging.value = true
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  const canvas = host.querySelector<HTMLCanvasElement>('[data-app-player-scrub-preview] canvas')!
  const hoverBox = host.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  expect(hoverBox.style.width).toBe('max-content')
  clearRect.mockClear()
  drawImage.mockClear()
  isSeeking.value = true
  isDragging.value = false
  props.visible = false
  await nextTick()
  expect(canvas.style.display).not.toBe('none')
  expect(hoverBox.style.width).toBe('max-content')
  expect(hoverBox.querySelector('canvas')?.parentElement?.parentElement?.style.display).toBe('none')
  const loading = host.querySelectorAll('[data-app-player-scrub-preview] [role="status"]')
  expect(loading).toHaveLength(1)
  expect(loading[0]?.getAttribute('aria-label')).toBe('预览加载中')
  await vi.advanceTimersByTimeAsync(32)
  expect(clearRect).not.toHaveBeenCalled()
  expect(drawImage).not.toHaveBeenCalled()
  isSeeking.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
})

it.each(['image', 'empty', 'error'] as const)('松手交接期间悬停跟随光标，%s 请求结果独立于视频区交接帧', async (result) => {
  const release = vi.fn()
  const retained = { ...frame(10), retain: vi.fn(() => release) }
  const latest = frame(20)
  let finish!: () => void
  const request: ThumbnailRequest = async ({ time, type }) => {
    if (time === 10)
      return retained
    if (type === 'Cache')
      return undefined
    return new Promise((resolve, reject) => {
      finish = () => result === 'error' ? reject(new Error('预览不可用')) : resolve(result === 'image' ? latest : undefined)
    })
  }
  const { hover, host, subtitles, isDragging, isSeeking } = mount(request)
  subtitles.current.value = { id: 'sample', label: '示例', kind: 'subtitles', srclang: 'zh', format: 'srt', raw: subtitleRaw('1\n00:00:08,000 --> 00:00:09,000\n保留画面字幕\n\n2\n00:00:18,000 --> 00:00:19,000\n新画面字幕') }
  subtitles.delay.value = 2
  isDragging.value = true
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(drawImage).toHaveBeenCalledWith(retained.img, 0, 0, 320, 180)
  expect(host.textContent).toContain('保留画面字幕')
  isSeeking.value = true
  isDragging.value = false
  await nextTick()
  const videoCanvas = host.querySelector<HTMLCanvasElement>('[data-app-player-scrub-preview] canvas')!
  const hoverBox = host.querySelector('[data-app-player-thumbnail]')!
  const caption = hoverBox.querySelector('[data-app-player-preview-caption]')!
  const handoffLoading = host.querySelector('[data-app-player-scrub-preview] [role="status"]')
  expect(handoffLoading).not.toBeNull()
  drawImage.mockClear()
  clearRect.mockClear()

  await hover(20)
  expect(hoverBox.querySelector('[role="status"]')).not.toBeNull()
  expect(caption.textContent).toContain('00:20')
  expect(caption.textContent).toContain('新画面字幕')
  expect(videoCanvas.style.display).toBe('')
  await vi.advanceTimersByTimeAsync(50)
  finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(hoverBox.querySelector('[role="status"]')).toBeNull()
  expect(caption.textContent).toContain('00:20')
  expect(caption.textContent).toContain('新画面字幕')
  if (result === 'image')
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(latest.img, expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))
  else
    expect(drawImage).not.toHaveBeenCalled()
  if (result === 'error')
    expect(hoverBox.querySelector('[role="alert"]')?.textContent).toContain('预览不可用')
  expect(host.querySelector('[data-app-player-scrub-preview] canvas')).toBe(videoCanvas)
  expect(videoCanvas.style.display).toBe('')
  expect(host.querySelector('[data-app-player-scrub-preview] [role="status"]')).toBe(handoffLoading)
  expect(clearRect).not.toHaveBeenCalledWith(0, 0, videoCanvas.width, videoCanvas.height)
  expect(release).not.toHaveBeenCalled()

  isSeeking.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(release).toHaveBeenCalledOnce()
})

it.each(['image', 'empty', 'error'] as const)('没有保留图时，交接期间的 %s 结果不会留下空白加载画布', async (result) => {
  let finish!: () => void
  const request: ThumbnailRequest = async ({ type }) => type === 'Cache'
    ? undefined
    : new Promise((resolve, reject) => {
        finish = () => result === 'error' ? reject(new Error('预览不可用')) : resolve(result === 'image' ? frame(20) : undefined)
      })
  const { hover, host, isDragging, isSeeking } = mount(request)
  isDragging.value = true
  await hover(20)
  expect(host.querySelector('[data-app-player-scrub-preview] [role="status"]')).not.toBeNull()
  isSeeking.value = true
  isDragging.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(host.querySelector('[data-app-player-thumbnail] [role="status"]')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(60)
  finish()
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
})

it('按住进度条时在视频区域共用预览画面，松开立即移除', async () => {
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(frame(10))
  const { hover, host, isDragging } = mount(request)
  await hover(10)
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  isDragging.value = true
  await nextTick()
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelector('[data-app-player-scrub-preview] canvas')).not.toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
  isDragging.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
})

it.each(['empty', 'error'] as const)('视频预览与进度条同时加载，获取结果为 %s 时退回播放器', async (result) => {
  let finish!: () => void
  const request: ThumbnailRequest = async ({ type }) => type === 'Cache'
    ? undefined
    : new Promise((resolve, reject) => { finish = () => result === 'error' ? reject(new Error('预览不可用')) : resolve(undefined) })
  const { hover, host, isDragging } = mount(request)
  isDragging.value = true
  await hover(10)
  expect(host.querySelector('[data-app-player-scrub-preview] [aria-label="预览加载中"]')).not.toBeNull()
  finish()
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
})

it('没有缩略图来源时，悬停与拖动只显示时间和字幕，不渲染预览图、加载或错误反馈', async () => {
  const { hover, host, subtitles, isDragging, thumbnail } = mount()
  subtitles.current.value = { id: 'sample', label: '示例', kind: 'subtitles', srclang: 'zh', format: 'srt', raw: subtitleRaw('1\n00:00:09,000 --> 00:00:12,000\n仅文字预览字幕') }
  await hover(10)
  await vi.advanceTimersByTimeAsync(100)
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()
  expect(host.querySelector('[data-app-player-thumbnail] [data-theme="dark"]')).toBeNull()
  expect(host.querySelector('[aria-label="预览加载中"]')).toBeNull()
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:10')
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('仅文字预览字幕')
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()

  isDragging.value = true
  await hover(25)
  await vi.advanceTimersByTimeAsync(100)
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(host.querySelector('[aria-label="预览加载中"]')).toBeNull()
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:25')
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()
})

it('动态关闭和恢复缩略图回调时，清理旧帧与请求并在恢复后重新绘制', async () => {
  let pendingSignal: AbortSignal | undefined
  let resolvePending!: (value: ThumbnailFrame) => void
  const initialRequest = vi.fn<ThumbnailRequest>(async ({ time, type, signal }) => {
    if (time === 10)
      return frame(10)
    if (type === 'Cache')
      return undefined
    pendingSignal = signal
    return new Promise(resolve => resolvePending = resolve)
  })
  const { hover, rootProps, host, thumbnail } = mount(initialRequest)

  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).not.toBeNull()
  expect(drawImage).toHaveBeenCalledOnce()
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(10)

  await hover(20)
  await vi.advanceTimersByTimeAsync(60)
  expect(pendingSignal?.aborted).toBe(false)

  rootProps.onThumbnailRequest = undefined
  await nextTick()
  await vi.advanceTimersByTimeAsync(16)
  expect(pendingSignal?.aborted).toBe(true)
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()
  expect(host.querySelector('[aria-label="预览加载中"]')).toBeNull()
  expect(host.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(thumbnail.value?.getCurrentFrameTime()).toBeNull()
  expect(host.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('00:20')

  resolvePending(frame(20))
  await Promise.resolve()
  await nextTick()
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()

  drawImage.mockClear()
  const resumed = frame(20)
  const nextRequest = vi.fn<ThumbnailRequest>().mockResolvedValue(resumed)
  rootProps.onThumbnailRequest = nextRequest
  await nextTick()
  await Promise.resolve()
  await nextTick()
  await vi.advanceTimersByTimeAsync(60)
  expect(nextRequest).toHaveBeenCalledWith(expect.objectContaining({ time: 20 }))
  expect(host.querySelector('[data-app-player-thumbnail] canvas')).not.toBeNull()
  expect(drawImage).toHaveBeenLastCalledWith(resumed.img, expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))
  expect(thumbnail.value?.getCurrentFrameTime()).toBe(20)
})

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

it('悬停加载使用三个点，等待期间不绘制预览帧', async () => {
  const { hover, host } = mount(async ({ type }) => type === 'Cache' ? undefined : new Promise(() => {}))
  await hover(10)
  await vi.advanceTimersByTimeAsync(16)
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1)
  expect(host.querySelector('[aria-label="预览加载中"]')?.querySelectorAll('span')).toHaveLength(3)
  expect(host.querySelector('canvas')?.style.display).toBe('none')
  clearRect.mockClear()
  await vi.advanceTimersByTimeAsync(100)
  expect(drawImage).not.toHaveBeenCalled()
  expect(clearRect).not.toHaveBeenCalled()
})

it.each(['leave', 'image', 'error', 'source', 'unmount'] as const)('%s 后移除预览加载提示', async (action) => {
  const request = vi.fn<ThumbnailRequest>().mockResolvedValue(undefined)
  const { hover, host, props, sources } = mount(request)
  await hover(10)
  expect(host.querySelector('[aria-label="预览加载中"]')).not.toBeNull()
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
  expect(host.querySelector('[aria-label="预览加载中"]')).toBeNull()
  if (action === 'image')
    expect(drawImage).toHaveBeenCalled()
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

function subtitleRaw(text: string) {
  return Object.assign(new Blob(), { arrayBuffer: async () => new TextEncoder().encode(text).buffer })
}

it('时间框字幕跟随实际预览帧与偏移，合并多行并在关闭字幕后清空', async () => {
  const { hover, host, subtitles, props } = mount(async () => frame(20))
  subtitles.current.value = { id: 'sample', label: '示例', kind: 'subtitles', srclang: 'zh', format: 'srt', raw: subtitleRaw('1\n00:00:18,000 --> 00:00:20,000\n<b>第一行</b>\n第二行') }
  subtitles.delay.value = 1
  await hover(23)
  await vi.advanceTimersByTimeAsync(16)
  expect(host.textContent).toContain('00:20')
  expect(host.textContent).toContain('第一行 第二行')
  subtitles.delay.value = 0
  await nextTick()
  expect(host.textContent).not.toContain('第一行')
  subtitles.delay.value = 2
  await nextTick()
  expect(host.textContent).toContain('第一行 第二行')
  Object.assign(props, { visible: false, time: 0 })
  await nextTick()
  expect(host.textContent).toContain('第一行 第二行')
  subtitles.current.value = null
  await nextTick()
  expect(host.textContent).not.toContain('第一行')
})

it('切换字幕后迟到的旧解码结果不能覆盖新字幕', async () => {
  let resolveOld!: (value: ArrayBuffer) => void
  const { hover, host, subtitles } = mount(async () => undefined)
  const track: Subtitle = { id: 'old', label: '示例', kind: 'subtitles', srclang: 'zh', format: 'vtt', raw: Object.assign(new Blob(), { arrayBuffer: () => new Promise<ArrayBuffer>(resolve => resolveOld = resolve) }) }
  subtitles.current.value = track
  await hover(20)
  subtitles.current.value = { ...track, id: 'new', raw: subtitleRaw('WEBVTT\n\n00:00:19.000 --> 00:00:21.000\n新字幕') }
  await nextTick()
  await vi.advanceTimersByTimeAsync(0)
  expect(host.textContent).toContain('新字幕')
  resolveOld(new TextEncoder().encode('WEBVTT\n\n00:00:19.000 --> 00:00:21.000\n旧字幕').buffer)
  await vi.advanceTimersByTimeAsync(0)
  expect(host.textContent).toContain('新字幕')
  expect(host.textContent).not.toContain('旧字幕')
})

it('悬停与拖动预览都通过视频色彩渲染源绘制，且色彩或磨皮修订更新时实时重绘', async () => {
  const cached = frame(15)
  const stylizedHover = document.createElement('canvas')
  const stylizedDrag = document.createElement('canvas')
  const { hover, isDragging, previewRevision, renderSource } = mount(async () => cached)

  await hover(15)
  expect(drawImage).toHaveBeenLastCalledWith(cached.img, expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))

  renderSource.mockReturnValue(stylizedHover)
  previewRevision.value += 1
  await nextTick()
  expect(renderSource).toHaveBeenLastCalledWith(cached.img)
  expect(drawImage).toHaveBeenLastCalledWith(stylizedHover, expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))

  isDragging.value = true
  await nextTick()
  expect(drawImage).toHaveBeenLastCalledWith(stylizedHover, 0, 0, 320, 180)

  renderSource.mockReturnValue(stylizedDrag)
  previewRevision.value += 1
  await nextTick()
  expect(drawImage).toHaveBeenLastCalledWith(stylizedDrag, 0, 0, 320, 180)
})
