// @vitest-environment jsdom
import type { VideoSource } from '@115master/player-session'
import type { App } from 'vue'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import FileItemVideoPreview from '../FileItemVideoPreview'

const mocks = vi.hoisted(() => ({
  loadVideoSources: vi.fn(),
  loadVideoThumbnailSources: vi.fn<(id: string, signal: AbortSignal) => Promise<VideoSource[]>>(),
  playbackStartTime: vi.fn(),
  observePreview: vi.fn(),
  requestFrame: vi.fn(),
}))

vi.mock('@/app/routes', () => ({ warmVideoPage: vi.fn() }))
vi.mock('@/pages/video/driverOptions', () => ({ videoDriverOptions: {} }))
vi.mock('@/pages/video/data/useVideoSource', () => ({
  invalidateVideoSources: vi.fn(),
  loadVideoSources: mocks.loadVideoSources,
  loadVideoThumbnailSources: mocks.loadVideoThumbnailSources,
}))
vi.mock('@/hooks/videoThumbnails/useVideoThumbnails', () => ({
  useVideoThumbnails: () => {
    const isInited = shallowRef(false)
    return {
      isInited,
      initialize: () => {
        isInited.value = true
        return Promise.resolve()
      },
      observePreview: mocks.observePreview,
      onThumbnailRequest: mocks.requestFrame,
    }
  },
}))
vi.mock('@115master/player-session', async (importOriginal) => {
  const original = await importOriginal<typeof import('@115master/player-session')>()
  return {
    ...original,
    usePlaybackSession: (options: Parameters<typeof original.usePlaybackSession>[0]) => {
      mocks.playbackStartTime(options.startTime())
      return {
        playerCore: shallowRef(undefined),
        fatalError: shallowRef(undefined),
        dispose: () => Promise.resolve(),
      }
    },
  }
})

const sources = [{ name: '720P', type: 'hls', quality: 720, extension: 'm3u8', url: 'https://example.test/video.m3u8' }] satisfies VideoSource[]
const key = 'sample-pickcode'
const sliderName = '快览进度：sample.mp4'
let app: App<Element> | undefined
let container: HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.stubGlobal('VideoDecoder', class {})
  vi.stubGlobal('createImageBitmap', vi.fn())
  mocks.loadVideoSources.mockResolvedValue({ list: sources })
  container = document.body.appendChild(document.createElement('div'))
})

afterEach(() => {
  app?.unmount()
  app = undefined
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount() {
  app = createApp({
    render: () => h(FileItemVideoPreview, {
      pickCode: key,
      filename: 'sample.mp4',
      duration: 100,
      enabled: true,
    }, { default: () => h('span', '封面') }),
  })
  app.mount(container)
  const cover = container.firstElementChild
  assert(cover instanceof HTMLElement)
  const track = cover.querySelector('[data-video-preview-timeline]')
  assert(track)
  vi.spyOn(cover, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  return { cover, track }
}

function pointer(target: EventTarget, type: string, x: number, buttons = 0) {
  target.dispatchEvent(new PointerEvent(type, {
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    clientX: x,
    clientY: 90,
    button: 0,
    buttons,
    bubbles: type !== 'pointerenter' && type !== 'pointerleave',
  }))
}

async function slider() {
  await nextTick()
  const slider = getByRole(container, 'slider', { name: sliderName })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 72, 200, 28))
  return slider
}

it('进入轨道即获取 HLS，快速滑动共用初始化，离开时中止等待', async () => {
  mocks.loadVideoThumbnailSources.mockImplementation((_id, signal: AbortSignal) => new Promise<VideoSource[]>((resolve) => {
    signal.addEventListener('abort', () => resolve([]), { once: true })
  }))
  const { cover, track } = mount()
  expect(container.querySelector('[role="slider"]')).toBeNull()

  pointer(cover, 'pointerenter', 25)
  const control = await slider()
  expect(control.getAttribute('aria-valuemax')).toBe('100')
  expect(mocks.loadVideoThumbnailSources).not.toHaveBeenCalled()

  pointer(track, 'pointerenter', 30)
  await vi.advanceTimersByTimeAsync(0)
  pointer(control, 'pointermove', 60)
  await vi.advanceTimersByTimeAsync(32)
  pointer(control, 'pointermove', 125)
  await vi.advanceTimersByTimeAsync(550)
  expect(mocks.loadVideoThumbnailSources).toHaveBeenCalledExactlyOnceWith(key, expect.any(AbortSignal))
  expect(mocks.loadVideoSources).not.toHaveBeenCalled()

  const signal = mocks.loadVideoThumbnailSources.mock.calls[0]?.[1]
  pointer(control, 'pointerleave', 150)
  pointer(track, 'pointerleave', 150)
  expect(signal?.aborted).toBe(true)
})

it('停留同一卡片时重进轨道继续使用已经初始化的取帧缓存', async () => {
  mocks.loadVideoThumbnailSources.mockResolvedValue(sources)
  const { cover, track } = mount()
  pointer(cover, 'pointerenter', 20)
  pointer(track, 'pointerenter', 30)
  const control = await slider()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.requestFrame).toHaveBeenCalledWith(expect.objectContaining({ id: key, type: 'Must' }))

  pointer(control, 'pointerleave', 40)
  pointer(track, 'pointerleave', 40)
  await nextTick()
  pointer(track, 'pointerenter', 65)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.observePreview).toHaveBeenCalledWith(key, { kind: 'leave' })
  expect(mocks.loadVideoThumbnailSources).toHaveBeenCalledTimes(1)
})

