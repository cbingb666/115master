// @vitest-environment jsdom

import type { VideoSource } from '../../types'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowReactive, shallowRef } from 'vue'
import { EventMitt, EVENTS } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { PlayerCoreType } from '../playerCore/types'
import { VIDEO_CATCH_ERROES } from '../playerCore/useCatchVideo'
import { useSources } from '../useSources'

const support = vi.hoisted(() => ({ mp4: true, hls: true }))
vi.mock('xgplayer-mp4', () => ({ default: { MP4: { isSupported: () => support.mp4 } } }))
vi.mock('hls.js', () => ({ default: { isSupported: () => support.hls } }))
beforeEach(() => {
  support.mp4 = true
  support.hls = true
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
})

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})

const original: VideoSource = { name: '原画', url: '/original', type: 'auto', extension: 'MP4', quality: 100 }
const hls: VideoSource = { name: 'HLS', url: '/hls', type: 'hls', extension: 'm3u8', quality: 80 }

function makeCore(type: PlayerCoreType, autoPlay: boolean) {
  const core = {
    type,
    currentTime: 0,
    paused: true,
    canplay: false,
    loaded: false,
    isLoading: true,
    loadError: undefined as unknown,
    init: vi.fn(async () => {}),
    load: vi.fn(async (_url: string, time = 0, play = autoPlay) => {
      core.currentTime = time
      core.paused = !play
      core.canplay = true
      core.loaded = true
      core.isLoading = false
    }),
    play: vi.fn(async () => { core.paused = false }),
    pause: vi.fn(async () => { core.paused = true }),
    seek: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  }
  return shallowReactive(core)
}

function setup(sources = [original, hls], autoPlay = false, preferredCore = 'auto', quality = 0) {
  const preference = ref(preferredCore)
  const upstreamError = shallowRef<Error>()
  const cores: ReturnType<typeof makeCore>[] = []
  const ctx = {
    logger: xPlayerLogger,
    refs: { playerElementRef: shallowRef(document.createElement('div')) },
    playerCore: shallowRef(),
    rootProps: {
      sources: ref(sources),
      lastTime: 5,
      quality,
      get preferredCore() { return preference.value },
      get sourceError() { return upstreamError.value },
    },
    rootPropsVm: { autoPlay: ref(autoPlay), quality: ref(quality) },
    eventMitt: new EventMitt(),
    driver: {
      switchDriver: vi.fn(async (type: PlayerCoreType) => {
        const core = makeCore(type, autoPlay)
        cores.push(core)
        ctx.playerCore.value = core as unknown as PlayerContext['playerCore']['value']
      }),
    },
  } as unknown as PlayerContext
  const scope = effectScope()
  scopes.push(scope)
  const source = scope.run(() => useSources(ctx))!
  return { ctx, cores, source, preference, upstreamError }
}

async function loaded(cores: ReturnType<typeof makeCore>[], count: number) {
  await vi.waitFor(() => {
    expect(cores).toHaveLength(count)
    expect(cores[count - 1].load).toHaveBeenCalled()
  })
  await nextTick()
}

it.each(['mp4', 'MP4', 'mov', 'MOV'])('源的 %s 扩展名默认使用 AvPlayer 核心', async (extension) => {
  const { ctx, cores } = setup([{ ...original, extension }, hls])
  await loaded(cores, 1)
  expect(ctx.driver.switchDriver).toHaveBeenCalledWith(PlayerCoreType.AvPlayer)
  expect(cores[0].load).toHaveBeenCalledWith('/original', 5)
})

it.each(['rm', 'RMVB', 'wmv', 'ASF', 'iso', 'ISO'])('源的 %s 默认使用 AvPlayer，解码失败后才回退 HLS', async (extension) => {
  const { ctx, cores } = setup([{ ...original, extension }, hls])
  await loaded(cores, 1)
  expect(cores[0].type).toBe(PlayerCoreType.AvPlayer)
  expect(cores[0].load).toHaveBeenCalledWith('/original', 5)

  cores[0].currentTime = 42
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('解码失败')])
  await loaded(cores, 2)
  expect(cores.map(core => core.type)).toEqual([PlayerCoreType.AvPlayer, PlayerCoreType.Hls])
  expect(cores[1].load).toHaveBeenCalledWith('/hls', 42, false)
})

