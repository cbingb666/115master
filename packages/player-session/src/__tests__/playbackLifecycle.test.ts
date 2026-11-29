import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '../index.js'
import { deferred, hls, loaded, original, setup } from './playbackSessionFixture.js'

it.each(['resolve', 'reject'] as const)('上一集的初始化迟到（%s）时，保留当前视频', async (outcome) => {
  const { drivers, sources, session, configureNextDriver } = setup({ sources: [] })
  const init = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.init.mockReturnValueOnce(init.promise))
  sources.value = [{ ...original, url: '/old-episode' }, hls]
  await expect.poll(() => drivers[0]?.adapter.init.mock.calls.length, { interval: 1 }).toBe(1)

  sources.value = []
  await nextTick()
  sources.value = [{ ...original, url: '/current-episode' }]
  const current = await loaded(drivers, 2)
  expect(current.adapter.load).toHaveBeenCalledWith('/current-episode', 5)

  if (outcome === 'resolve')
    init.resolve()
  else
    init.reject(new Error('旧视频初始化失败'))
  await nextTick()

  expect(drivers).toHaveLength(2)
  expect(drivers[0].adapter.load).not.toHaveBeenCalled()
  expect(session.current.value?.url).toBe('/current-episode')
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toBeUndefined()
})

it.each(['clear', 'unmount'])('%s 后已开始的初始化可以结束，视频保持卸载', async (action) => {
  const { scope, sources, session, drivers, configureNextDriver } = setup()
  const init = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.init.mockReturnValueOnce(init.promise))
  await expect.poll(() => drivers[0]?.adapter.init.mock.calls.length, { interval: 1 }).toBe(1)

  if (action === 'clear')
    sources.value = []
  else
    scope.stop()
  await expect.poll(() => session.playerCore.value, { interval: 1 }).toBeUndefined()
  init.resolve()
  await nextTick()

  expect(drivers).toHaveLength(1)
  expect(drivers[0].adapter.load).not.toHaveBeenCalled()
  expect(drivers[0].adapter.destroy).toHaveBeenCalledOnce()
})

it.each(['clear', 'replace'])('%s 片源后忽略上一集迟到的加载与可播放事件', async (action) => {
  const { sources, mediaId, session, drivers, configureNextDriver, onEvent } = setup()
  const initial = await loaded(drivers, 1)
  const load = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(load.promise))
  initial.events.emit(EVENTS.ERROR, new Error('上一集播放失败'))
  const old = await loaded(drivers, 2)
  expect(session.recovery.value?.kind).toBe('switching')

  mediaId.value = 'episode-2'
  sources.value = action === 'clear' ? [] : [{ ...original, url: '/current-episode' }]
  old.events.emit(EVENTS.CANPLAY, undefined)
  await nextTick()
  if (action === 'replace')
    await loaded(drivers, 3)
  old.adapter.canplay.value = true
  old.events.emit(EVENTS.CANPLAY, undefined)
  load.resolve()
  await nextTick()

  expect(session.current.value?.url).toBe(action === 'clear' ? undefined : '/current-episode')
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toBeUndefined()
  expect(onEvent).toHaveBeenCalledOnce()
  expect(onEvent).toHaveBeenLastCalledWith(expect.objectContaining({ kind: EVENTS.ERROR, mediaId: 'episode-1' }))
})

it('最新手动画质在旧内核销毁后生效，跳过等待中的画质', async () => {
  const { session, drivers, preferences } = setup()
  const { adapter } = await loaded(drivers, 1)
  adapter.currentTime.value = 42
  const destroy = deferred()
  adapter.destroy.mockReturnValueOnce(destroy.promise)
  const previous = session.changeQuality(hls)
  const latestSource = { ...original, url: '/latest', quality: 90 }
  let latest: Promise<void> | undefined
  try {
    await expect.poll(() => adapter.destroy.mock.calls.length, { interval: 1 }).toBe(1)
    latest = session.changeQuality(latestSource)
  }
  finally {
    destroy.resolve()
  }
  await Promise.all([previous, latest])

  expect(drivers).toHaveLength(2)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(latestSource.url, 42, false)
  expect(session.current.value).toEqual(latestSource)
  expect(preferences.quality.value).toBe(latestSource.quality)
})

