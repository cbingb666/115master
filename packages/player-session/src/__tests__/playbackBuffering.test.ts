import { beforeEach, expect, it, vi } from 'vitest'
import { EVENTS, PlayerCoreType } from '../index.js'
import { deferred, hls, original, setup } from './playbackSessionFixture.js'

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const low = { ...hls, quality: 30, url: '/low' }

beforeEach(() => {
  vi.useFakeTimers()
})

it.each(['init', 'load', 'metadata'] as const)('%s 卡住时首播等待 15 秒，只切换一次并忽略迟到错误', async (stage) => {
  const { drivers, configureNextDriver, preferences } = setup({ autoPlay: true })
  const pending = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => {
    if (stage === 'metadata')
      adapter.load.mockImplementationOnce(async () => { adapter.loaded.value = true })
    else
      adapter[stage].mockReturnValueOnce(pending.promise)
  })
  await advance(14999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers).toHaveLength(2)
  if (stage !== 'metadata')
    pending.reject(new Error('旧请求'))
  drivers[0].events.emit(EVENTS.ERROR, new Error('迟到错误'))
  await advance(0)
  expect(drivers).toHaveLength(2)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 5, true)
  expect(preferences.quality.value).toBeUndefined()
})

it('播放途中反复 waiting 和原地时间通知不续期，缓冲真实增长的宽限有上限', async () => {
  const { drivers } = setup({ autoPlay: true })
  await advance(0)
  const { adapter, events } = drivers[0]
  adapter.currentTime.value = 23
  let end = 23
  Object.defineProperty(adapter.getRenderElement(), 'buffered', { value: { length: 1, start: () => 0, end: () => end } })
  for (let i = 0; i < 15; i++) {
    events.emit(EVENTS.WAITING, undefined)
    events.emit(EVENTS.TIMEUPDATE, undefined)
    end += 1
    await advance(1000)
    expect(drivers).toHaveLength(1)
  }
  await advance(1000)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 23, true)
})

it('短暂卡顿后继续计时，重复事件无法掩盖停止的播放时钟', async () => {
  const { drivers } = setup({ autoPlay: true })
  await advance(0)
  drivers[0].adapter.currentTime.value = 10
  await advance(9500)
  drivers[0].adapter.currentTime.value = 11
  await advance(9999)
  drivers[0].events.emit(EVENTS.PLAYING, undefined)
  drivers[0].events.emit(EVENTS.TIMEUPDATE, undefined)
  expect(drivers).toHaveLength(1)
  await advance(501)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 11, true)
})

it('拖动时暂停，松手恢复后按最后一次未完成的跳转目标回退', async () => {
  const { drivers, session } = setup({ autoPlay: true })
  await advance(0)
  const core = session.playerCore.value!
  await core.pause()
  await advance(30000)
  expect(drivers).toHaveLength(1)
  drivers[0].adapter.seek.mockReturnValue(deferred().promise)
  void core.seek(80)
  await core.play()
  await advance(9000)
  const seek = core.seek(42)
  await advance(9999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 42, true)
  await expect(seek).resolves.toBe('cancelled')
})

it.each(['paused', 'ended', 'blocked', 'manual', 'disabled', 'hidden'] as const)('%s 不回退，仍响应明确错误', async (mode) => {
  const { drivers, preferences, configureNextDriver, host } = setup({ autoPlay: mode !== 'manual' })
  if (mode === 'blocked')
    configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockRejectedValueOnce(new DOMException('', 'NotAllowedError')))
  await advance(14000)
  const { adapter, events } = drivers[0]
  if (mode === 'paused')
    await adapter.pause()
  if (mode === 'ended')
    events.emit(EVENTS.ENDED, undefined)
  if (mode === 'disabled')
    preferences.autoSwitchOnBuffering.value = false
  if (mode === 'hidden')
    vi.spyOn(host.ownerDocument, 'hidden', 'get').mockReturnValue(true)
  await advance(60000)
  vi.restoreAllMocks()
  expect(drivers).toHaveLength(1)
  events.emit(EVENTS.ERROR, new Error('解码失败'))
  await advance(0)
  expect(drivers).toHaveLength(2)
})

