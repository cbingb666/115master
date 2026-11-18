// @vitest-environment jsdom

import type { VideoSource } from '../../types'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { PlayerCoreType } from '../playerCore/types'
import { VIDEO_CATCH_ERROES } from '../playerCore/useCatchVideo'
import { useSwitchPlayerCore } from '../playerCore/usePlayerCore'
import { useSources } from '../useSources'

vi.mock('hls.js', () => ({ default: { isSupported: () => true } }))

vi.mock('@libmedia/avplayer', () => ({ Events: {} }))

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const original: VideoSource = { name: '原画', url: '/original', type: 'auto', extension: 'webm', quality: 100 }
const hls: VideoSource = { name: 'HLS', url: '/hls', type: 'hls', extension: 'm3u8', quality: 80 }

async function setup(sources = [original, hls]) {
  const core = {
    type: PlayerCoreType.Native,
    currentTime: 42,
    paused: true,
    canplay: false,
    play: vi.fn(async () => {
      core.paused = false
    }),
    loadError: undefined as unknown,
    init: vi.fn(async () => {}),
    load: vi.fn(async (_url: string, _lastTime?: number, autoPlay = false) => {
      core.paused = !autoPlay
      core.canplay = true
    }),
    seek: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  }
  const ctx = {
    logger: xPlayerLogger,
    refs: { playerElementRef: shallowRef(document.createElement('div')) },
    playerCore: shallowRef(core),
    rootProps: { sources: ref(sources), lastTime: 5 },
    rootPropsVm: {},
    eventMitt: new EventMitt(),
    driver: {
      switchDriver: async (type: PlayerCoreType) => {
        core.type = type
        core.paused = true
        core.canplay = false
      },
    },
  } as unknown as PlayerContext
  const scope = effectScope()
  scopes.push(scope)
  const source = scope.run(() => useSources(ctx))!
  await vi.waitFor(() => expect(core.load).toHaveBeenCalledWith('/original', 5))
  return { ctx, core, source, scope }
}

it.each([
  [VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS, 'video-track-loss'],
  [VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED, 'dropped-frames'],
])('检测异常后静默切换 HLS 并保留当前位置：%s', async (error, reason) => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const { ctx, core, source } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42, false))
  expect(confirm).not.toHaveBeenCalled()
  expect(source.recovery.value).toEqual({ kind: 'recovered', reason, cause: error })
  expect(source.current.value?.type).toBe('hls')
})

it('连续检测异常只降级一次，手动换源清除提示', async () => {
  const { ctx, core, source } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42, false))
  expect(core.load).toHaveBeenCalledTimes(2)
  await source.changeQuality(original)
  expect(source.recovery.value).toBeUndefined()
})

it('没有 HLS 时保留错误反馈，不显示已降级提示', async () => {
  const { ctx, source } = await setup([original])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  expect(source.fatalError.value).toBe(VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
  expect(source.recovery.value).toBeUndefined()
  expect(source.current.value?.type).toBe('auto')
})

it('播放器销毁后不再处理检测事件', async () => {
  const { ctx, core, scope } = await setup()
  scope.stop()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  await Promise.resolve()
  expect(core.load).toHaveBeenCalledTimes(1)
})

it.each([
  VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS,
  VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED,
])('用户播放后触发降级，新播放器继续播放：%s', async (error) => {
  const { ctx, core } = await setup()
  await core.play()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42, true))
  expect(core.paused).toBe(false)
})

it('暂停时触发降级仍保持暂停', async () => {
  const { ctx, core } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42, false))
  expect(core.paused).toBe(true)
  expect(core.play).not.toHaveBeenCalled()
})

it('驱动销毁清理事件后，换回原画仍能检测并自动降级', async () => {
  const { ctx, core, source } = await setup()
  const switchDriver = ctx.driver.switchDriver
  ctx.driver.switchDriver = async (type) => {
    ctx.eventMitt.emitter.all.clear()
    await switchDriver(type)
  }
  await source.changeQuality(original)
  await core.play()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42, true))
  expect(core.paused).toBe(false)
})

it('上一集初始化迟到时不能覆盖已经加载的当前视频', async () => {
  const { ctx, core } = await setup()
  let finish!: () => void
  core.init.mockReturnValueOnce(new Promise<void>((resolve) => {
    finish = resolve
  }))
  ctx.rootProps.sources.value = [{ ...original, url: '/A' }]
  await vi.waitFor(() => expect(core.init).toHaveBeenCalledTimes(2))

  ctx.rootProps.sources.value = []
  await nextTick()
  ctx.rootProps.sources.value = [{ ...original, url: '/B' }]
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/B', 5))
  finish()
  await nextTick()

  expect(core.load).toHaveBeenLastCalledWith('/B', 5)
  expect(core.load).not.toHaveBeenCalledWith('/A', expect.anything())
})