it('冷卡片拖动期间保持封面，松手后从目标时间启动快览', async () => {
  vi.stubGlobal('VideoDecoder', undefined)
  const { cover } = mount()
  pointer(cover, 'pointerenter', 25)
  const control = await slider()
  pointer(control, 'pointerdown', 40, 1)
  pointer(document, 'pointermove', 140, 1)
  await vi.advanceTimersByTimeAsync(550)
  expect(control.getAttribute('aria-valuenow')).toBe('70')
  expect(mocks.loadVideoSources).not.toHaveBeenCalled()

  pointer(document, 'pointerup', 150)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.playbackStartTime).toHaveBeenCalledExactlyOnceWith(75)
})

it('点击卡片进度条后，等待片源和出画期间只显示进度预览的加载动画', async () => {
  vi.stubGlobal('VideoDecoder', undefined)
  let resolveSources!: (value: { list: VideoSource[] }) => void
  mocks.loadVideoSources.mockImplementationOnce(() => new Promise((resolve) => {
    resolveSources = resolve
  }))
  const { cover } = mount()
  pointer(cover, 'pointerenter', 25)
  const control = await slider()
  pointer(control, 'pointerdown', 100, 1)
  pointer(document, 'pointerup', 100)
  await vi.advanceTimersByTimeAsync(0)

  const loading = () => getByRole(cover, 'status', { name: '预览加载中' })
  expect(cover.dataset.videoQuickPreview).toBe('fetching')
  expect(cover.textContent).not.toContain('正在加载快览')
  const animation = loading()
  expect(animation.querySelectorAll('span')).toHaveLength(3)

  resolveSources({ list: sources })
  await vi.advanceTimersByTimeAsync(0)
  expect(cover.dataset.videoQuickPreview).toBe('starting')
  expect(loading()).toBe(animation)
  expect(mocks.playbackStartTime).toHaveBeenCalledExactlyOnceWith(50)

  expect(queryByRole(cover, 'button', { name: '结束视频快览：sample.mp4' })).toBeNull()
  vi.advanceTimersByTime(1)
  control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await vi.advanceTimersByTimeAsync(0)
  expect(cover.dataset.videoQuickPreview).toBe('idle')
  expect(cover.querySelector('[role="status"]')).toBeNull()
  expect(document.activeElement).toBe(getByRole(cover, 'button', { name: '播放视频快览：sample.mp4' }))
})

it('键盘可以从快览按钮进入冷卡片轨道并用 End 跳到时长末尾', async () => {
  const { cover } = mount()
  getByRole(cover, 'button', { name: '播放视频快览：sample.mp4' }).focus()
  const control = await slider()
  control.focus()
  const event = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })
  control.dispatchEvent(event)
  await vi.advanceTimersByTimeAsync(0)

  expect(event.defaultPrevented).toBe(true)
  expect(mocks.playbackStartTime).toHaveBeenCalledExactlyOnceWith(100)
})

it('长廊只在授权悬停满 550 ms 后取转码流，Esc 中止并还焦，失败可手动重试', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('hover'), addEventListener: vi.fn() }))
  const allowHover = shallowRef(false)
  const onPreviewChange = vi.fn()
  mocks.loadVideoThumbnailSources.mockImplementation(async () => [])
  mocks.loadVideoThumbnailSources.mockImplementationOnce((_id, signal) => new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve([]), { once: true })
  }))
  app = createApp(() => h(FileItemVideoPreview, {
    gallery: true,
    enabled: true,
    pickCode: key,
    filename: 'sample.mp4',
    duration: 100,
    allowHover: allowHover.value,
    onPreviewChange,
  }))
  app.mount(container)
  const cover = container.firstElementChild!
  pointer(cover, 'pointerenter', 20)
  await vi.advanceTimersByTimeAsync(600)
  expect(mocks.loadVideoThumbnailSources).not.toHaveBeenCalled()
  pointer(cover, 'pointerleave', 20)
  allowHover.value = true
  await nextTick()
  pointer(cover, 'pointerenter', 20)
  await vi.advanceTimersByTimeAsync(549)
  expect(mocks.loadVideoThumbnailSources).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(mocks.loadVideoThumbnailSources).toHaveBeenCalledOnce()
  expect(mocks.loadVideoSources).not.toHaveBeenCalled()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  expect(mocks.loadVideoThumbnailSources.mock.calls[0]?.[1].aborted).toBe(true)
  const play = getByRole(container, 'button', { name: /播放视频快览/ })
  expect(document.activeElement).toBe(play)
  play.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(container.textContent).toContain('快览暂不可用')
  getByRole(container, 'button', { name: /播放视频快览/ }).click()
  expect(mocks.loadVideoThumbnailSources).toHaveBeenCalledTimes(3)
  expect(onPreviewChange.mock.calls.map(call => call[0])).toEqual(['hover', undefined, 'manual', undefined, 'manual'])
})

it('卡片快览只在拖动时阻止单指惯性滚动，取消后释放', async () => {
  const { cover } = mount()
  pointer(cover, 'pointerenter', 25)
  const control = await slider()
  function move() {
    const event = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}] })
    control.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(move()).toBe(false)
  control.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: 40 }))
  expect(move()).toBe(true)
  document.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'touch', pointerId: 1 }))
  expect(move()).toBe(false)
})
