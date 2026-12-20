// @vitest-environment jsdom

import type { MediaEvents } from '@115master/player-session'
import { EventMitt, EVENTS, VIDEO_CATCH_ERROES } from '@115master/player-session'
import { Logger } from '@115master/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useMp4PlayerCore } from '../src/useMp4PlayerCore.js'

const boundary = vi.hoisted(() => ({
  supported: true,
  load: vi.fn<(url: string, time?: number) => Promise<number>>(),
  destroy: vi.fn<() => Promise<void>>(),
  options: {} as Record<string, unknown>,
  error: undefined as ((error: Error) => void) | undefined,
}))
vi.mock('xgplayer-mp4', () => ({
  default: {
    MP4: class {
      load = boundary.load
      destroy = boundary.destroy
      constructor(options: Record<string, unknown>) { boundary.options = options }
      static isSupported() { return boundary.supported }
      on(_event: string, handler: (error: Error) => void) { boundary.error = handler }
      off() { boundary.error = undefined }
    },
  },
}))

const cleanups: (() => Promise<void>)[] = []
beforeEach(() => {
  boundary.supported = true
  boundary.load.mockReset().mockResolvedValue(0)
  boundary.destroy.mockReset().mockResolvedValue()
  boundary.error = undefined
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.restoreAllMocks()
})

async function setup(reducedBuffer = false) {
  const eventMitt = new EventMitt<MediaEvents>()
  const errors = vi.fn()
  eventMitt.on(EVENTS.ERROR, errors)
  const environment = { events: eventMitt, logger: new Logger('test') }
  /** 内核在异步切换后创建，不处于组件的 effect scope 中。 */
  const core = useMp4PlayerCore({ ...environment, requestCredentials: 'include' }, reducedBuffer)
  cleanups.push(async () => {
    await core.destroy()
  })
  const container = document.createElement('div')
  await core.init(container)
  const video = core.getRenderElement() as HTMLVideoElement
  Object.defineProperties(video, {
    duration: { configurable: true, value: 120 },
    videoWidth: { configurable: true, value: 1920 },
    videoHeight: { configurable: true, value: 1080 },
  })
  return { core, video, errors, container }
}

it.each([
  { reducedBuffer: false, ahead: 15, behind: 5 },
  { reducedBuffer: true, ahead: 6, behind: 3 },
])('按加载模式限制 MP4 前后缓冲：$ahead / $behind 秒', async ({ reducedBuffer, ahead, behind }) => {
  await setup(reducedBuffer)
  expect(boundary.options).toMatchObject({ maxBufferLength: ahead, bufferBehind: behind })
})

it('异步创建内核无需活动作用域，销毁仍移除播放信息监听', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const addListener = vi.spyOn(document, 'addEventListener')
  const removeListener = vi.spyOn(document, 'removeEventListener')
  const { core } = await setup()
  const visibilityListener = addListener.mock.calls.find(([event]) => event === 'visibilitychange')?.[1]
  expect(visibilityListener).toBeTypeOf('function')
  await core.destroy()
  expect(removeListener).toHaveBeenCalledWith('visibilitychange', visibilityListener)
  expect(warn).not.toHaveBeenCalled()
})

it('加载首段和媒体元数据都完成后恢复断点，沿用控制状态及凭证', async () => {
  const { core, video } = await setup()
  core.volume.value = 35
  core.muted.value = true
  core.playbackRate.value = 1.5
  boundary.load.mockResolvedValueOnce(24)
  const loaded = vi.fn()
  const loading = core.load('/movie.mp4', 25).then(loaded)
  await Promise.resolve()
  expect(loaded).not.toHaveBeenCalled()
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(boundary.options).toMatchObject({ media: video, preferMMS: true, enableWorker: false, reqOptions: { credentials: 'include' } })
  expect(boundary.load).toHaveBeenCalledWith(new URL('/movie.mp4', document.baseURI).href, 25)
  expect(video.currentTime).toBeGreaterThanOrEqual(24)
  expect(video.currentTime - 24).toBeLessThan(0.000003)
  expect(video.volume).toBe(0.35)
  expect(video.muted).toBe(true)
  expect(video.playbackRate).toBe(1.5)
  expect(core.duration.value).toBe(120)
  expect(core.videoWidth.value).toBe(1920)
  expect(video.play).toHaveBeenCalledOnce()
  expect(core.canplay.value).toBe(false)
  video.dispatchEvent(new Event('canplay'))
  expect(core.canplay.value).toBe(true)
})

