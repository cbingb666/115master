import { expect, it } from 'vitest'
import { nextTick } from 'vue'
import { EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '../index.js'
import { deferred, hls, loaded, original, setup } from './playbackSessionFixture.js'

const { AvPlayer, Mp4, Native, Hls } = PlayerCoreType
const { VIDEO_TRACK_LOSS, VIDEO_FRAMED_DROPPED } = VIDEO_CATCH_ERROES

it.each([
  ['MP4', 'auto', AvPlayer],
  ['MOV', 'auto', AvPlayer],
  ['MP4', Native, Native],
  ['MOV', Native, Native],
  ['MKV', Native, Native],
  ['mp4', Mp4, Mp4],
  ['MOV', Mp4, Mp4],
  ['AVI', Mp4, AvPlayer],
  ['mp4', AvPlayer, AvPlayer],
  ['MOV', AvPlayer, AvPlayer],
  ['webm', Mp4, Native],
  ['mkv', AvPlayer, AvPlayer],
] as const)('按片源扩展名和偏好选择内核（%s，%s）', async (extension, preferredCore, expected) => {
  const { drivers } = setup({ sources: [{ ...original, extension }], preferredCore })
  const { adapter } = await loaded(drivers, 1)
  expect(adapter.type).toBe(expected)
  expect(adapter.load).toHaveBeenCalledWith(original.url, 5)
})

it.each(['rm', 'RMVB', 'wmv', 'ASF', 'iso', 'ISO'])('%s 使用 AvPlayer，解码失败后回退到 HLS', async (extension) => {
  const { drivers } = setup({ sources: [{ ...original, extension }, hls] })
  const { adapter, events } = await loaded(drivers, 1)
  expect(adapter.type).toBe(AvPlayer)
  expect(adapter.load).toHaveBeenCalledWith(original.url, 5)
  adapter.currentTime.value = 42
  events.emit(EVENTS.ERROR, new Error('解码失败'))

  const fallback = await loaded(drivers, 2)
  expect(fallback.adapter.type).toBe(Hls)
  expect(fallback.adapter.load).toHaveBeenCalledWith(hls.url, 42, false)
})

it.each(['mp4', 'mov'])('标为 HLS 的 %s 片源按 HLS 播放', async (extension) => {
  const { drivers } = setup({ sources: [{ ...hls, extension }], preferredCore: Mp4 })
  const { adapter } = await loaded(drivers, 1)
  expect(adapter.type).toBe(Hls)
  expect(adapter.load).toHaveBeenCalledWith(hls.url, 5)
})

it.each([
  [AvPlayer, 'mp4', [AvPlayer, Mp4, Native, Hls]],
  [AvPlayer, 'MOV', [AvPlayer, Mp4, Native, Hls]],
  [Mp4, 'mp4', [Mp4, AvPlayer, Native, Hls]],
  [Mp4, 'MOV', [Mp4, AvPlayer, Native, Hls]],
  [Native, 'MP4', [Native, AvPlayer, Mp4, Hls]],
  [Native, 'MKV', [Native, AvPlayer, Hls]],
] as const)('首选 %s 播放 %s 失败后，按顺序回退并保留进度和暂停', async (preferredCore, extension, chain) => {
  const { drivers, preferences } = setup({ sources: [{ ...original, extension }, hls], autoPlay: true, preferredCore })
  const initial = await loaded(drivers, 1)
  initial.adapter.currentTime.value = 37
  await initial.adapter.pause()

  for (const [index, type] of chain.entries()) {
    const { adapter, events } = await loaded(drivers, index + 1)
    expect(adapter.type).toBe(type)
    if (index > 0)
      expect(adapter.load).toHaveBeenCalledWith(type === Hls ? hls.url : original.url, 37, false)
    expect(adapter.currentTime.value).toBe(37)
    expect(adapter.paused.value).toBe(true)
    if (index < chain.length - 1)
      events.emit(EVENTS.ERROR, new Error('播放失败'))
  }
  expect(preferences.autoPlay.value).toBe(true)
})

it.each([
  ['auto', [AvPlayer, Native, Hls]],
  [Mp4, [AvPlayer, Native, Hls]],
  [AvPlayer, [AvPlayer, Native, Hls]],
  [Native, [Native, AvPlayer, Hls]],
] as const)('不支持 MP4 内核时跳过它，并保留 %s 偏好', async (preferredCore, chain) => {
  const { drivers, preferred } = setup({ support: { mp4: false }, preferredCore })
  for (const [index, type] of chain.entries()) {
    const { adapter, events } = await loaded(drivers, index + 1)
    expect(adapter.type).toBe(type)
    if (index < chain.length - 1)
      events.emit(EVENTS.ERROR, new Error('播放失败'))
  }
  expect(preferred.value).toBe(preferredCore)
})

it.each([
  [VIDEO_TRACK_LOSS, 'video-track-loss', true],
  [VIDEO_TRACK_LOSS, 'video-track-loss', false],
  [VIDEO_FRAMED_DROPPED, 'dropped-frames', true],
  [VIDEO_FRAMED_DROPPED, 'dropped-frames', false],
] as const)('检测到 %s 后切换 HLS，保留位置和播放状态（%s，播放 %s）', async (cause, reason, playing) => {
  const nativeSource = { ...original, extension: 'webm' }
  const { drivers, session, preferences } = setup({ sources: [nativeSource, hls], autoPlay: !playing })
  const { adapter, events } = await loaded(drivers, 1)
  await (playing ? adapter.play() : adapter.pause())
  adapter.currentTime.value = 42
  events.emit(EVENTS.ERROR, cause)
  events.emit(EVENTS.ERROR, VIDEO_TRACK_LOSS)

  const fallback = await loaded(drivers, 2)
  expect(fallback.adapter.load).toHaveBeenCalledWith(hls.url, 42, playing)
  expect(session.current.value).toEqual(hls)
  expect(session.recovery.value).toEqual({ kind: 'recovered', reason, cause })
  expect(preferences.autoPlay.value).toBe(!playing)

  await session.changeQuality(nativeSource)
  expect(session.recovery.value).toBeUndefined()
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(nativeSource.url, 42, playing)
  expect(preferences.autoPlay.value).toBe(!playing)

  drivers[2].events.emit(EVENTS.ERROR, cause)
  expect((await loaded(drivers, 4)).adapter.load).toHaveBeenCalledWith(hls.url, 42, playing)
})

it.each([true, false])('缓冲区满时 MP4缩短缓冲重试一次，并保留暂停状态（%s）', async (paused) => {
  const { drivers, session } = setup({ preferredCore: Mp4 })
  const initial = await loaded(drivers, 1)
  initial.adapter.currentTime.value = 42
  await (paused ? initial.adapter.pause() : initial.adapter.play())
  expect(initial.reducedMp4Buffer).toBe(false)
  const quota = new DOMException('The quota has been exceeded', 'QuotaExceededError')
  const cause = Object.assign(new Error('MP4 append failed'), { originError: quota })

  initial.events.emit(EVENTS.ERROR, cause)
  initial.events.emit(EVENTS.ERROR, cause)
  const retry = await loaded(drivers, 2)
  expect(retry.adapter.type).toBe(Mp4)
  expect(retry.reducedMp4Buffer).toBe(true)
  expect(retry.adapter.load).toHaveBeenCalledWith(original.url, 42, !paused)
  expect(session.recovery.value).toEqual({ kind: 'recovered', reason: 'buffer-full', cause })

  retry.events.emit(EVENTS.ERROR, cause)
  const fallback = await loaded(drivers, 3)
  expect(fallback.adapter.type).toBe(AvPlayer)
  expect(fallback.reducedMp4Buffer).toBe(false)
  expect(fallback.adapter.load).toHaveBeenCalledWith(original.url, 42, !paused)
})

it('没有 HLS 时穷尽原画内核，保留最后的错误并停止加载', async () => {
  const { drivers, session } = setup({ sources: [original] })
  const chain = [AvPlayer, Mp4, Native]
  const cause = new Error('Native 失败')
  for (const [index, type] of chain.entries()) {
    const { adapter, events } = await loaded(drivers, index + 1)
    expect(adapter.type).toBe(type)
    adapter.isLoading.value = true
    events.emit(EVENTS.ERROR, type === Native ? cause : new Error('播放失败'))
  }

  expect(drivers).toHaveLength(3)
  expect(session.fatalError.value).toBe(cause)
  expect(session.playerCore.value?.isLoading).toBe(false)
  expect(session.recovery.value).toBeUndefined()
  expect(session.current.value).toEqual(original)
})

it.each([true, false])('回退内核加载完成且可以播放时才显示恢复提示（先可播放 %s）', async (readyFirst) => {
  const { drivers, session, configureNextDriver } = setup()
  const initial = await loaded(drivers, 1)
  const load = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(load.promise))
  const cause = new Error('AvPlayer 无法解码')
  initial.events.emit(EVENTS.ERROR, cause)
  const fallback = await loaded(drivers, 2)
  const reportReady = () => {
    fallback.adapter.canplay.value = true
    fallback.events.emit(EVENTS.CANPLAY, undefined)
  }

  if (readyFirst)
    reportReady()
  else
    load.resolve()
  await nextTick()
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toEqual({ kind: 'switching', reason: 'playback-failed', cause })

  if (readyFirst)
    load.resolve()
  else
    reportReady()
  await expect.poll(() => session.recovery.value, { interval: 1 }).toEqual({ kind: 'recovered', reason: 'playback-failed', cause })
  expect(fallback.adapter.paused.value).toBe(true)
})