it.each(['mp4', 'mov'])('转码 HLS 源优先按类型选择 HLS 核心：%s', async (extension) => {
  const { cores } = setup([{ ...hls, extension }])
  await loaded(cores, 1)
  expect(cores[0].type).toBe(PlayerCoreType.Hls)
})

it.each([
  ['mp4', new Error('运行时失败')],
  ['mp4', VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS],
  ['mp4', VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED],
  ['mov', new Error('MOV 编码不支持')],
] as const)('源的 %s 失败依次回退同 URL MP4、Native，再尝试 HLS，每个候选仅尝试一次：%s', async (extension, error) => {
  const { ctx, cores, source } = setup([{ ...original, extension }, hls])
  await loaded(cores, 1)
  expect(cores[0].type).toBe(PlayerCoreType.AvPlayer)
  cores[0].currentTime = 42
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 2)
  expect(cores[1].type).toBe(PlayerCoreType.Mp4)
  expect(cores[1].load).toHaveBeenCalledWith('/original', 42, false)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 3)
  expect(cores[2].type).toBe(PlayerCoreType.Native)
  expect(cores[2].load).toHaveBeenCalledWith('/original', 42, false)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 4)
  expect(cores[3].type).toBe(PlayerCoreType.Hls)
  expect(cores[3].load).toHaveBeenCalledWith('/hls', 42, false)
  const finalError = new Error('HLS 无法继续播放')
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, finalError])
  await nextTick()
  expect(cores).toHaveLength(4)
  expect(source.fatalError.value).toBe(finalError)
  expect(source.recovery.value).toBeUndefined()
  expect(cores[3].isLoading).toBe(false)
  expect(source.current.value).toEqual(hls)
})

it.each([true, false])('原画 MP4 缓冲区满后从当前位置缩短缓冲重试一次，暂停状态：%s', async (paused) => {
  const { ctx, cores, source } = setup(undefined, false, PlayerCoreType.Mp4)
  await loaded(cores, 1)
  cores[0].currentTime = 42
  cores[0].paused = paused
  const quota = new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  const error = Object.assign(new Error('MP4 append failed'), { originError: quota })

  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 2)
  expect(ctx.driver.switchDriver).toHaveBeenLastCalledWith(PlayerCoreType.Mp4, { reducedMp4Buffer: true })
  expect(cores[1].load).toHaveBeenCalledWith('/original', 42, !paused)
  expect(source.recovery.value).toEqual({ kind: 'recovered', reason: 'buffer-full', cause: error })

  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 3)
  expect(cores[2].type).toBe(PlayerCoreType.AvPlayer)
  expect(cores[2].load).toHaveBeenCalledWith('/original', 42, !paused)
})

it('没有 HLS 时仍尝试 MP4 和 Native，失败后保留错误并停止 loading', async () => {
  const { ctx, cores, source } = setup([original])
  await loaded(cores, 1)
  expect(cores[0].type).toBe(PlayerCoreType.AvPlayer)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('AvPlayer 失败')])
  await loaded(cores, 2)
  expect(cores[1].type).toBe(PlayerCoreType.Mp4)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('MP4 失败')])
  await loaded(cores, 3)
  expect(cores[2].type).toBe(PlayerCoreType.Native)
  const error = new Error('Native 失败')
  cores[2].isLoading = true
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await nextTick()
  expect(cores).toHaveLength(3)
  expect(source.fatalError.value).toBe(error)
  expect(cores[2].isLoading).toBe(false)
  expect(source.recovery.value).toBeUndefined()
})

