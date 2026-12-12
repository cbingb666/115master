// @vitest-environment jsdom

import { afterEach, assert, expect, it, vi } from 'vitest'
import { startMovieBackdrop } from '../movieBackdrop'

function fixture() {
  const stage = document.createElement('div')
  stage.dataset.movieInfoState = 'open'
  stage.innerHTML = '<div><div data-app-player-media-host><video></video></div></div><canvas></canvas>'
  const video = stage.querySelector('video')!
  const canvas = stage.querySelector('canvas')!
  const request = vi.fn<(callback: VideoFrameRequestCallback) => number>().mockReturnValue(8)
  const cancel = vi.fn()
  Object.defineProperties(video, {
    readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
    requestVideoFrameCallback: { value: request },
    cancelVideoFrameCallback: { value: cancel },
  })
  let resize: (width: number, height: number) => void
  const disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    disconnect = disconnect

    constructor(callback: (entries: { contentRect: { width: number, height: number } }[]) => void) {
      resize = (width, height) => callback([{ contentRect: { width, height } }])
    }

    observe() {}
  })
  vi.stubGlobal('DOMMatrix', class { isIdentity = true })
  const draw = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      filter: 'none',
      clearRect() {},
      fillRect() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      drawImage: draw,
    } as unknown as CanvasRenderingContext2D
  })
  const captures = () => draw.mock.calls.filter(([source]) => source === video)
  return { canvas, video, request, cancel, draw, captures, disconnect, layout: () => resize(1280, 800) }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('新帧到达时更新模糊，弹簧和滚动复用缓存，收起后不再取帧', () => {
  const { video, canvas, request, cancel, captures, disconnect, layout } = fixture()
  const backdrop = startMovieBackdrop(canvas)
  assert(backdrop)
  backdrop.update(0.1, 0)
  expect(canvas.hasAttribute('data-ready')).toBe(false)
  layout()
  expect(canvas.hasAttribute('data-ready')).toBe(true)
  expect(captures()).toEqual([[video, 0, 10, 320, 180]])
  backdrop.update(0.5, 0)
  backdrop.update(1, 0)
  backdrop.update(1, 0.6)
  layout()
  expect(captures()).toHaveLength(1)
  const next = request.mock.calls[0]![0]
  next(0, {} as VideoFrameCallbackMetadata)
  expect(captures()).toHaveLength(2)
  expect(request).toHaveBeenCalledTimes(2)
  backdrop.update(1, 1)
  backdrop.update(1, 0.5)
  expect(captures()).toHaveLength(4)
  expect(request).toHaveBeenCalledTimes(2)
  backdrop.stop()
  expect(cancel).toHaveBeenCalledWith(8)
  expect(disconnect).toHaveBeenCalledOnce()
  expect(canvas.hasAttribute('data-ready')).toBe(false)
  expect(canvas.width).toBe(0)
  next(1, {} as VideoFrameCallbackMetadata)
  video.dispatchEvent(new Event('resize'))
  expect(captures()).toHaveLength(4)
})

it('取帧失败时保留原有 CSS 模糊', () => {
  const { canvas, draw, request, layout } = fixture()
  const backdrop = startMovieBackdrop(canvas)
  assert(backdrop)
  draw.mockImplementationOnce(() => {
    throw new Error('frame unavailable')
  })
  layout()
  expect(canvas.hasAttribute('data-ready')).toBe(false)
  expect(request).not.toHaveBeenCalled()
})

it('原画切换到调色输出时停止采样，重新打开也不能覆盖调色画面', async () => {
  const { canvas, video, cancel, layout } = fixture()
  const backdrop = startMovieBackdrop(canvas)
  assert(backdrop)
  layout()
  video.after(document.createElement('canvas'))
  await Promise.resolve()
  expect(cancel).toHaveBeenCalledOnce()
  expect(canvas.hasAttribute('data-ready')).toBe(false)
  expect(startMovieBackdrop(canvas)).toBeUndefined()
})