it('同源仅再尝试一个内核，再从最高转码降到最低，耗尽可重试且不改偏好', async () => {
  const { drivers, session, preferences, preferred } = setup({ autoPlay: true, sources: [original, low, { ...hls, quality: 50, url: '/middle' }, hls], quality: original.quality })
  await advance(15000 + 8000 * 3)
  expect(drivers.map(driver => driver.adapter.load.mock.calls[0][0])).toEqual(['/original', '/original', '/hls', '/low'])
  expect(session.canRetry.value).toBe(true)
  expect(preferences.quality.value).toBe(original.quality)
  expect(preferred.value).toBe('auto')
  await advance(60000)
  expect(drivers).toHaveLength(4)
  await session.retry()
  expect(drivers[4].adapter.type).toBe(PlayerCoreType.AvPlayer)
})

it('转码 HLS 不反向升画质，备用源悬挂也可重试', async () => {
  const { session, drivers } = setup({ autoPlay: true, sources: [low, hls], quality: low.quality, fallbackSources: deferred<never>().promise })
  await advance(15000)
  expect(drivers).toHaveLength(1)
  expect(session.canRetry.value).toBe(true)
})

it('临界点切集、关开检测和卸载不会触发旧超时', async () => {
  const { mediaId, drivers, session, preferences } = setup({ autoPlay: true })
  await advance(14999)
  mediaId.value = 'episode-2'
  await advance(14999)
  preferences.autoSwitchOnBuffering.value = false
  preferences.autoSwitchOnBuffering.value = true
  await advance(14999)
  expect(drivers).toHaveLength(2)
  await session.dispose()
  await advance(30000)
  expect(drivers).toHaveLength(2)
})

it('临近超时时先收到的明确错误只切换一次，旧加载随后拒绝也不重复切换', async () => {
  const { drivers, configureNextDriver } = setup({ autoPlay: true })
  const load = deferred()
  configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(load.promise))
  await advance(14999)
  drivers[0].events.emit(EVENTS.ERROR, new Error('加载失败'))
  load.reject(new Error('加载结束'))
  await advance(1)
  expect(drivers).toHaveLength(2)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 5, true)
})

it('首播时手动切核优先，切集取消防抖中的旧命令', async () => {
  const { drivers, session, mediaId } = setup({ autoPlay: true })
  await advance(14999)
  void session.switchPlayerCore(PlayerCoreType.Native)
  await advance(100)
  expect(drivers).toHaveLength(1)
  mediaId.value = 'episode-2'
  await advance(500)
  expect(drivers).toHaveLength(2)
  expect(drivers[1].adapter.type).toBe(PlayerCoreType.AvPlayer)
})

it('回退后用户暂停再报错时保持暂停', async () => {
  const { drivers, session } = setup({ autoPlay: true })
  await advance(15000)
  await session.playerCore.value!.pause()
  drivers[1].events.emit(EVENTS.ERROR, new Error('解码失败'))
  await advance(0)
  expect(drivers[2].adapter.type).toBe(PlayerCoreType.Native)
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(original.url, 5, false)
  drivers[2].events.emit(EVENTS.ERROR, new Error('原生解码失败'))
  await advance(0)
  expect(drivers[3].adapter.load).toHaveBeenCalledWith(hls.url, 5, false)
})

it('跳回较早位置后旧时钟未动，重试从新目标恢复', async () => {
  const { drivers, session } = setup({ autoPlay: true, sources: [low] })
  await advance(0)
  drivers[0].adapter.currentTime.value = 55
  await advance(500)
  await session.playerCore.value!.seek(12)
  await advance(10000)
  expect(session.canRetry.value).toBe(true)
  await session.retry()
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(low.url, 12, true)
})