it.each([true, false])('回退核心完成加载且可播放后才显示恢复提示，先收到 CANPLAY：%s', async (readyFirst) => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  const switchDriver = vi.mocked(ctx.driver.switchDriver)
  const createCore = switchDriver.getMockImplementation()!
  let finishLoad!: () => void
  switchDriver.mockImplementationOnce(async (type) => {
    await createCore(type)
    cores[1].load.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishLoad = resolve
    }))
  })

  const error = new Error('AvPlayer 无法解码')
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  await loaded(cores, 2)
  const fallback = cores[1]
  const reportReady = () => {
    fallback.canplay = true
    ctx.eventMitt.emit(EVENTS.CANPLAY, ctx)
  }
  if (readyFirst)
    reportReady()
  else
    finishLoad()
  await nextTick()

  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value?.kind).toBe('switching')

  if (readyFirst)
    finishLoad()
  else
    reportReady()
  await vi.waitFor(() => expect(source.recovery.value).toEqual({ kind: 'recovered', reason: 'playback-failed', cause: error }))
  expect(fallback.paused).toBe(true)
})

it('avPlayer 已载入但自动播放被拦截时仍可恢复由用户播放', async () => {
  const { ctx, cores, source } = setup([{ ...original, extension: 'mkv' }], true, PlayerCoreType.Native)
  await loaded(cores, 1)
  const switchDriver = vi.mocked(ctx.driver.switchDriver)
  const createCore = switchDriver.getMockImplementation()!
  switchDriver.mockImplementationOnce(async (type) => {
    await createCore(type)
    cores[1].load.mockImplementationOnce(async () => {
      cores[1].loaded = true
      cores[1].isLoading = false
    })
  })

  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('原生无法解码')])
  await loaded(cores, 2)

  expect(cores[1].type).toBe(PlayerCoreType.AvPlayer)
  expect(cores[1].load).toHaveBeenCalledWith('/original', 5, true)
  expect(cores[1].canplay).toBe(false)
  expect(cores[1].paused).toBe(true)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value?.kind).toBe('recovered')
})

it('最后的核心仍在出画时丢帧只提示，真正失去视频轨道后显示播放错误', async () => {
  const { ctx, cores, source } = setup([hls])
  await loaded(cores, 1)
  const drops = VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, drops])

  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toEqual({ kind: 'degraded', reason: 'dropped-frames', cause: drops })
  expect(ctx.playerCore.value).toBe(cores[0])
  expect(cores[0].destroy).not.toHaveBeenCalled()

  const loss = VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, loss])
  expect(source.fatalError.value).toBe(loss)
  expect(source.recovery.value).toBeUndefined()
})

it('切换到不支持的画质时保留正在播放的原画和画质偏好', async () => {
  support.hls = false
  const { ctx, cores, source } = setup(undefined, true, 'auto', original.quality)
  await loaded(cores, 1)

  await source.changeQuality(hls)

  expect(cores).toHaveLength(1)
  expect(cores[0].paused).toBe(false)
  expect(cores[0].destroy).not.toHaveBeenCalled()
  expect(source.current.value).toEqual(original)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toMatchObject({ kind: 'degraded', reason: 'source-unavailable' })
  expect(ctx.rootPropsVm.quality?.value).toBe(original.quality)
})

it('首选 HLS 不受支持时尝试最接近的可用画质', async () => {
  support.hls = false
  const otherSource = { ...original, url: '/other', quality: 90 }
  const { cores, source } = setup([hls, original, otherSource], false, 'auto', hls.quality)
  await loaded(cores, 1)

  expect(cores[0].load).toHaveBeenCalledWith('/other', 5)
  expect(source.current.value).toEqual(otherSource)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toMatchObject({ kind: 'recovered', reason: 'source-unavailable' })
})