it('暂停加载不修改自动播放偏好，元数据先到也等待首段完成', async () => {
  const { core, video } = await setup()
  let finish!: (time: number) => void
  boundary.load.mockReturnValueOnce(new Promise((resolve) => {
    finish = resolve
  }))
  const loading = core.load('/movie.mp4', 60, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(video.play).not.toHaveBeenCalled()
  finish(0)
  await loading
  expect(video.currentTime).toBe(0)
  expect(video.play).not.toHaveBeenCalled()
  expect(core.autoPlay.value).toBe(true)
  expect(video.autoplay).toBe(false)
})

it('关闭自动播放时仅有元数据也可请求播放，点击后仍能提示缓冲', async () => {
  const { core, video } = await setup()
  const loading = core.load('/movie.mp4', 0, false)
  expect(core.manualStart.value).toBe('pending')

  Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_METADATA })
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(core.manualStart.value).toBe('ready')
  expect(core.canplay.value).toBe(false)
  expect(video.play).not.toHaveBeenCalled()

  await core.togglePlay()
  expect(video.play).toHaveBeenCalledOnce()
  video.dispatchEvent(new Event('play'))
  expect(core.manualStart.value).toBe('none')
  video.dispatchEvent(new Event('waiting'))
  expect(core.isLoading.value).toBe(true)
  video.dispatchEvent(new Event('playing'))
  expect(core.isLoading.value).toBe(false)
  expect(core.canplay.value).toBe(true)
  await loading
})

it('原文件恢复非整数帧断点时沿用原生跳转的微秒保护', async () => {
  const { core, video } = await setup()
  let position = 0
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => position,
    set: (value: number) => { position = Math.trunc(value * 1e6) / 1e6 },
  })
  boundary.load.mockResolvedValueOnce(2.033333)
  const loading = core.load('/movie.mp4', 2.033333, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(video.currentTime).toBeGreaterThanOrEqual(61 / 30)
  expect(video.currentTime - 61 / 30).toBeLessThan(0.000003)
  expect(core.currentTime.value).toBe(video.currentTime)
})

it('不支持 MSE 时初始化失败且不留下 video', async () => {
  boundary.supported = false
  const core = useMp4PlayerCore({ events: new EventMitt<MediaEvents>(), logger: new Logger('test') })
  cleanups.push(async () => {
    await core.destroy()
  })
  const container = document.createElement('div')
  await expect(core.init(container)).rejects.toThrow('MP4 MediaSource is not supported')
  expect(container.children).toHaveLength(0)
  expect(core.getRenderElement()).toBeNull()
  expect(boundary.load).not.toHaveBeenCalled()
})

it.each(['AbortError', 'NotAllowedError'])('用户暂停或浏览器阻止自动播放不触发核心失败：%s', async (name) => {
  const { core, video, errors } = await setup()
  vi.mocked(video.play).mockRejectedValue(new DOMException('Playback interrupted', name))
  const loading = core.load('/movie.mp4', 0)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(errors).not.toHaveBeenCalled()
  expect(core.paused.value).toBe(true)
  expect(core.loadError.value).toBeUndefined()
})

it('核心错误同时发出事件并拒绝加载时只通知一次', async () => {
  const { core, errors } = await setup()
  const error = new Error('Range request failed')
  boundary.load.mockImplementationOnce(async () => {
    boundary.error?.(error)
    throw error
  })
  await expect(core.load('/movie.mp4', 0)).rejects.toBe(error)
  expect(errors).toHaveBeenCalledTimes(1)
  expect(core.loadError.value).toBe(error)
  expect(core.isLoading.value).toBe(false)
})