it('加载 AvPlayer 后自动播放被拦截时，仍可手动开始播放', async () => {
  const { drivers, session, configureNextDriver } = setup({ sources: [{ ...original, extension: 'mkv' }], autoPlay: true, preferredCore: Native })
  const initial = await loaded(drivers, 1)
  configureNextDriver.mockImplementationOnce(({ adapter }) => {
    adapter.load.mockImplementationOnce(async () => {
      adapter.loaded.value = true
      adapter.isLoading.value = false
      throw new DOMException('需用户交互', 'NotAllowedError')
    })
  })
  initial.events.emit(EVENTS.ERROR, new Error('原生无法解码'))
  const { adapter } = await loaded(drivers, 2)

  expect(adapter.type).toBe(AvPlayer)
  expect(adapter.load).toHaveBeenCalledWith(original.url, 5, true)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value?.kind).toBe('recovered')
  expect(session.playerCore.value?.paused).toBe(true)
  await session.playerCore.value?.play()
  expect(session.playerCore.value?.paused).toBe(false)
})

it('最后一个内核丢帧时保留播放，失去视频轨道后显示错误', async () => {
  const { drivers, session } = setup({ sources: [hls] })
  const { adapter, events } = await loaded(drivers, 1)
  events.emit(EVENTS.ERROR, VIDEO_FRAMED_DROPPED)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toEqual({ kind: 'degraded', reason: 'dropped-frames', cause: VIDEO_FRAMED_DROPPED })
  expect(adapter.destroy).not.toHaveBeenCalled()

  events.emit(EVENTS.ERROR, VIDEO_TRACK_LOSS)
  expect(session.fatalError.value).toBe(VIDEO_TRACK_LOSS)
  expect(session.recovery.value).toBeUndefined()
})