it('首选 HLS 播放失败后仍可回退到可用原画', async () => {
  const { ctx, cores, source } = setup([hls, original], true, 'auto', hls.quality)
  await loaded(cores, 1)
  expect(cores[0].load).toHaveBeenCalledWith(hls.url, 5)

  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('HLS 无法播放')])
  await loaded(cores, 2)

  expect(cores[1].load).toHaveBeenCalledWith(original.url, 5, true)
  expect(source.current.value).toEqual(original)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toMatchObject({ kind: 'recovered', reason: 'playback-failed' })
})

it('播放失败重试从请求的画质开始，保留时间和暂停状态', async () => {
  const { ctx, cores, source } = setup(undefined, true)
  await loaded(cores, 1)
  cores[0].currentTime = 37
  cores[0].paused = true

  for (let count = 2; count <= 4; count++) {
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('当前候选播放失败')])
    await loaded(cores, count)
  }
  const error = new Error('最后一个候选播放失败')
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  expect(source.fatalError.value).toBe(error)
  expect(source.canRetry.value).toBe(true)

  await source.retry()
  expect(cores[4].type).toBe(PlayerCoreType.AvPlayer)
  expect(cores[4].load).toHaveBeenCalledWith('/original', 37, false)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toBeUndefined()
  expect(source.canRetry.value).toBe(false)
})

it.each(['clear', 'replace'])('重置视频源后忽略上一集迟到的加载和可播放信号：%s', async (action) => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  const switchDriver = vi.mocked(ctx.driver.switchDriver)
  const createCore = switchDriver.getMockImplementation()!
  let finishLoad!: () => void
  switchDriver.mockImplementationOnce(async (type) => {
    await createCore(type)
    cores[1].load.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishLoad = resolve
    }))
  })
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('上一集播放失败')])
  await loaded(cores, 2)
  expect(source.recovery.value?.kind).toBe('switching')

  ctx.rootProps.sources.value = action === 'clear' ? [] : [{ ...original, url: '/new-episode' }]
  await nextTick()
  if (action === 'replace')
    await loaded(cores, 3)
  cores[1].canplay = true
  ctx.eventMitt.emit(EVENTS.CANPLAY, ctx)
  finishLoad()
  await nextTick()

  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value).toBeUndefined()
  expect(source.current.value?.url).toBe(action === 'clear' ? undefined : '/new-episode')
})

it.each([
  {
    name: 'AvPlayer → MP4 → 原生 → HLS → 原生 HLS，最后接手成功',
    sources: [original, hls],
    chain: [PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Native, PlayerCoreType.Hls, PlayerCoreType.Native],
    exhausted: false,
  },
  {
    name: 'AvPlayer → HLS → 原生 HLS，候选全部失败',
    sources: [{ ...original, extension: 'mkv' }, hls],
    chain: [PlayerCoreType.AvPlayer, PlayerCoreType.Hls, PlayerCoreType.Native],
    exhausted: true,
  },
  {
    name: '直接播放 HLS → 原生 HLS，最后接手成功',
    sources: [hls],
    chain: [PlayerCoreType.Hls, PlayerCoreType.Native],
    exhausted: false,
  },
])('$name，中央提示反映回退结果', async ({ sources, chain, exhausted }) => {
  vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('probably')
  const { ctx, cores, source } = setup(sources)
  const switchDriver = vi.mocked(ctx.driver.switchDriver)
  const createCore = switchDriver.getMockImplementation()!
  await loaded(cores, 1)

  for (const [index, type] of chain.slice(0, -1).entries()) {
    const core = cores[index]
    expect(core.type).toBe(type)
    let finishSwitch!: () => void
    const pendingSwitch = new Promise<void>((resolve) => {
      finishSwitch = resolve
    })
    switchDriver.mockImplementationOnce(async (nextType) => {
      await pendingSwitch
      await createCore(nextType)
    })

    const error = new Error(`${type} 播放失败`)
    core.loadError = error
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
    try {
      await nextTick()
      expect(ctx.playerCore.value).toBe(core)
      expect(core.loadError).toBe(error)
      expect(source.fatalError.value).toBeUndefined()
      expect(source.recovery.value).toEqual({ kind: 'switching', reason: 'playback-failed', cause: error })
    }
    finally {
      finishSwitch()
    }
    await loaded(cores, index + 2)
  }

  expect(cores.map(core => core.type)).toEqual(chain)
  expect(source.fatalError.value).toBeUndefined()
  expect(source.recovery.value?.kind).toBe('recovered')
  const finalError = new Error(exhausted ? '最后一个候选播放失败' : '字幕跳转失败')
  cores[chain.length - 1].loadError = finalError
  if (exhausted) {
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, finalError])
    expect(source.recovery.value).toBeUndefined()
  }
  expect(source.fatalError.value).toBe(exhausted ? finalError : undefined)
})