it('媒体错误和核心错误共用一次错误通知', async () => {
  const { core, video, errors } = await setup()
  boundary.load.mockReturnValueOnce(new Promise(() => {}))
  const error = new Error('Media decode failed')
  Object.defineProperty(video, 'error', { value: error })
  const loading = expect(core.load('/movie.mp4', 0)).rejects.toBe(error)
  video.dispatchEvent(new Event('error'))
  boundary.error?.(error)
  await loading
  expect(errors).toHaveBeenCalledOnce()
})

it('丢帧告警后仍会报告真正中断播放的错误', async () => {
  const { core, video, errors } = await setup()
  const loading = core.load('/movie.mp4', 0, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading

  boundary.error?.(VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
  expect(core.loadError.value).toBeUndefined()
  expect(errors.mock.calls[0][0]).toBe(VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)

  const failure = new Error('Media decode failed')
  boundary.error?.(failure)
  expect(core.loadError.value).toBe(failure)
  expect(errors.mock.calls[1][0]).toBe(failure)
})

it('元数据已到但首段未完成时，销毁仍取消整个加载', async () => {
  const { core, video } = await setup()
  boundary.load.mockReturnValueOnce(new Promise(() => {}))
  const loading = expect(core.load('/movie.mp4', 0)).rejects.toMatchObject({ name: 'AbortError' })
  video.dispatchEvent(new Event('loadedmetadata'))
  await core.destroy()
  await loading
})

it('销毁立即取消加载并屏蔽迟到事件，等待 MSE 释放后才移除 video', async () => {
  const { core, video, container, errors } = await setup()
  let release!: () => void
  boundary.destroy.mockReturnValueOnce(new Promise((resolve) => {
    release = resolve
  }))
  boundary.load.mockReturnValueOnce(new Promise(() => {}))
  const loading = expect(core.load('/movie.mp4', 30)).rejects.toMatchObject({ name: 'AbortError' })
  const lateError = boundary.error!
  const destroying = core.destroy()
  await loading
  lateError(new Error('late'))
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(errors).not.toHaveBeenCalled()
  expect(video.play).not.toHaveBeenCalled()
  expect(container.contains(video)).toBe(true)
  const again = core.destroy()
  release()
  await Promise.all([destroying, again])
  expect(boundary.destroy).toHaveBeenCalledOnce()
  expect(container.contains(video)).toBe(false)
})

it('seek 支持相同位置且在销毁时结束未完成的跳转', async () => {
  const { core, video } = await setup()
  await core.seek(0)
  const seeking = core.seek(40)
  expect(video.currentTime).toBeGreaterThanOrEqual(40)
  expect(video.currentTime - 40).toBeLessThan(0.000003)
  video.dispatchEvent(new Event('seeked'))
  await seeking
  const pending = expect(core.seek(60)).resolves.toBeUndefined()
  await core.destroy()
  await pending
})

it('原文件跳转保留预览帧边界，并使用浏览器实际接受的时间更新状态', async () => {
  const { core, video } = await setup()
  let position = 0
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => position,
    set: (value: number) => { position = Math.trunc(value * 1e6) / 1e6 },
  })
  const seeking = core.seek(2.033333)
  video.dispatchEvent(new Event('seeked'))
  await seeking
  expect(video.currentTime).toBeGreaterThanOrEqual(61 / 30)
  expect(video.currentTime - 61 / 30).toBeLessThan(0.000003)
  expect(core.currentTime.value).toBe(video.currentTime)
})

it('从零开始加载时不重复设置 currentTime，避免重复首段请求', async () => {
  const { core, video } = await setup()
  const setTime = vi.spyOn(video, 'currentTime', 'set')
  const loading = core.load('/movie.mp4', 0, false)
  video.dispatchEvent(new Event('loadedmetadata'))
  await loading
  expect(setTime).not.toHaveBeenCalled()
})

it('初始化中途销毁不会创建 MP4 内核', async () => {
  const core = useMp4PlayerCore({ events: new EventMitt<MediaEvents>(), logger: new Logger('test') })
  const container = document.createElement('div')
  const options = boundary.options
  const initialized = expect(core.init(container)).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  await initialized
  expect(boundary.options).toBe(options)
  expect(container.children).toHaveLength(0)
})
