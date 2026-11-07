// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { VIDEO_CATCH_ERROES } from '../playerCore/useCatchVideo'
import { useNativePlayerCore } from '../playerCore/useNativePlayerCore'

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

async function setup(totalVideoFrames: number) {
  const eventMitt = new EventMitt()
  const errors = vi.fn()
  eventMitt.on(EVENTS.ERROR, errors)
  const ctx = { eventMitt, logger: { error: vi.fn() } } as unknown as PlayerContext
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useNativePlayerCore(ctx))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)
  await core.init(container)
  await nextTick()
  const video = container.querySelector('video')!
  const quality = vi.fn(() => ({ corruptedVideoFrames: 0, creationTime: 0, droppedVideoFrames: 0, totalVideoFrames }))
  Object.defineProperty(video, 'getVideoPlaybackQuality', { configurable: true, value: quality })
  return { core, video, errors, quality }
}

it('原生内核销毁后不再检查旧视频或发出迟到的轨道丢失错误', async () => {
  const { core, video, errors, quality } = await setup(0)
  video.dispatchEvent(new Event('playing'))
  expect(quality).not.toHaveBeenCalled()

  await core.destroy()
  await vi.runAllTimersAsync()

  expect(errors.mock.calls.some(([payload]) => (payload as [PlayerContext, unknown])[1] === VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)).toBe(false)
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
  expect(video.currentTime).toBe(42)
  expect(core.currentTime.value).toBe(42)
  expect(core.autoPlay.value).toBe(true)
  expect(video.autoplay).toBe(false)
  expect(play).not.toHaveBeenCalled()
})