it.each([true, false])('回退和手动换源保留用户实际暂停状态 %s，且不改自动播放偏好', async (paused) => {
  const { ctx, cores, source } = setup(undefined, true)
  await loaded(cores, 1)
  cores[0].paused = paused
  cores[0].currentTime = 42
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('AvPlayer 失败')])
  await loaded(cores, 2)
  expect(cores[1].paused).toBe(paused)
  expect(cores[1].currentTime).toBe(42)
  expect(ctx.rootPropsVm.autoPlay.value).toBe(true)
  await source.changeQuality(original)
  expect(cores[2].type).toBe(PlayerCoreType.AvPlayer)
  expect(cores[2].paused).toBe(paused)
  expect(cores[2].currentTime).toBe(42)
  expect(ctx.rootPropsVm.autoPlay.value).toBe(true)
})

it('同一次加载的 error 事件和 reject 不会跳过 MP4', async () => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  const switchDriver = ctx.driver.switchDriver
  ctx.driver.switchDriver = async (type) => {
    await switchDriver(type)
    if (type === PlayerCoreType.AvPlayer) {
      cores[cores.length - 1].load.mockImplementationOnce(async () => {
        const error = new Error('加载失败')
        ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
        throw error
      })
    }
  }
  await source.changeQuality(original)
  await loaded(cores, 3)
  expect(cores.map(core => core.type)).toEqual([PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer, PlayerCoreType.Mp4])
  expect(cores[2].load).toHaveBeenCalledWith('/original', 5, false)
})

it('初始化失败也会回退，手动换源重新尝试默认 AvPlayer 核心', async () => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  const switchDriver = ctx.driver.switchDriver
  ctx.driver.switchDriver = async (type) => {
    await switchDriver(type)
    if (type === PlayerCoreType.AvPlayer)
      cores[cores.length - 1].init.mockRejectedValueOnce(new Error('初始化失败'))
  }
  await source.changeQuality(original)
  await loaded(cores, 3)
  expect(cores[2].type).toBe(PlayerCoreType.Mp4)
  ctx.driver.switchDriver = switchDriver
  await source.changeQuality(original)
  expect(cores[cores.length - 1].type).toBe(PlayerCoreType.AvPlayer)
})

it('load 单独拒绝时回退 MP4，仍保留请求的起播位置', async () => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  cores[0].currentTime = 42
  const switchDriver = ctx.driver.switchDriver
  ctx.driver.switchDriver = async (type) => {
    await switchDriver(type)
    if (type === PlayerCoreType.AvPlayer)
      cores[cores.length - 1].load.mockRejectedValueOnce(new Error('加载失败'))
  }
  await source.changeQuality(original)
  expect(cores[cores.length - 1].type).toBe(PlayerCoreType.Mp4)
  expect(cores[cores.length - 1].load).toHaveBeenCalledWith('/original', 42, false)
})

