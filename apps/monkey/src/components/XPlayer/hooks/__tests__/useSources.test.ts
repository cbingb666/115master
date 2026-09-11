// @vitest-environment jsdom

import type { VideoSource } from '../../types'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { PlayerCoreType } from '../playerCore/types'
import { VIDEO_CATCH_ERROES } from '../playerCore/useCatchVideo'
import { useSources } from '../useSources'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})

const original: VideoSource = { name: '原画', url: '/original', type: 'auto', extension: 'mp4', quality: 100 }
const hls: VideoSource = { name: 'HLS', url: '/hls', type: 'hls', extension: 'm3u8', quality: 80 }

async function setup(sources = [original, hls]) {
  const core = {
    type: PlayerCoreType.Native,
    currentTime: 42,
    paused: true,
    play: vi.fn(async () => {
      core.paused = false
    }),
    loadError: undefined as unknown,
    init: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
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
  [VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS, '视频轨道丢失'],
  [VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED, '视频严重丢帧'],
])('检测异常后静默切换 HLS 并保留当前位置：%s', async (error, reason) => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const { ctx, core, source } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42))
  expect(confirm).not.toHaveBeenCalled()
  expect(source.warning.value).toContain(reason)
  expect(source.current.value?.type).toBe('hls')
})

it('连续检测异常只降级一次，手动换源清除提示', async () => {
  const { ctx, core, source } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42))
  expect(core.load).toHaveBeenCalledTimes(2)
  await source.changeQuality(original)
  expect(source.warning.value).toBe('')
})

it('没有 HLS 时保留错误反馈，不显示已降级提示', async () => {
  const { ctx, core, source } = await setup([original])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  expect(core.loadError).toBe(VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
  expect(source.warning.value).toBe('')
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
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42))
  expect(core.paused).toBe(false)
})

it('暂停时触发降级仍保持暂停', async () => {
  const { ctx, core } = await setup()
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS])
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42))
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
  await vi.waitFor(() => expect(core.load).toHaveBeenLastCalledWith('/hls', 42))
  expect(core.paused).toBe(false)
})
