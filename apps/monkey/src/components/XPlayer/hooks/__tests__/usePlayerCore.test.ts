import type { Subtitle, VideoSource } from '../../types'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { PlayerCoreType } from '../playerCore/types'
import { useSwitchPlayerCore } from '../playerCore/usePlayerCore'
import { usePlayerCoreState } from '../playerCore/usePlayerCoreState'
import { useSubtitles } from '../useSubtitles'

vi.mock('../playerCore/useNativePlayerCore', () => ({
  useNativePlayerCore: () => createCore(PlayerCoreType.Native),
}))
vi.mock('../playerCore/useHlsPlayerCore', () => ({
  useHlsPlayerCore: () => createCore(PlayerCoreType.Hls),
}))
vi.mock('../playerCore/useMp4PlayerCore', () => ({
  useMp4PlayerCore: () => createCore(PlayerCoreType.Mp4),
}))
vi.mock('../playerCore/useAvPlayerCore', () => ({
  useAvPlayerCore: () => createCore(PlayerCoreType.AvPlayer),
}))

const contexts: PlayerContext[] = []
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.playerCore.value?.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})

function createCore(type: PlayerCoreType) {
  return {
    ...usePlayerCoreState(),
    type,
    play: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    setVolume: vi.fn(),
    seek: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  }
}

function setup() {
  const callbacks = {
    onCanplay: vi.fn(),
    onTimeupdate: vi.fn(),
    onSeeking: vi.fn(),
    onSeeked: vi.fn(),
    onEnded: vi.fn(),
    onError: vi.fn(),
  }
  const ctx = {
    rootProps: {
      ...callbacks,
      subtitles: ref<Subtitle[]>([]),
      sources: ref<VideoSource[]>([]),
      subtitlesReady: ref(true),
      subtitlesLoading: ref(false),
    },
    rootPropsVm: {
      muted: ref(false),
      playbackRate: ref(1),
      volume: ref(60),
      autoPlay: ref(false),
    },
    playerCore: shallowRef(),
    eventMitt: new EventMitt(),
    controls: { wake: vi.fn() },
    logger: {
      error: vi.fn(),
      sub: () => ({ warn: vi.fn(), info: vi.fn(), log: vi.fn(), error: vi.fn() }),
    },
  } as unknown as PlayerContext
  contexts.push(ctx)
  const scope = effectScope()
  scopes.push(scope)
  ctx.subtitles = scope.run(() => useSubtitles(ctx))!
  ctx.driver = useSwitchPlayerCore(ctx)
  return { ctx, callbacks }
}

function emitMediaEvents(ctx: PlayerContext) {
  ctx.eventMitt.emit(EVENTS.CANPLAY, ctx)
  ctx.eventMitt.emit(EVENTS.TIMEUPDATE, ctx)
  ctx.eventMitt.emit(EVENTS.SEEKING, ctx)
  ctx.eventMitt.emit(EVENTS.SEEKED, ctx)
  ctx.eventMitt.emit(EVENTS.ENDED, ctx)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('媒体错误')])
}

it.each([
  [PlayerCoreType.AvPlayer, PlayerCoreType.Hls],
  [PlayerCoreType.Hls, PlayerCoreType.Native],
  [PlayerCoreType.Native, PlayerCoreType.Native],
  [PlayerCoreType.Mp4, PlayerCoreType.Native],
  [PlayerCoreType.Hls, PlayerCoreType.Mp4],
])('从 %s 切换到 %s 以及销毁重建后仍能打开字幕侧栏', async (initial, next) => {
  const { ctx } = setup()
  await ctx.driver.switchDriver(initial)
  ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
  expect(ctx.subtitles.panelOpen.value).toBe(true)
  ctx.subtitles.closePanel()

  await ctx.driver.switchDriver(next)
  expect(ctx.playerCore.value?.type).toBe(next)
  ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
  expect(ctx.subtitles.panelOpen.value).toBe(true)
  ctx.subtitles.closePanel()

  await ctx.playerCore.value?.destroy()
  ctx.playerCore.value = undefined
  await ctx.driver.switchDriver(next)
  ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
  expect(ctx.subtitles.panelOpen.value).toBe(true)
})

it('反复换核不重复通知媒体回调，销毁只移除自身回调并保留其他媒体监听', async () => {
  const { ctx, callbacks } = setup()
  const externalCanplay = vi.fn()
  const externalError = vi.fn()
  ctx.eventMitt.on(EVENTS.CANPLAY, externalCanplay)
  ctx.eventMitt.on(EVENTS.ERROR, externalError)
  const drivers = [PlayerCoreType.AvPlayer, PlayerCoreType.Hls, PlayerCoreType.Mp4, PlayerCoreType.Native, PlayerCoreType.AvPlayer]

  for (const [index, driver] of drivers.entries()) {
    await ctx.driver.switchDriver(driver)
    emitMediaEvents(ctx)
    for (const callback of Object.values(callbacks))
      expect(callback).toHaveBeenCalledTimes(index + 1)
    expect(externalCanplay).toHaveBeenCalledTimes(index + 1)
    expect(externalError).toHaveBeenCalledTimes(index + 1)
  }

  await ctx.playerCore.value?.destroy()
  ctx.playerCore.value = undefined
  emitMediaEvents(ctx)
  for (const callback of Object.values(callbacks))
    expect(callback).toHaveBeenCalledTimes(drivers.length)
  expect(externalCanplay).toHaveBeenCalledTimes(drivers.length + 1)
  expect(externalError).toHaveBeenCalledTimes(drivers.length + 1)
})

it('媒体回调属性改变后，销毁仍移除注册时的旧回调并保留外部监听', async () => {
  const { ctx, callbacks } = setup()
  const externalCanplay = vi.fn()
  const replacementCanplay = vi.fn()
  ctx.eventMitt.on(EVENTS.CANPLAY, externalCanplay)
  await ctx.driver.switchDriver(PlayerCoreType.Native)
  ctx.eventMitt.emit(EVENTS.CANPLAY, ctx)
  expect(callbacks.onCanplay).toHaveBeenCalledOnce()

  ctx.rootProps.onCanplay = replacementCanplay
  await ctx.playerCore.value?.destroy()
  ctx.playerCore.value = undefined
  ctx.eventMitt.emit(EVENTS.CANPLAY, ctx)
  expect(callbacks.onCanplay).toHaveBeenCalledOnce()
  expect(replacementCanplay).not.toHaveBeenCalled()
  expect(externalCanplay).toHaveBeenCalledTimes(2)
})

it.each([PlayerCoreType.Mp4, PlayerCoreType.Hls])('%s 跳转直接转发到底层核心且不触发额外暂停', async (driver) => {
  const { ctx } = setup()
  await ctx.driver.switchDriver(driver)
  const core = ctx.playerCore.value!
  core.duration = 100
  core.paused = false
  await core.seek(42)
  expect(core.seek).toHaveBeenCalledWith(42)
  expect(core.pause).not.toHaveBeenCalled()
})
