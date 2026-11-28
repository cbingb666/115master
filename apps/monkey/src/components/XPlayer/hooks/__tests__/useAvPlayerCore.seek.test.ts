// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

const boundary = vi.hoisted(() => {
  const handlers = new Map<string, () => void>()
  return {
    handlers,
    engine: {
      listeners: {},
      on: vi.fn((event: string, handler: () => void) => handlers.set(event, handler)),
      seek: vi.fn<() => Promise<void>>(),
      play: vi.fn(async () => { handlers.get('playing')?.() }),
      pause: vi.fn(async () => { handlers.get('paused')?.() }),
      // AVPlayerStatus 是 const enum；与内核边界约定 PAUSED=8、LOADED=4、PLAYED=6。
      getStatus: vi.fn(() => 8),
      getSelectedVideoStreamId: () => 0,
      getSelectedSubtitleStreamId: () => 0,
      destroy: vi.fn(async () => {}),
      load: vi.fn(async () => {}),
      getStreams: vi.fn(async () => []),
      getDuration: vi.fn(() => 600000n),
      getStats: vi.fn(),
      setVolume: vi.fn(),
      setPlaybackRate: vi.fn(),
      resume: vi.fn(async () => {}),
      isSuspended: () => false,
      resize: vi.fn(),
    },
  }
})
vi.mock('../playerCore/libmedia', async importOriginal => ({
  ...await importOriginal<typeof import('../playerCore/libmedia')>(),
  loadAvPlayerModule: async () => ({
    default: class {
      constructor() {
        return boundary.engine
      }
    },
    Events: { PLAYING: 'playing', PAUSED: 'paused', ENDED: 'ended' },
  }),
}))

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  boundary.handlers.clear()
  boundary.engine.getStatus.mockReset().mockReturnValue(8)
  boundary.engine.seek.mockReset().mockImplementation(async () => {
    boundary.handlers.get('playing')?.()
  })
})
afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  vi.clearAllTimers()
  vi.useRealTimers()
})

async function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useAvPlayerCore({
    logger: xPlayerLogger,
    rootProps: {},
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext))!
  cores.push(core)
  await core.init(document.createElement('div'))
  return core
}

function pendingSeek() {
  let resolve!: () => void
  const pending = new Promise<void>(finish => resolve = finish)
  boundary.engine.seek.mockImplementationOnce(async () => {
    await pending
    boundary.handlers.get('playing')?.()
  })
  return resolve
}

it('从暂停或结尾跳转后保持暂停，即使解码器自行开始播放', async () => {
  const core = await setup()
  await core.seek(10)
  expect(core.paused.value).toBe(true)
  expect(boundary.engine.pause).toHaveBeenCalledOnce()
})

it('小数秒跳转保持毫秒向下取整，不能使用字幕的四舍五入规则', async () => {
  const core = await setup()
  await core.seek(1.2349)
  expect(boundary.engine.seek).toHaveBeenCalledExactlyOnceWith(1234n)
})

it.each([false, true])('跳转等待期间遵循用户最新的暂停意图：%s', async (paused) => {
  const core = await setup()
  const finish = pendingSeek()
  const seeking = core.seek(10)
  await core.play()
  if (paused)
    await core.pause()
  boundary.engine.pause.mockClear()
  finish()
  await seeking
  expect(core.paused.value).toBe(paused)
  expect(boundary.engine.pause).toHaveBeenCalledTimes(paused ? 1 : 0)
})

it('跳转中直接销毁解码器，旧跳转结束后也不暂停', async () => {
  const core = await setup()
  const finish = pendingSeek()
  const seeking = core.seek(10)
  await core.destroy()
  expect(boundary.engine.destroy).toHaveBeenCalledOnce()
  expect(boundary.engine.pause).not.toHaveBeenCalled()
  finish()
  await seeking
  expect(boundary.engine.pause).not.toHaveBeenCalled()
})

it('没有历史位置时首次播放不再触发一次额外跳转', async () => {
  const core = await setup()
  await core.play()
  expect(boundary.engine.play).toHaveBeenCalledExactlyOnceWith({ audio: true, video: true, subtitle: false })
  await vi.advanceTimersByTimeAsync(1000)
  expect(boundary.engine.seek).not.toHaveBeenCalled()
})

it.each([0, 120])('历史位置 %s：仅正数位置需要恢复跳转', async (time) => {
  const core = await setup()
  await core.load('https://example.com/video.avi', time, false)
  await core.play()
  await vi.advanceTimersByTimeAsync(1000)
  if (time > 0)
    expect(boundary.engine.seek).toHaveBeenCalledExactlyOnceWith(BigInt(time * 1000))
  else
    expect(boundary.engine.seek).not.toHaveBeenCalled()
})

it('串行执行跳转，只保留等待中的最新位置', async () => {
  const core = await setup()
  const finishFirst = pendingSeek()
  const finishLatest = pendingSeek()
  const first = core.seek(10)
  const superseded = core.seek(20)
  const onLatest = vi.fn()
  const latest = core.seek(30).then(onLatest)

  expect(core.currentTime.value).toBe(30)
  expect(boundary.engine.seek.mock.calls).toEqual([[10000n]])
  await superseded
  expect(onLatest).not.toHaveBeenCalled()

  finishFirst()
  await first
  expect(boundary.engine.seek.mock.calls).toEqual([[10000n], [30000n]])
  expect(onLatest).not.toHaveBeenCalled()

  finishLatest()
  await latest
  expect(core.paused.value).toBe(true)
})

