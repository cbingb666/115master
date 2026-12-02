import type { VideoSource } from '../index.js'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '../index.js'
import { deferred, hls, loaded, original, setup } from './playbackSessionFixture.js'

const nativeSource = { ...original, extension: 'webm' }

it.each(['加载中', '播放中'])('后备原画到达时保留%s的 HLS，并允许手动切换', async (stage) => {
  const fallback = deferred<VideoSource[]>()
  const loading = deferred()
  const { session, drivers, configureNextDriver } = setup({ sources: [hls], fallbackSources: fallback.promise })
  if (stage === '加载中')
    configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(loading.promise))
  const { adapter } = await loaded(drivers, 1)
  const core = session.playerCore.value
  expect(adapter.load).toHaveBeenCalledWith(hls.url, 5)

  fallback.resolve([nativeSource])
  await fallback.promise
  await nextTick()
  expect(session.list.value).toEqual([nativeSource, hls])
  expect(session.playerCore.value).toBe(core)
  expect(adapter.destroy).not.toHaveBeenCalled()
  expect(adapter.load).toHaveBeenCalledOnce()

  loading.resolve()
  await session.changeQuality(nativeSource)
  const next = await loaded(drivers, 2)
  expect(next.adapter.load).toHaveBeenCalledWith(nativeSource.url, 5, false)
})

it('首选内核报错后等待后备，事件和加载拒绝触发同一次回退', async () => {
  const fallback = deferred<VideoSource[]>()
  const { session, drivers, configureNextDriver } = setup({
    sources: [nativeSource],
    fallbackSources: fallback.promise,
    autoPlay: true,
  })
  const cause = new Error('首选源无法播放')
  configureNextDriver.mockImplementationOnce(({ adapter, events }) => {
    adapter.load.mockImplementationOnce(async () => {
      events.emit(EVENTS.ERROR, cause)
      throw cause
    })
  })
  await loaded(drivers, 1)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toEqual({ kind: 'switching', reason: 'playback-failed', cause })

  fallback.resolve([hls])
  const next = await loaded(drivers, 2)
  expect(next.adapter.load).toHaveBeenCalledWith(hls.url, 5, true)
  expect(session.recovery.value?.kind).toBe('recovered')
  expect(session.fatalError.value).toBeUndefined()
})

it('首选 HLS 没有兼容内核时，等待后备原画再播放', async () => {
  const fallback = deferred<VideoSource[]>()
  const { session, drivers } = setup({
    sources: [hls],
    fallbackSources: fallback.promise,
    support: { hls: false },
  })
  await nextTick()
  expect(drivers).toHaveLength(0)
  expect(session.recovery.value).toMatchObject({ kind: 'switching', reason: 'source-unavailable' })
  expect(session.fatalError.value).toBeUndefined()

  fallback.resolve([nativeSource])
  const { adapter } = await loaded(drivers, 1)
  expect(adapter.load).toHaveBeenCalledWith(nativeSource.url, 5)
  expect(session.recovery.value).toMatchObject({ kind: 'recovered', reason: 'source-unavailable' })
})

it.each([true, false])('首选内核丢帧后等待后备，同时保存播放进度（有后备 %s）', async (available) => {
  const fallback = deferred<VideoSource[]>()
  const { session, drivers } = setup({ sources: [nativeSource], fallbackSources: fallback.promise, autoPlay: true })
  const { adapter, events } = await loaded(drivers, 1)
  const cause = VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED
  events.emit(EVENTS.ERROR, cause)
  expect(session.recovery.value).toMatchObject({ kind: 'degraded', reason: 'dropped-frames' })
  expect(adapter.destroy).not.toHaveBeenCalled()
  adapter.currentTime.value = 12

  fallback.resolve(available ? [hls] : [])
  if (available) {
    const { adapter: next } = await loaded(drivers, 2)
    expect(next.load).toHaveBeenCalledWith(hls.url, 12, true)
    expect(session.recovery.value).toEqual({ kind: 'recovered', reason: 'dropped-frames', cause })
  }
  else {
    await fallback.promise
    await nextTick()
    expect(session.recovery.value).toEqual({ kind: 'degraded', reason: 'dropped-frames', cause })
    expect(drivers).toHaveLength(1)
  }
})

it('接管快览后继续使用原内核，失败时可以切到后备片源', async () => {
  const fallback = deferred<VideoSource[]>()
  const preview = setup({ sources: [nativeSource] })
  const { adapter, events } = await loaded(preview.drivers, 1)
  const { session, drivers } = setup({
    sources: [nativeSource],
    fallbackSources: fallback.promise,
    preparedPlayback: preview.session.releasePlayback(),
  })
  await vi.waitFor(() => expect(session.playerCore.value?.type).toBe(PlayerCoreType.Native), { interval: 1 })
  fallback.resolve([hls])
  await fallback.promise
  await nextTick()
  expect(session.playerCore.value?.type).toBe(PlayerCoreType.Native)
  expect(adapter.destroy).not.toHaveBeenCalled()
  expect(drivers).toHaveLength(0)

  events.emit(EVENTS.ERROR, new Error('快览内核无法继续播放'))
  const next = await loaded(drivers, 1)
  expect(next.adapter.load).toHaveBeenCalledWith(hls.url, 5, false)
})

it.each(['切集', '销毁'])('%s时取消等待中的回退并忽略迟到片源', async (action) => {
  const fallback = deferred<VideoSource[]>()
  const { session, drivers, sources, mediaId, fallbackSources } = setup({
    sources: [nativeSource],
    fallbackSources: fallback.promise,
  })
  const { events } = await loaded(drivers, 1)
  events.emit(EVENTS.ERROR, new Error('上一集的首选内核无法播放'))
  expect(session.fatalError.value).toBeUndefined()

  const nextSource = { ...nativeSource, url: '/next' }
  if (action === '切集') {
    fallbackSources.value = undefined
    mediaId.value = 'episode-2'
    sources.value = [nextSource]
    await loaded(drivers, 2)
  }
  else {
    await session.dispose()
  }
  fallback.resolve([hls])
  await fallback.promise
  await nextTick()

  expect(session.list.value).toEqual(action === '切集' ? [nextSource] : [nativeSource])
  expect(drivers).toHaveLength(action === '切集' ? 2 : 1)
  expect(session.current.value).toEqual(action === '切集' ? nextSource : nativeSource)
})

it('后备请求被拒绝时，保留首选播放失败的原因', async () => {
  const fallback = deferred<VideoSource[]>()
  const { session, drivers } = setup({ sources: [nativeSource], fallbackSources: fallback.promise })
  const { events } = await loaded(drivers, 1)
  const cause = new Error('首选视频失败')
  events.emit(EVENTS.ERROR, cause)
  expect(session.fatalError.value).toBeUndefined()

  fallback.reject(new Error('后备请求失败'))
  await expect.poll(() => session.fatalError.value).toBe(cause)
  expect(drivers).toHaveLength(1)
})
