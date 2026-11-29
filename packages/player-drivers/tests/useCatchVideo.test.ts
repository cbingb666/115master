// @vitest-environment jsdom

import { VIDEO_CATCH_ERROES } from '@115master/player-session'
import { Logger } from '@115master/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useCatchVideoFramedDropped, useCatchVideoTrackLoss } from '../src/useCatchVideo.js'

const scopes: ReturnType<typeof effectScope>[] = []
const frameCallbackDescriptor = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'requestVideoFrameCallback')

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
    configurable: true,
    value: vi.fn(),
  })
})
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.clearAllTimers()
  vi.useRealTimers()
  if (frameCallbackDescriptor)
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', frameCallbackDescriptor)
  else
    Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback')
})

function video(totalVideoFrames = 0) {
  const element = document.createElement('video')
  const callbacks: VideoFrameRequestCallback[] = []
  const request = vi.fn((callback: VideoFrameRequestCallback) => callbacks.push(callback))
  const cancel = vi.fn()
  const quality = vi.fn(() => ({ totalVideoFrames }))
  Object.defineProperties(element, {
    getVideoPlaybackQuality: { value: quality },
    requestVideoFrameCallback: { value: request },
    cancelVideoFrameCallback: { value: cancel },
  })
  return { element, callbacks, request, cancel, quality }
}

async function setup(detector: typeof useCatchVideoFramedDropped, totalVideoFrames = 0) {
  const current = video(totalVideoFrames)
  const element = shallowRef<HTMLVideoElement | undefined>(current.element)
  const onError = vi.fn()
  const scope = effectScope()
  scopes.push(scope)
  const stop = scope.run(() => detector(element, onError, new Logger('test')))!
  await nextTick()
  current.element.dispatchEvent(new Event('playing'))
  return { current, element, onError, scope, stop }
}

it.each([0, 1])('当前视频正常执行轨道检测，帧数为 %s', async (total) => {
  const { current, onError } = await setup(useCatchVideoTrackLoss, total)
  await vi.runAllTimersAsync()
  expect(current.quality).toHaveBeenCalledOnce()
  if (total === 0)
    expect(onError).toHaveBeenCalledExactlyOnceWith(VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
  else
    expect(onError).not.toHaveBeenCalled()
})

it.each(['clear', 'replace', 'stop', 'dispose'] as const)('%s 后取消旧视频的延迟轨道检测', async (action) => {
  const { current, element, onError, scope, stop } = await setup(useCatchVideoTrackLoss)
  if (action === 'clear')
    element.value = undefined
  else if (action === 'replace')
    element.value = video().element
  else if (action === 'stop')
    stop()
  else
    scope.stop()

  await nextTick()
  await vi.runAllTimersAsync()
  expect(onError).not.toHaveBeenCalled()
  expect(current.quality).not.toHaveBeenCalled()
})

function deliver(callback: VideoFrameRequestCallback, processingDuration?: number) {
  callback(0, { processingDuration } as VideoFrameCallbackMetadata)
}

it('当前视频累计两次帧解码异常仍正常通知', async () => {
  const { current, onError } = await setup(useCatchVideoFramedDropped)
  deliver(current.callbacks[0]!)
  expect(onError).not.toHaveBeenCalled()
  deliver(current.callbacks[1]!)
  expect(onError).toHaveBeenCalledExactlyOnceWith(VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
  expect(current.request).toHaveBeenCalledTimes(2)
})

it('替换视频后重新计数，正常帧仍继续检测后续异常', async () => {
  const { current, element, onError } = await setup(useCatchVideoFramedDropped)
  deliver(current.callbacks[0]!)
  const replacement = video()
  element.value = replacement.element
  await nextTick()
  replacement.element.dispatchEvent(new Event('playing'))

  deliver(replacement.callbacks[0]!, 0.01)
  expect(replacement.request).toHaveBeenCalledTimes(2)
  expect(onError).not.toHaveBeenCalled()
  deliver(replacement.callbacks[1]!)
  expect(onError).not.toHaveBeenCalled()
  deliver(replacement.callbacks[2]!)
  expect(onError).toHaveBeenCalledExactlyOnceWith(VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
})

it.each(['clear', 'replace', 'stop', 'dispose'] as const)('%s 后取消旧视频的帧回调并忽略迟到结果', async (action) => {
  const { current, element, onError, scope, stop } = await setup(useCatchVideoFramedDropped)
  deliver(current.callbacks[0]!)
  const lateCallback = current.callbacks[1]!
  const replacement = video()
  if (action === 'clear')
    element.value = undefined
  else if (action === 'replace')
    element.value = replacement.element
  else if (action === 'stop')
    stop()
  else
    scope.stop()

  await nextTick()
  deliver(lateCallback)
  expect(current.cancel).toHaveBeenCalledWith(2)
  expect(onError).not.toHaveBeenCalled()
  expect(current.request).toHaveBeenCalledTimes(2)
  expect(replacement.request).not.toHaveBeenCalled()
})