it('新源切换期间旧监听和迟到 load reject 不能替换新源', async () => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  let rejectLoad!: (error: Error) => void
  let oldHandler: ((event: [PlayerContext, unknown]) => void) | undefined
  const switchDriver = ctx.driver.switchDriver
  ctx.driver.switchDriver = async (type) => {
    await switchDriver(type)
    if (cores.length === 2) {
      cores[1].load.mockImplementationOnce(() => new Promise<void>((_, reject) => {
        rejectLoad = reject
        const handlers = ctx.eventMitt.emitter.all.get(EVENTS.ERROR)
        oldHandler = handlers?.[handlers.length - 1] as typeof oldHandler
      }))
    }
  }
  const pending = source.changeQuality({ ...original, url: '/A' })
  await loaded(cores, 2)
  await source.changeQuality({ ...original, url: '/B' })
  oldHandler?.([ctx, new Error('A 迟到事件')])
  rejectLoad(new Error('A 迟到拒绝'))
  await pending
  expect(cores).toHaveLength(3)
  expect(cores[2].load).toHaveBeenCalledWith('/B', 5, false)
  expect(source.current.value?.url).toBe('/B')
})

it('驱动销毁后尚未创建新实例时仍接受最新手动画质选择', async () => {
  const { ctx, cores, source } = setup()
  await loaded(cores, 1)
  const switchDriver = ctx.driver.switchDriver
  let finishSwitch!: () => void
  let switching = false
  ctx.driver.switchDriver = async (type) => {
    if (!switching) {
      switching = true
      ctx.playerCore.value = undefined
      await new Promise<void>((resolve) => {
        finishSwitch = resolve
      })
    }
    await switchDriver(type)
  }
  const previous = source.changeQuality({ ...original, url: '/A' })
  await vi.waitFor(() => expect(finishSwitch).toBeTypeOf('function'))
  const latest = source.changeQuality({ ...original, url: '/B' })
  finishSwitch()
  await Promise.all([previous, latest])
  expect(cores[cores.length - 1].load).toHaveBeenCalledWith('/B', 5, false)
  expect(cores[1].load).not.toHaveBeenCalled()
})

it.each([
  ['MP4', PlayerCoreType.Native, PlayerCoreType.Native],
  ['MOV', PlayerCoreType.Native, PlayerCoreType.Native],
  ['MKV', PlayerCoreType.Native, PlayerCoreType.Native],
  ['mp4', PlayerCoreType.Mp4, PlayerCoreType.Mp4],
  ['MOV', PlayerCoreType.Mp4, PlayerCoreType.Mp4],
  ['AVI', PlayerCoreType.Mp4, PlayerCoreType.AvPlayer],
  ['mp4', PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer],
  ['MP4', PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer],
  ['mov', PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer],
  ['MOV', PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer],
  ['webm', PlayerCoreType.Mp4, PlayerCoreType.Native],
  ['mkv', PlayerCoreType.AvPlayer, PlayerCoreType.AvPlayer],
] as const)('首选核心按格式适用范围生效：%s / %s', async (extension, preferred, expected) => {
  const { cores } = setup([{ ...original, extension }], false, preferred)
  await loaded(cores, 1)
  expect(cores[0].type).toBe(expected)
})

it.each([
  [PlayerCoreType.Mp4, 'mp4', [PlayerCoreType.Mp4, PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.Mp4, 'MOV', [PlayerCoreType.Mp4, PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.AvPlayer, 'mp4', [PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.AvPlayer, 'MOV', [PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.Native, 'MP4', [PlayerCoreType.Native, PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Hls]],
] as const)('首选 %s 的 %s 失败后按顺序回退，保留进度和暂停', async (preferred, extension, chain) => {
  const { ctx, cores } = setup([{ ...original, extension }, hls], true, preferred)
  await loaded(cores, 1)
  expect(cores[0].type).toBe(preferred)
  cores[0].currentTime = 37
  cores[0].paused = true

  for (let count = 2; count <= chain.length; count++) {
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('终止性错误')])
    await loaded(cores, count)
    expect(cores[count - 1].load).toHaveBeenCalledWith(count === chain.length ? '/hls' : '/original', 37, false)
    expect(cores[count - 1].currentTime).toBe(37)
    expect(cores[count - 1].paused).toBe(true)
  }
  expect(cores.map(core => core.type)).toEqual(chain)
  expect(ctx.rootPropsVm.autoPlay.value).toBe(true)
})

it('native 首选的 MKV 失败后尝试 AvPlayer', async () => {
  const { ctx, cores } = setup([{ ...original, extension: 'MKV' }], false, PlayerCoreType.Native)
  await loaded(cores, 1)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('不支持 MKV')])
  await loaded(cores, 2)
  expect(cores.map(core => core.type)).toEqual([PlayerCoreType.Native, PlayerCoreType.AvPlayer])
})