it('前一次内核切换尚未结束时，最新视频仍能完成加载', async () => {
  vi.useFakeTimers()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const container = document.createElement('div')
  const ctx = {
    logger: xPlayerLogger,
    refs: { playerElementRef: shallowRef(container) },
    playerCore: shallowRef(),
    rootProps: { sources: ref<VideoSource[]>([]), lastTime: 0 },
    rootPropsVm: { muted: ref(false), playbackRate: ref(1), volume: ref(50), autoPlay: ref(false) },
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext
  const scope = effectScope()
  scopes.push(scope)
  ctx.driver = useSwitchPlayerCore(ctx)
  scope.run(() => useSources(ctx))

  try {
    ctx.rootProps.sources.value = [{ ...original, url: '/A' }]
    await nextTick()
    ctx.rootProps.sources.value = [{ ...original, url: '/B' }]
    await nextTick()
    await vi.runAllTimersAsync()

    expect(container.querySelector('video')?.getAttribute('src')).toBe('/B')
  }
  finally {
    scope.stop()
    await ctx.playerCore.value?.destroy()
  }
})

it('原生 HLS 回退读到元数据后继续等待可播放事件', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably')
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const container = document.createElement('div')
  const ctx = {
    logger: xPlayerLogger,
    refs: { playerElementRef: shallowRef(container) },
    playerCore: shallowRef(),
    rootProps: { sources: ref([hls]), lastTime: 0 },
    rootPropsVm: { muted: ref(false), playbackRate: ref(1), volume: ref(50), autoPlay: ref(false) },
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext
  const { switchDriver } = useSwitchPlayerCore(ctx)
  const error = new Error('HLS.js 无法初始化')
  ctx.driver = {
    switchDriver: async (type) => {
      if (type === PlayerCoreType.Hls)
        throw error
      await switchDriver(type)
    },
  }
  const scope = effectScope()
  scopes.push(scope)
  const source = scope.run(() => useSources(ctx))!

  try {
    const video = await vi.waitFor(() => {
      const element = container.querySelector('video')
      expect(element?.getAttribute('src')).toBe('/hls')
      return element!
    })
    video.dispatchEvent(new Event('loadedmetadata'))
    await nextTick()
    expect(source.recovery.value?.kind).toBe('switching')
    expect(source.fatalError.value).toBeUndefined()

    video.dispatchEvent(new Event('canplay'))
    await vi.waitFor(() => expect(source.recovery.value).toEqual({ kind: 'recovered', reason: 'playback-failed', cause: error }))
    expect(video.paused).toBe(true)
  }
  finally {
    scope.stop()
    await ctx.playerCore.value?.destroy()
  }
})

it('离开播放器后，待执行的内核切换不会重新加载视频', async () => {
  const { core, source, scope } = await setup()
  vi.useFakeTimers()

  const pending = source.switchPlayerCore(PlayerCoreType.Native)
  scope.stop()
  await vi.advanceTimersByTimeAsync(300)
  await pending

  expect(core.load).toHaveBeenCalledTimes(1)
})

it.each(['clear', 'dispose'] as const)('%s 后迟到的初始化不再加载视频', async (action) => {
  const { ctx, core, scope } = await setup()
  let finish!: () => void
  core.init.mockReturnValueOnce(new Promise<void>((resolve) => {
    finish = resolve
  }))
  ctx.rootProps.sources.value = [{ ...original, url: '/A' }]
  await vi.waitFor(() => expect(core.init).toHaveBeenCalledTimes(2))

  if (action === 'clear')
    ctx.rootProps.sources.value = []
  else
    scope.stop()
  await nextTick()
  finish()
  await nextTick()

  expect(core.load).toHaveBeenCalledTimes(1)
})

it('上一集初始化迟到的错误不会切回上一集转码源', async () => {
  const { ctx, core } = await setup()
  let fail!: (error: Error) => void
  core.init.mockReturnValueOnce(new Promise<void>((_, reject) => {
    fail = reject
  }))
  ctx.rootProps.sources.value = [{ ...original, url: '/A' }, { ...hls, url: '/A-hls' }]
  await vi.waitFor(() => expect(core.init).toHaveBeenCalledTimes(2))
  ctx.rootProps.sources.value = [{ ...original, url: '/B' }]
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/B', 5))

  fail(new Error('A 初始化失败'))
  await nextTick()

  expect(core.load).toHaveBeenLastCalledWith('/B', 5)
  expect(core.load).not.toHaveBeenCalledWith('/A-hls', expect.anything())
})