it('切换到新源时旧内核的事件和迟到的加载拒绝不会替换它', async () => {
  const { session, drivers, configureNextDriver, onEvent } = setup()
  await loaded(drivers, 1)
  const load = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(load.promise))
  const pending = session.changeQuality({ ...original, url: '/old-selection' })
  const old = await loaded(drivers, 2)
  const latest = session.changeQuality({ ...original, url: '/latest-selection' })
  old.events.emit(EVENTS.ERROR, new Error('旧内核迟到事件'))
  await latest
  load.reject(new Error('旧内核迟到拒绝'))
  await pending

  expect(drivers).toHaveLength(3)
  expect(drivers[2].adapter.load).toHaveBeenCalledWith('/latest-selection', 5, false)
  expect(session.current.value?.url).toBe('/latest-selection')
  expect(session.fatalError.value).toBeUndefined()
  expect(onEvent).not.toHaveBeenCalled()
})

it('清空片源后立即卸载且释放尚未完成时，同一内核只销毁一次', async () => {
  const { scope, sources, session, drivers, onEvent } = setup()
  const { adapter, events } = await loaded(drivers, 1)
  const destroy = deferred()
  adapter.destroy.mockReturnValueOnce(destroy.promise)
  sources.value = []
  try {
    await expect.poll(() => adapter.destroy.mock.calls.length, { interval: 1 }).toBe(1)
    scope.stop()
    events.emit(EVENTS.ERROR, VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
  }
  finally {
    destroy.resolve()
  }
  await session.dispose()

  expect(adapter.destroy).toHaveBeenCalledOnce()
  expect(session.playerCore.value).toBeUndefined()
  expect(session.current.value).toBeNull()
  expect(onEvent).not.toHaveBeenCalled()
})

it('卸载后待执行的手动换核不会重新加载视频', async () => {
  const { session, scope, drivers } = setup()
  await loaded(drivers, 1)
  vi.useFakeTimers()

  const pending = session.switchPlayerCore(PlayerCoreType.Native)
  scope.stop()
  await vi.runAllTimersAsync()
  await pending
  await session.dispose()

  expect(drivers).toHaveLength(1)
  expect(drivers[0].adapter.destroy).toHaveBeenCalledOnce()
})

it('每次换源后只将当前内核的事件转发给页面和会话监听者', async () => {
  const { session, drivers, sources, mediaId, onEvent } = setup()
  const canplay = vi.fn()
  session.events.on(EVENTS.CANPLAY, canplay)
  let previous = await loaded(drivers, 1)
  const emitEvents = (events: typeof previous.events) => {
    events.emit(EVENTS.CANPLAY, undefined)
    events.emit(EVENTS.TIMEUPDATE, undefined)
    events.emit(EVENTS.SEEKING, undefined)
    events.emit(EVENTS.SEEKED, undefined)
    events.emit(EVENTS.ENDED, undefined)
  }
  const kinds = [EVENTS.CANPLAY, EVENTS.TIMEUPDATE, EVENTS.SEEKING, EVENTS.SEEKED, EVENTS.ENDED]

  emitEvents(previous.events)
  expect(onEvent.mock.calls).toEqual(kinds.map(kind => [{ kind, mediaId: 'episode-1', seconds: 5 }]))
  for (const count of [2, 3]) {
    onEvent.mockClear()
    mediaId.value = `episode-${count}`
    sources.value = [{ ...original, url: `/video-${count}` }]
    emitEvents(previous.events)
    expect(onEvent).not.toHaveBeenCalled()

    const active = await loaded(drivers, count)
    active.adapter.currentTime.value = count * 10
    emitEvents(previous.events)
    emitEvents(active.events)
    expect(onEvent.mock.calls).toEqual(kinds.map(kind => [{ kind, mediaId: `episode-${count}`, seconds: count * 10 }]))
    expect(canplay).toHaveBeenCalledTimes(count)
    previous = active
  }

  onEvent.mockClear()
  await session.dispose()
  emitEvents(previous.events)
  expect(onEvent).not.toHaveBeenCalled()
  expect(canplay).toHaveBeenCalledTimes(3)
})

it.each([PlayerCoreType.Mp4, PlayerCoreType.Hls])('%s 跳转直接交给内核并保持播放', async (type) => {
  const { session, drivers } = setup({ sources: [type === PlayerCoreType.Hls ? hls : original], preferredCore: PlayerCoreType.Mp4, autoPlay: true })
  const { adapter } = await loaded(drivers, 1)
  adapter.duration.value = 100
  expect(adapter.type).toBe(type)
  await expect(session.playerCore.value?.seek(42)).resolves.toBe('completed')
  expect(adapter.seek).toHaveBeenCalledExactlyOnceWith(42)
  expect(adapter.pause).not.toHaveBeenCalled()
  expect(session.playerCore.value?.paused).toBe(false)
})

it.each(['replace', 'clear', 'unmount'])('%s 使尚未完成的跳转返回取消结果', async (action) => {
  const { session, drivers, sources, scope } = setup()
  const { adapter } = await loaded(drivers, 1)
  const seek = deferred()
  adapter.seek.mockReturnValueOnce(seek.promise)
  const core = session.playerCore.value!
  const pending = core.seek(42)
  expect(adapter.seek).toHaveBeenCalledExactlyOnceWith(42)

  try {
    if (action === 'replace') {
      await session.changeQuality(hls)
    }
    else if (action === 'clear') {
      sources.value = []
      await nextTick()
    }
    else {
      scope.stop()
    }
    await expect(pending).resolves.toBe('cancelled')
    await expect(core.seek(12)).resolves.toBe('cancelled')
    expect(adapter.seek).toHaveBeenCalledOnce()
  }
  finally {
    seek.reject(new Error('已释放的内核拒绝了跳转'))
  }
})

it('临时倍速可跨画质切换，结束加速或切集后恢复已保存倍速', async () => {
  const { session, drivers, sources, mediaId, preferences } = setup()
  preferences.playbackRate.value = 1.5
  const initial = await loaded(drivers, 1)
  expect(session.playerCore.value?.playbackRate).toBe(1.5)
  session.setTemporaryPlaybackRate(3)
  expect(initial.adapter.playbackRate.value).toBe(3)
  expect(preferences.playbackRate.value).toBe(1.5)

  await session.changeQuality(hls)
  expect(session.playerCore.value?.playbackRate).toBe(3)
  session.setTemporaryPlaybackRate()
  expect(session.playerCore.value?.playbackRate).toBe(1.5)

  session.playerCore.value?.setPlaybackRate(1.25)
  expect(preferences.playbackRate.value).toBe(1.25)
  session.setTemporaryPlaybackRate(2)
  expect(session.playerCore.value?.playbackRate).toBe(2)
  expect(preferences.playbackRate.value).toBe(1.25)

  mediaId.value = 'episode-2'
  sources.value = [{ ...original, url: '/next-episode' }]
  const next = await loaded(drivers, 3)
  expect(next.adapter.playbackRate.value).toBe(1.25)
  expect(preferences.playbackRate.value).toBe(1.25)
})

it('最后一个内核报错时取消进行中和后续的跳转', async () => {
  const { session, drivers } = setup({ sources: [{ ...original, extension: 'webm' }] })
  const { adapter, events } = await loaded(drivers, 1)
  const finish = deferred()
  adapter.seek.mockReturnValueOnce(finish.promise)
  const core = session.playerCore.value!
  const pending = core.seek(42)
  events.emit(EVENTS.ERROR, new Error('视频无法继续解码'))
  finish.resolve()

  await expect(pending).resolves.toBe('cancelled')
  await expect(core.seek(15)).resolves.toBe('cancelled')
  expect(adapter.seek).toHaveBeenCalledOnce()
  expect(session.fatalError.value).toBeInstanceOf(Error)
})

it('新跳转替换尚未完成的目标时，只有最新命令报告成功', async () => {
  const { session, drivers } = setup()
  const { adapter } = await loaded(drivers, 1)
  const first = deferred()
  const latest = deferred()
  adapter.seek.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise)
  const core = session.playerCore.value!
  const previous = core.seek(30)
  const current = core.seek(45)

  await expect(previous).resolves.toBe('cancelled')
  first.resolve()
  latest.resolve()
  await expect(current).resolves.toBe('completed')
  expect(adapter.seek.mock.calls).toEqual([[30], [45]])
})