it('切换到不支持的画质时保留正在播放的原画和画质偏好', async () => {
  const { drivers, session, preferences } = setup({ autoPlay: true, quality: original.quality, support: { hls: false } })
  const { adapter } = await loaded(drivers, 1)
  await session.changeQuality(hls)

  expect(drivers).toHaveLength(1)
  expect(adapter.paused.value).toBe(false)
  expect(adapter.destroy).not.toHaveBeenCalled()
  expect(session.current.value).toEqual(original)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toMatchObject({ kind: 'degraded', reason: 'source-unavailable' })
  expect(preferences.quality.value).toBe(original.quality)
})

it('首选 HLS 不受支持时尝试最接近的可用画质', async () => {
  const nearest = { ...original, url: '/nearest', quality: 90 }
  const { drivers, session } = setup({ sources: [hls, original, nearest], quality: hls.quality, support: { hls: false } })
  const { adapter } = await loaded(drivers, 1)

  expect(adapter.load).toHaveBeenCalledWith(nearest.url, 5)
  expect(session.current.value).toEqual(nearest)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toMatchObject({ kind: 'recovered', reason: 'source-unavailable' })
})

it('首选 HLS 播放失败后回退到可用原画', async () => {
  const { drivers, session } = setup({ sources: [hls, original], quality: hls.quality, autoPlay: true })
  const initial = await loaded(drivers, 1)
  expect(initial.adapter.load).toHaveBeenCalledWith(hls.url, 5)
  initial.events.emit(EVENTS.ERROR, new Error('HLS 无法播放'))

  const fallback = await loaded(drivers, 2)
  expect(fallback.adapter.load).toHaveBeenCalledWith(original.url, 5, true)
  expect(session.current.value).toEqual(original)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toMatchObject({ kind: 'recovered', reason: 'playback-failed' })
})

it('候选全部失败后从请求的画质重试，并保留时间和暂停状态', async () => {
  const { drivers, session } = setup({ autoPlay: true })
  const initial = await loaded(drivers, 1)
  initial.adapter.currentTime.value = 37
  await initial.adapter.pause()
  const cause = new Error('最后一个候选播放失败')

  for (let count = 1; count <= 4; count++) {
    const { events } = await loaded(drivers, count)
    events.emit(EVENTS.ERROR, count === 4 ? cause : new Error('当前候选播放失败'))
  }
  expect(drivers.map(({ adapter }) => adapter.type)).toEqual([AvPlayer, Mp4, Native, Hls])
  expect(session.fatalError.value).toBe(cause)
  expect(session.canRetry.value).toBe(true)

  await session.retry()
  expect(drivers[4].adapter.type).toBe(AvPlayer)
  expect(drivers[4].adapter.load).toHaveBeenCalledWith(original.url, 37, false)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toBeUndefined()
  expect(session.canRetry.value).toBe(false)
})

