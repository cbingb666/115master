// @vitest-environment jsdom

import type { MediaEvents } from '@115master/player-session'
import { createPlayerDriver } from '@115master/player-drivers'
import { EventMitt, EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '@115master/player-session'
import { Logger } from '@115master/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { useNativePlayerCore } from '../src/useNativePlayerCore.js'

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useNativePlayerCore>[] = []
const frameRequests = new Map<number, { element: HTMLVideoElement, callback: VideoFrameRequestCallback }>()
const frameRequestDescriptor = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'requestVideoFrameCallback')
const frameCancelDescriptor = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'cancelVideoFrameCallback')
let requestId = 0
const requestFrame = vi.fn(function (this: HTMLVideoElement, callback: VideoFrameRequestCallback) {
  const id = ++requestId
  frameRequests.set(id, { element: this, callback })
  return id
})
const cancelFrame = vi.fn(function (this: HTMLVideoElement, id: number) {
  if (frameRequests.get(id)?.element === this)
    frameRequests.delete(id)
})

beforeEach(() => {
  vi.useFakeTimers()
  frameRequests.clear()
  requestId = 0
  requestFrame.mockClear()
  cancelFrame.mockClear()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { configurable: true, value: requestFrame })
  Object.defineProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback', { configurable: true, value: cancelFrame })
})

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  document.body.replaceChildren()
  if (frameRequestDescriptor)
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', frameRequestDescriptor)
  else
    Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback')
  if (frameCancelDescriptor)
    Object.defineProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback', frameCancelDescriptor)
  else
    Reflect.deleteProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function setup(totalVideoFrames: number, expectVideoTrack?: boolean) {
  const eventMitt = new EventMitt<MediaEvents>()
  const errors = vi.fn()
  eventMitt.on(EVENTS.ERROR, errors)
  const environment = { events: eventMitt, logger: new Logger('test'), expectVideoTrack }
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useNativePlayerCore(environment))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)
  await core.init(container)
  await nextTick()
  const video = container.querySelector('video')!
  const quality = vi.fn(() => ({ corruptedVideoFrames: 0, creationTime: 0, droppedVideoFrames: 0, totalVideoFrames }))
  Object.defineProperty(video, 'getVideoPlaybackQuality', { configurable: true, value: quality })
  return { core, video, errors, quality, eventMitt }
}

it.each([
  [24, 1],
  [25, 1],
  [30, 1],
  [30000, 1001],
  [60, 1],
])('原生跳转保留 %s/%s fps 帧边界，微秒转换不落到目标帧之前', async (numerator, denominator) => {
  const { core, video } = await setup(1)
  let position = 0
  Object.defineProperties(video, {
    duration: { configurable: true, value: 100_000 },
    currentTime: {
      configurable: true,
      get: () => position,
      set: (value: number) => { position = Math.trunc(value * 1e6) / 1e6 },
    },
  })
  for (const frame of [61, 1, 1799, 1_000_001, 61]) {
    const actualFrameTime = frame * denominator / numerator
    const previewTime = Math.round(actualFrameTime * 1e6) / 1e6
    await core.seek(previewTime)
    expect(video.currentTime).toBeGreaterThanOrEqual(actualFrameTime)
    expect(video.currentTime - actualFrameTime).toBeLessThan(0.000003)
    expect(core.currentTime.value).toBe(video.currentTime)
  }
})

it('原生跳转的微秒保护不越过零点或已知视频终点', async () => {
  const { core, video } = await setup(1)
  Object.defineProperty(video, 'duration', { configurable: true, value: 3 })
  await core.seek(0)
  expect(video.currentTime).toBe(0)
  await core.seek(3)
  expect(video.currentTime).toBe(3)
  await core.seek(2.999999)
  expect(video.currentTime).toBeLessThanOrEqual(3)
})

it('尚无有效时长时仍可跳转到指定位置', async () => {
  const { core, video } = await setup(1)
  Object.defineProperty(video, 'duration', { configurable: true, value: Number.NaN })
  await core.seek(2.033333)
  expect(video.currentTime).toBeGreaterThanOrEqual(61 / 30)
  expect(core.currentTime.value).toBe(video.currentTime)
})

it('原生内核销毁后不再检查旧视频或发出迟到的轨道丢失错误', async () => {
  const { core, video, errors, quality } = await setup(0)
  video.dispatchEvent(new Event('playing'))
  expect(quality).not.toHaveBeenCalled()

  await core.destroy()
  await vi.runAllTimersAsync()

  expect(errors.mock.calls.some(([payload]) => payload === VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)).toBe(false)
  expect(errors).not.toHaveBeenCalled()
  expect(quality).not.toHaveBeenCalled()
})