it.each(['destroy', 'load', 'init'] as const)('%s 取消旧的跳转队列', async (operation) => {
  const core = await setup()
  const finish = pendingSeek()
  const first = core.seek(10)
  const queued = core.seek(20)
  if (operation === 'load')
    await core.load('https://example.com/video.avi', 0, false)
  else if (operation === 'init')
    await core.init(document.createElement('div'))
  else
    await core.destroy()

  await Promise.all([first, queued])
  finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(boundary.engine.seek.mock.calls).toEqual([[10000n]])
})

it('跳转失败后继续执行等待中的目标', async () => {
  const core = await setup()
  const error = new Error('seek failed')
  boundary.engine.seek.mockRejectedValueOnce(error)
  const first = core.seek(10)
  const latest = core.seek(20)
  await expect(first).rejects.toBe(error)
  await latest
  await core.seek(30)
  expect(boundary.engine.seek.mock.calls).toEqual([[10000n], [20000n], [30000n]])
})

it('内核仍在跳转时先记录播放意图，最后一个位置完成后再播放', async () => {
  const core = await setup()
  const finishFirst = pendingSeek()
  const finishLatest = pendingSeek()
  const first = core.seek(10)
  const latest = core.seek(20)
  await core.play()
  expect(boundary.engine.play).not.toHaveBeenCalled()

  finishFirst()
  await first
  expect(boundary.engine.play).not.toHaveBeenCalled()

  finishLatest()
  await latest
  expect(boundary.engine.play).toHaveBeenCalledOnce()
  expect(core.paused.value).toBe(false)
})

it('播放中跳到片尾时保留结束状态', async () => {
  const core = await setup()
  await core.play()
  boundary.engine.play.mockClear()
  boundary.engine.seek.mockImplementationOnce(async () => {
    boundary.handlers.get('ended')?.()
  })

  await core.seek(600)
  expect(core.paused.value).toBe(true)
  expect(boundary.engine.play).not.toHaveBeenCalled()
})

it('手动跳转取消待执行的历史位置恢复', async () => {
  const core = await setup()
  await core.load('https://example.com/video.avi', 120, false)
  await core.play()

  const finish = pendingSeek()
  const seeking = core.seek(300)
  await vi.advanceTimersByTimeAsync(1000)
  finish()
  await seeking
  await vi.advanceTimersByTimeAsync(0)
  expect(boundary.engine.seek).toHaveBeenCalledExactlyOnceWith(300000n)
})

it('首次播放完成前的手动跳转也取消历史恢复', async () => {
  const core = await setup()
  await core.load('https://example.com/video.avi', 120, false)
  let finishPlay!: () => void
  boundary.engine.play.mockImplementationOnce(() => new Promise<void>(resolve => finishPlay = resolve))
  const playing = core.play()

  const seeking = core.seek(300)
  expect(boundary.engine.seek).not.toHaveBeenCalled()
  finishPlay()
  await Promise.all([playing, seeking])
  await vi.advanceTimersByTimeAsync(1000)
  expect(boundary.engine.seek).toHaveBeenCalledExactlyOnceWith(300000n)
})

it('销毁后，等待首次播放的跳转不会进入内核', async () => {
  const core = await setup()
  let finishPlay!: () => void
  boundary.engine.play.mockImplementationOnce(() => new Promise<void>(resolve => finishPlay = resolve))
  const playing = expect(core.play()).rejects.toMatchObject({ name: 'AbortError' })
  const seeking = core.seek(300)

  await core.destroy()
  await seeking
  finishPlay()
  await playing
  expect(boundary.engine.seek).not.toHaveBeenCalled()
})

// LOADED 表示尚未建立播放链路；不能通过 pause 将它改为 PAUSED。
it('关闭自动播放后先拖动进度，保留首次播放所需的已加载状态', async () => {
  const core = await setup()
  await core.load('https://example.com/video.mp4', 120, false)
  boundary.engine.getStatus.mockReturnValue(4)
  boundary.engine.seek.mockResolvedValue()

  await core.seek(30)
  await core.seek(90)
  expect(core.currentTime.value).toBe(90)
  expect(core.paused.value).toBe(true)
  expect(boundary.engine.pause).not.toHaveBeenCalled()
  expect(boundary.engine.play).not.toHaveBeenCalled()

  boundary.engine.play.mockImplementationOnce(async () => {
    boundary.engine.getStatus.mockReturnValue(6)
    boundary.handlers.get('playing')?.()
  })
  await core.togglePlay()
  expect(core.paused.value).toBe(false)
  expect(boundary.engine.play).toHaveBeenCalledExactlyOnceWith({ audio: true, video: true, subtitle: false })
  await vi.advanceTimersByTimeAsync(1000)
  expect(boundary.engine.seek.mock.calls).toEqual([[30000n], [90000n]])
})