it('修改偏好不重载、不改当前候选链，下次手动加载才应用', async () => {
  const { ctx, cores, preference, source } = setup(undefined, false, PlayerCoreType.Native)
  await loaded(cores, 1)
  preference.value = PlayerCoreType.Mp4
  await nextTick()
  expect(cores).toHaveLength(1)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('Native 失败')])
  await loaded(cores, 2)
  expect(cores[1].type).toBe(PlayerCoreType.AvPlayer)
  await source.changeQuality(original)
  expect(cores[2].type).toBe(PlayerCoreType.Mp4)
})

it.each([
  ['auto', [PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.Mp4, [PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.AvPlayer, [PlayerCoreType.AvPlayer, PlayerCoreType.Native, PlayerCoreType.Hls]],
  [PlayerCoreType.Native, [PlayerCoreType.Native, PlayerCoreType.AvPlayer, PlayerCoreType.Hls]],
] as const)('mP4 核心不受支持时保留 %s 偏好并继续回退', async (preferred, chain) => {
  support.mp4 = false
  const { ctx, cores, preference } = setup(undefined, false, preferred)
  await loaded(cores, 1)
  for (let count = 2; count <= chain.length; count++) {
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('播放失败')])
    await loaded(cores, count)
  }
  expect(cores.map(core => core.type)).toEqual(chain)
  expect(preference.value).toBe(preferred)
})

it('hLS.js 不支持时使用原生 HLS，忽略原文件偏好', async () => {
  support.hls = false
  vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('maybe')
  const { cores } = setup([hls], false, PlayerCoreType.Mp4)
  await loaded(cores, 1)
  expect(cores[0].type).toBe(PlayerCoreType.Native)
  expect(cores[0].load).toHaveBeenCalledWith('/hls', 5)
})

it('hLS.js 终止性失败后尝试同 URL 原生 HLS', async () => {
  vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('probably')
  const { ctx, cores } = setup([hls])
  await loaded(cores, 1)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new Error('HLS fatal')])
  await loaded(cores, 2)
  expect(cores[1].type).toBe(PlayerCoreType.Native)
  expect(cores[1].load).toHaveBeenCalledWith('/hls', 5, false)
})

it('没有可用 HLS 核心时显示错误而非无限等待', async () => {
  support.hls = false
  const { source, cores } = setup([hls])
  await vi.waitFor(() => expect(source.fatalError.value).toBeInstanceOf(Error))
  expect(cores).toHaveLength(0)
})

it('片源列表为空时等待结果，获取失败后才提供错误', async () => {
  const { ctx, cores, source, upstreamError } = setup([])
  expect(source.fatalError.value).toBeUndefined()

  const error = new Error('无法取得播放地址')
  upstreamError.value = error
  expect(source.fatalError.value).toBe(error)
  expect(source.canRetry.value).toBe(false)

  ctx.rootProps.sources.value = [original]
  await loaded(cores, 1)
  expect(source.fatalError.value).toBeUndefined()
})

it.each(['AbortError', 'NotAllowedError'])('%s 不触发核心回退', async (name) => {
  const { ctx, cores } = setup()
  await loaded(cores, 1)
  ctx.eventMitt.emit(EVENTS.ERROR, [ctx, new DOMException('操作中断或需用户交互', name)])
  await nextTick()
  expect(cores).toHaveLength(1)
})