it('原生内核销毁时取消已排队的视频帧，手动递交的迟到帧不能继续检测', async () => {
  const { core, video, errors } = await setup(1)
  video.dispatchEvent(new Event('playing'))
  expect(requestFrame).toHaveBeenCalledOnce()
  const [id, frame] = [...frameRequests.entries()][0]!
  expect(frame.element).toBe(video)

  await core.destroy()
  expect(cancelFrame).toHaveBeenCalledWith(id)
  expect(cancelFrame.mock.contexts).toContain(video)
  expect(frameRequests.size).toBe(0)

  const metadata: VideoFrameCallbackMetadata = {
    expectedDisplayTime: 0,
    height: 1080,
    mediaTime: 1,
    presentationTime: 0,
    presentedFrames: 1,
    width: 1920,
  }
  frame.callback(0, metadata)
  frame.callback(1, metadata)
  await vi.runAllTimersAsync()

  expect(errors).not.toHaveBeenCalled()
  expect(requestFrame).toHaveBeenCalledOnce()
})

it('回退加载同步恢复断点并保持暂停，不修改自动播放偏好', async () => {
  const { core, video } = await setup(1)
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const loading = core.load('/fallback.mp4', 42, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(video.currentTime).toBeGreaterThanOrEqual(42)
  expect(video.currentTime - 42).toBeLessThan(0.000003)
  expect(core.currentTime.value).toBe(video.currentTime)
  expect(core.autoPlay.value).toBe(true)
  expect(video.autoplay).toBe(false)
  expect(play).not.toHaveBeenCalled()
})

it('从已在零点的暂停视频加载时不触发跳转', async () => {
  const { core, video } = await setup(1)
  const seek = vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set')
  const loading = core.load('/new.mp4', 0, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading

  expect(seek).not.toHaveBeenCalled()
  expect(core.currentTime.value).toBe(0)
})

it.each([
  { expectVideoTrack: true, width: 0, height: 0, missing: true },
  { expectVideoTrack: true, width: 640, height: 360, missing: false },
  { expectVideoTrack: undefined, width: 0, height: 0, missing: false },
])('暂停加载完成定位后检查视频轨道（预期视频 $expectVideoTrack，宽度 $width）', async ({ expectVideoTrack, width, height, missing }) => {
  const { core, video, errors } = await setup(0, expectVideoTrack)
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  let readyState: number = video.HAVE_METADATA
  let seeking = false
  Object.defineProperties(video, {
    readyState: { get: () => readyState },
    seeking: { get: () => seeking },
    videoWidth: { value: width },
    videoHeight: { value: height },
  })
  const loading = core.load('/selected.mp4', 2.49, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading

  video.dispatchEvent(new Event('canplay'))
  expect(errors).not.toHaveBeenCalled()

  readyState = video.HAVE_ENOUGH_DATA
  seeking = true
  video.dispatchEvent(new Event('canplay'))
  expect(errors).not.toHaveBeenCalled()

  seeking = false
  video.dispatchEvent(new Event('seeked'))
  expect(errors.mock.calls).toEqual(missing ? [[VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS]] : [])
  expect(core.canplay.value).toBe(!missing)
  expect(core.paused.value).toBe(true)
  expect(play).not.toHaveBeenCalled()
})

it('恢复断点位于帧边界时，原生加载不会把画面退回前一帧', async () => {
  const { core, video } = await setup(1)
  let position = 0
  Object.defineProperties(video, {
    duration: { configurable: true, value: 3 },
    currentTime: {
      configurable: true,
      get: () => position,
      set: (value: number) => { position = Math.trunc(value * 1e6) / 1e6 },
    },
  })
  const loading = core.load('/fallback.mp4', 2.033333, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(video.currentTime).toBeGreaterThanOrEqual(61 / 30)
  expect(video.currentTime - 61 / 30).toBeLessThan(0.000003)
  expect(core.currentTime.value).toBe(video.currentTime)
})

it('重新加载与销毁取消待完成加载，旧监听不会恢复断点', async () => {
  const { core, video } = await setup(1)
  const first = core.load('/first.mp4', 12, false)
  const firstResult = expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const second = core.load('/second.mp4', 24, false)
  await firstResult
  video.dispatchEvent(new Event('loadedmetadata'))
  await second
  expect(video.currentTime).toBeGreaterThanOrEqual(24)
  expect(video.currentTime - 24).toBeLessThan(0.000003)
  const pending = core.load('/third.mp4', 36, false)
  const pendingResult = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  await pendingResult
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(core.currentTime.value).toBe(0)
})

it('加载错误只报告一次并拒绝当前加载', async () => {
  const { core, video, errors } = await setup(1)
  const loading = core.load('/broken.mp4', undefined, false)
  const result = expect(loading).rejects.toBeInstanceOf(Error)
  video.dispatchEvent(new Event('error'))
  await result
  expect(errors).toHaveBeenCalledOnce()
})

it.each(['resolve', 'reject'] as const)('销毁后迟到的 play %s 不修改状态或重试播放', async (settle) => {
  const { core } = await setup(1)
  let resolvePlay!: () => void
  let rejectPlay!: (error: unknown) => void
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise<void>((resolve, reject) => {
    resolvePlay = resolve
    rejectPlay = reject
  }))
  const playing = core.play()
  const canceled = expect(playing).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  if (settle === 'resolve')
    resolvePlay()
  else
    rejectPlay(new DOMException('autoplay', 'NotAllowedError'))
  await canceled
  expect(core.paused.value).toBe(true)
  expect(core.isSuspended.value).toBe(false)
  expect(play).toHaveBeenCalledOnce()
})

it('元数据后的自动播放终止错误继续上报给来源回退', async () => {
  const { core, video, errors } = await setup(1)
  const error = new DOMException('unsupported codec', 'NotSupportedError')
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(error)
  const loaded = core.load('/unsupported.mp4')
  video.dispatchEvent(new Event('loadedmetadata'))
  await loaded
  await vi.waitFor(() => expect(errors).toHaveBeenCalledOnce())
  expect(core.loadError.value).toBe(error)
  expect(core.isLoading.value).toBe(false)
})

it('用户取消媒体加载不触发终止错误且结束等待状态', async () => {
  const { core, video, errors } = await setup(1)
  const loading = core.load('/canceled.mp4', undefined, false)
  const canceled = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  Object.defineProperty(video, 'error', { value: { code: 1, message: 'aborted' }, configurable: true })
  video.dispatchEvent(new Event('waiting'))
  video.dispatchEvent(new Event('error'))
  await canceled
  expect(errors).not.toHaveBeenCalled()
  expect(core.loadError.value).toBeUndefined()
  expect(core.isLoading.value).toBe(false)
})

it('原生跳转在 seeked 时完成，销毁结清仍在等待的跳转', async () => {
  const core = createPlayerDriver(PlayerCoreType.Native, { events: new EventMitt<MediaEvents>(), logger: new Logger('test') })
  const container = document.createElement('div')
  await core.init(container)
  const video = container.querySelector('video')!
  video.src = '/movie.mp4'
  Object.defineProperty(video, 'seeking', { value: true })
  const completed = vi.fn()
  const seeked = core.seek(12).then(completed)
  await nextTick()
  expect(completed).not.toHaveBeenCalled()
  video.dispatchEvent(new Event('seeked'))
  await seeked

  const pending = core.seek(24)
  const latest = core.seek(36)
  await core.destroy()
  await expect(Promise.all([pending, latest])).resolves.toEqual([undefined, undefined])
  expect(core.currentTime.value).toBe(0)
})

it('pause、seeking 与 seeked 在派发事件前同步最新播放时间', async () => {
  const { core, video, eventMitt } = await setup(1)
  const observed: Array<[string, number]> = []
  eventMitt.on(EVENTS.PAUSED, () => observed.push([EVENTS.PAUSED, core.currentTime.value]))
  eventMitt.on(EVENTS.SEEKING, () => observed.push([EVENTS.SEEKING, core.currentTime.value]))
  eventMitt.on(EVENTS.SEEKED, () => observed.push([EVENTS.SEEKED, core.currentTime.value]))

  video.currentTime = 18.5
  video.dispatchEvent(new Event('pause'))

  video.currentTime = 30.25
  video.dispatchEvent(new Event('seeking'))

  video.currentTime = 42.75
  video.dispatchEvent(new Event('seeked'))

  expect(observed).toEqual([
    [EVENTS.PAUSED, 18.5],
    [EVENTS.SEEKING, 30.25],
    [EVENTS.SEEKED, 42.75],
  ])
})

it('ended 在派发事件前同步到视频总时长，时长无效时回退到当前播放时间', async () => {
  const { core, video, eventMitt } = await setup(1)
  const observed: number[] = []
  eventMitt.on(EVENTS.ENDED, () => observed.push(core.currentTime.value))

  Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
  video.currentTime = 119.4
  video.dispatchEvent(new Event('ended'))

  expect(observed).toEqual([120])
  expect(core.paused.value).toBe(true)

  Object.defineProperty(video, 'duration', { configurable: true, value: Number.NaN })
  video.currentTime = 45.5
  video.dispatchEvent(new Event('ended'))

  expect(observed).toEqual([120, 45.5])
})

it('静音播放仍被浏览器拦截时等待用户手动开始，成功播放后清除标记', async () => {
  const { core, video, errors } = await setup(1)
  core.setMute(true)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('autoplay', 'NotAllowedError'))
  const loaded = core.load('/movie.mp4')
  video.dispatchEvent(new Event('loadedmetadata'))
  await loaded
  await vi.waitFor(() => expect(core.manualStart.value).toBe('ready'))
  expect(errors).not.toHaveBeenCalled()
  video.dispatchEvent(new Event('play'))
  expect(core.manualStart.value).toBe('none')
})