it('同次加载发出错误事件后又拒绝时，依然尝试紧接着的候选', async () => {
  const { drivers, session, configureNextDriver } = setup()
  await loaded(drivers, 1)
  configureNextDriver.mockImplementationOnce(({ adapter, events }) => {
    adapter.load.mockImplementationOnce(async () => {
      const cause = new Error('加载失败')
      events.emit(EVENTS.ERROR, cause)
      throw cause
    })
  })

  await session.changeQuality(original)
  expect(drivers.map(({ adapter }) => adapter.type)).toEqual([AvPlayer, AvPlayer, Mp4])
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(original.url, 5, false)
})

it.each(['init', 'load'] as const)('%s 拒绝后回退并保留起播位置，下次手动选择重新尝试首选内核', async (operation) => {
  const { drivers, session, configureNextDriver } = setup()
  const { adapter } = await loaded(drivers, 1)
  adapter.currentTime.value = 42
  configureNextDriver.mockImplementationOnce(({ adapter }) => {
    adapter[operation].mockRejectedValueOnce(new Error('播放失败'))
  })
  await session.changeQuality(original)
  expect(drivers.map(({ adapter }) => adapter.type)).toEqual([AvPlayer, AvPlayer, Mp4])
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(original.url, 42, false)

  await session.changeQuality(original)
  expect(drivers[3].adapter.type).toBe(AvPlayer)
})

it('偏好改动在下次手动加载时生效，当前候选链保持原顺序', async () => {
  const { drivers, preferred, session } = setup({ preferredCore: Native })
  const initial = await loaded(drivers, 1)
  preferred.value = Mp4
  await nextTick()
  expect(drivers).toHaveLength(1)
  initial.events.emit(EVENTS.ERROR, new Error('Native 失败'))

  expect((await loaded(drivers, 2)).adapter.type).toBe(AvPlayer)
  await session.changeQuality(original)
  expect(drivers[2].adapter.type).toBe(Mp4)
})

it('浏览器不支持 HLS.js 时使用原生 HLS', async () => {
  const { drivers } = setup({ sources: [hls], preferredCore: Mp4, support: { hls: false, nativeHls: true } })
  const { adapter } = await loaded(drivers, 1)
  expect(adapter.type).toBe(Native)
  expect(adapter.load).toHaveBeenCalledWith(hls.url, 5)
})

it('播放 HLS.js 失败后尝试同 URL 原生 HLS，收到可播放事件后才显示恢复', async () => {
  const { drivers, session, configureNextDriver } = setup({ sources: [hls], support: { nativeHls: true } })
  const initial = await loaded(drivers, 1)
  expect(initial.adapter.type).toBe(Hls)
  configureNextDriver.mockImplementationOnce(({ adapter }) => {
    adapter.load.mockImplementationOnce(async () => {
      adapter.loaded.value = true
    })
  })
  const cause = new Error('HLS.js 播放失败')
  initial.events.emit(EVENTS.ERROR, cause)
  const fallback = await loaded(drivers, 2)

  expect(fallback.adapter.type).toBe(Native)
  expect(fallback.adapter.load).toHaveBeenCalledWith(hls.url, 5, false)
  expect(session.recovery.value).toEqual({ kind: 'switching', reason: 'playback-failed', cause })
  expect(session.fatalError.value).toBeUndefined()

  fallback.adapter.canplay.value = true
  fallback.events.emit(EVENTS.CANPLAY, undefined)
  expect(session.recovery.value).toEqual({ kind: 'recovered', reason: 'playback-failed', cause })
  expect(session.playerCore.value?.paused).toBe(true)
})

it('没有可用 HLS 内核时显示错误', async () => {
  const { session, drivers } = setup({ sources: [hls], support: { hls: false } })
  await nextTick()
  await expect.poll(() => session.fatalError.value).toBeInstanceOf(Error)
  expect(drivers).toHaveLength(0)
})

it('片源列表为空时等待结果，获取失败后显示上游错误', async () => {
  const { drivers, session, sources, sourceError } = setup({ sources: [] })
  expect(session.fatalError.value).toBeUndefined()
  const cause = new Error('无法取得播放地址')
  sourceError.value = cause
  expect(session.fatalError.value).toBe(cause)
  expect(session.canRetry.value).toBe(false)

  sources.value = [original]
  await loaded(drivers, 1)
  expect(session.fatalError.value).toBeUndefined()
})

it.each(['AbortError', 'NotAllowedError'])('%s 不触发内核回退', async (name) => {
  const { drivers, session } = setup()
  const { events } = await loaded(drivers, 1)
  events.emit(EVENTS.ERROR, new DOMException('操作中断或需用户交互', name))
  await nextTick()
  expect(drivers).toHaveLength(1)
  expect(session.fatalError.value).toBeUndefined()
  expect(session.recovery.value).toBeUndefined()
})