it.each(['切换中', '恢复后', '恢复后保持开启'])('%s发生明确错误仍能使用剩余原画内核', async (phase) => {
  const { drivers, preferences, session, configureNextDriver } = setup({ autoPlay: true, sources: [original] })
  await advance(0)
  if (phase === '切换中')
    configureNextDriver.mockImplementationOnce(({ adapter }) => adapter.load.mockReturnValueOnce(deferred().promise))
  await advance(15000)
  const mp4 = drivers[1]
  if (phase !== '切换中') {
    mp4.adapter.currentTime.value = 45
    await advance(500)
    await session.playerCore.value!.pause()
  }
  if (phase !== '恢复后保持开启')
    preferences.autoSwitchOnBuffering.value = false
  await advance(15000)
  expect(drivers).toHaveLength(2)
  mp4.events.emit(EVENTS.ERROR, new Error('解码失败'))
  await advance(0)
  expect(drivers.map(driver => driver.adapter.type)).toEqual([PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Native])
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(original.url, phase === '切换中' ? 5 : 45, phase === '切换中')
  drivers[2].events.emit(EVENTS.ERROR, new Error('原生解码失败'))
  await advance(0)
  expect(session.canRetry.value).toBe(true)
  expect(drivers).toHaveLength(3)
})

it('小窗拖动期间不切换，松手从最后的目标开始重新计时', async () => {
  const { session, drivers } = setup({ autoPlay: true })
  await advance(0)
  drivers[0].adapter.currentTime.value = 8
  await advance(9500)
  session.scrubbing.value = true
  await advance(13000)
  expect(drivers).toHaveLength(1)
  await session.playerCore.value!.seek(3)
  session.scrubbing.value = false
  await advance(9999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 3, true)
})

it('超时切入较低画质后明确错误只尝试同档剩余内核', async () => {
  const { drivers, session, preferences } = setup({ autoPlay: true, sources: [original, hls], support: { nativeHls: true } })
  await advance(23000)
  preferences.autoSwitchOnBuffering.value = false
  drivers[2].events.emit(EVENTS.ERROR, new Error('转码解码失败'))
  await advance(0)
  expect(drivers[3].adapter.type).toBe(PlayerCoreType.Native)
  expect(drivers[3].adapter.load).toHaveBeenCalledWith(hls.url, 5, true)
  drivers[3].events.emit(EVENTS.ERROR, new Error('原生转码失败'))
  await advance(0)
  expect(drivers).toHaveLength(4)
  expect(session.canRetry.value).toBe(true)
})

it('同源超时后仍保留迟到的后备源供明确错误使用', async () => {
  const fallback = deferred<typeof hls[]>()
  const { drivers, preferences } = setup({ autoPlay: true, sources: [original], fallbackSources: fallback.promise })
  await advance(15000)
  preferences.autoSwitchOnBuffering.value = false
  drivers[1].events.emit(EVENTS.ERROR, new Error('解码失败'))
  await advance(0)
  drivers[2].events.emit(EVENTS.ERROR, new Error('原生解码失败'))
  fallback.resolve([hls])
  await advance(0)
  expect(drivers[3].adapter.load).toHaveBeenCalledWith(hls.url, 5, true)
})

it('最低档 HLS 超时换核后立即失败不反向升画质，保留重试目标', async () => {
  const { drivers, session } = setup({ autoPlay: true, sources: [low, original], quality: low.quality, support: { nativeHls: true } })
  await advance(0)
  await session.playerCore.value!.seek(12)
  await advance(10000)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(low.url, 12, true)
  drivers[1].events.emit(EVENTS.ERROR, new Error('原生 HLS 不可用'))
  await advance(0)
  expect(drivers).toHaveLength(2)
  expect(session.canRetry.value).toBe(true)
  await session.retry()
  expect(drivers[2].adapter.load).toHaveBeenCalledWith(low.url, 12, true)
})

it.each(['resolve', 'reject'] as const)('松手后临时暂停不返回，10 秒后从目标恢复，忽略迟到的 %s', async (result) => {
  const { drivers, session } = setup({ autoPlay: true })
  await advance(0)
  const core = session.playerCore.value!
  const pause = deferred()
  const { adapter, events } = drivers[0]
  adapter.pause.mockReturnValueOnce(pause.promise)
  const paused = core.pause().catch(() => {})
  await advance(20000)
  expect(drivers).toHaveLength(1)
  const pending = core.prepareSeek(42)
  adapter.currentTime.value = 75
  await advance(5000)
  adapter.paused.value = true
  events.emit(EVENTS.PAUSED, undefined)
  await advance(4999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 42, true)
  expect(pending.signal.aborted).toBe(true)
  if (result === 'reject')
    pause.reject(new Error('旧暂停'))
  else
    pause.resolve()
  await paused
  expect(adapter.seek).not.toHaveBeenCalled()
  expect(adapter.play).not.toHaveBeenCalled()
})

it('临时暂停耗时计入同一次跳转预算，实际发出 seek 和 play 时不重新计时', async () => {
  const { drivers, session } = setup({ autoPlay: true })
  await advance(0)
  const core = session.playerCore.value!
  await core.pause()
  core.prepareSeek(42)
  await advance(7000)
  drivers[0].adapter.seek.mockReturnValueOnce(deferred().promise)
  void core.seek(42)
  await core.play()
  await advance(2999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 42, true)
})

it.each(['pause', 'togglePlay', 'ended', 'disabled', 'episode', 'dispose'] as const)('等待临时暂停时 %s 立即停止旧检测', async (action) => {
  const { drivers, session, mediaId, preferences } = setup({ autoPlay: true })
  await advance(0)
  const core = session.playerCore.value!
  await core.pause()
  const pending = core.prepareSeek(42)
  await advance(9999)
  if (action === 'disabled')
    preferences.autoSwitchOnBuffering.value = false
  else if (action === 'ended')
    drivers[0].events.emit(EVENTS.ENDED, undefined)
  else if (action === 'episode')
    mediaId.value = 'episode-2'
  else if (action === 'dispose')
    await session.dispose()
  else
    await core[action]()
  await advance(1000)
  expect(pending.signal.aborted).toBe(['ended', 'episode', 'dispose'].includes(action))
  expect(drivers).toHaveLength(action === 'episode' ? 2 : 1)
  expect(drivers[0].adapter.play).not.toHaveBeenCalled()
  if (action === 'episode')
    expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 5)
})

it('关闭自动播放后手动播放，再次拖动只以最新松手时刻和目标回退', async () => {
  const { drivers, session } = setup()
  await advance(0)
  const core = session.playerCore.value!
  await core.play()
  await core.pause()
  const previous = core.prepareSeek(90)
  await advance(9000)
  previous.abort()
  await advance(20000)
  core.prepareSeek(30)
  await advance(9999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 30, true)
})

it.each([false, true])('等待临时暂停时按当前意图切换，暂停保留目标，播放从目标恢复（原暂停：%s）', async (paused) => {
  const { drivers, session } = setup({ autoPlay: !paused })
  await advance(0)
  const core = session.playerCore.value!
  const { adapter, events } = drivers[0]
  await core.pause()
  const pending = core.prepareSeek(42, !paused)
  expect(core.paused).toBe(paused)
  await advance(2000)
  if (!paused)
    await core.togglePlay()
  events.emit(EVENTS.PLAYING, undefined)
  expect(core.paused).toBe(true)
  await advance(16000)
  expect(drivers).toHaveLength(1)
  expect(pending.signal.aborted).toBe(false)
  await core.togglePlay()
  events.emit(EVENTS.PAUSED, undefined)
  expect(core.paused).toBe(false)
  expect(adapter.play).not.toHaveBeenCalled()
  await advance(9999)
  expect(drivers).toHaveLength(1)
  await advance(1)
  expect(drivers[1].adapter.load).toHaveBeenCalledWith(original.url, 42, true)
})

it('关闭检测时等待中的播放命令只更新意图，不抢在暂停返回前播放', async () => {
  const { drivers, session, preferences } = setup({ autoPlay: true })
  preferences.autoSwitchOnBuffering.value = false
  await advance(0)
  const core = session.playerCore.value!
  await core.pause()
  const pending = core.prepareSeek(42, true)
  await core.pause()
  expect(core.paused).toBe(true)
  await core.play()
  expect(core.paused).toBe(false)
  await advance(20000)
  expect(drivers).toHaveLength(1)
  expect(pending.signal.aborted).toBe(false)
  expect(drivers[0].adapter.play).not.toHaveBeenCalled()
  expect(drivers[0].adapter.pause).toHaveBeenCalledOnce()
})
