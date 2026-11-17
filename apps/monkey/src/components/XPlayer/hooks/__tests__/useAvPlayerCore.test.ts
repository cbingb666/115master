// @vitest-environment jsdom

import type { AVPlayerOptions } from '@libmedia/avplayer'
import type { AvPlayerRuntimeInfo } from '../playerCore/avPlayerRuntimeInfo'
import type { Stream } from '../playerCore/useAvPlayerCore'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []
const load = vi.fn<() => Promise<void>>()
const setPlaybackRate = vi.fn<(rate: number) => void>()
const getRuntimeInfo = vi.fn<() => Promise<AvPlayerRuntimeInfo>>()
const getStreams = vi.fn<() => Promise<Stream[]>>()
const isMSE = vi.fn(() => false)
const play = vi.fn(async () => {})
const pause = vi.fn(async () => {})
/** 默认处于 AVPlayerStatus.LOADED。 */
const getStatus = vi.fn(() => 4)
let playerOptions: AVPlayerOptions | undefined
const handlers = new Map<string, (value?: number | Error) => void>()
const playerEvents = {
  PLAYING: 'avplayer-playing',
  PAUSED: 'avplayer-paused',
  ENDED: 'avplayer-ended',
  LOADED: 'avplayer-loaded',
  SEEKING: 'avplayer-seeking',
  SEEKED: 'avplayer-seeked',
  TIMEOUT: 'avplayer-timeout',
  TIME: 'avplayer-time',
  ERROR: 'avplayer-error',
}

beforeEach(() => {
  playerOptions = undefined
  handlers.clear()
  load.mockReset()
  setPlaybackRate.mockReset()
  getRuntimeInfo.mockReset().mockResolvedValue({ mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' } })
  getStreams.mockReset().mockResolvedValue([])
  isMSE.mockReset().mockReturnValue(false)
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset().mockResolvedValue(undefined)
  getStatus.mockReset().mockReturnValue(4)
  load.mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:avplayer' }
    static revokeObjectURL() {}
  })
  vi.stubGlobal('AVPlayer', {
    default: class {
      canvas = document.createElement('canvas')
      listeners = {}
      load = load
      setPlaybackRate = setPlaybackRate
      play = play
      pause = pause
      getStatus = getStatus
      isMSE = isMSE
      getRuntimeInfo = getRuntimeInfo
      getStreams = getStreams
      constructor(options: AVPlayerOptions & { container: HTMLDivElement }) {
        playerOptions = options
        options.container.append(this.canvas)
      }

      hasVideo = () => true
      getDuration = () => 60000n
      getStats = () => undefined
      getSelectedVideoStreamId = () => 0
      getSelectedSubtitleStreamId = () => -1
      isSuspended = () => false
      setVolume() {}
      resize() {}
      async resume() {}

      on(event: string, handler: (value?: number | Error) => void) {
        handlers.set(event, handler)
      }

      async destroy() { this.canvas.remove() }
    },
    Events: playerEvents,
  })
})

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  document.head.querySelectorAll('script[src="blob:avplayer"]').forEach(script => script.remove())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const eventMitt = new EventMitt()
  const core = scope.run(() => useAvPlayerCore({
    logger: xPlayerLogger,
    rootProps: {},
    eventMitt,
  } as unknown as PlayerContext))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)
  return { core, container, eventMitt }
}

it.each([
  [0.3, 0.3],
  [1, 1],
  [3, 3],
  [15, 15],
  [0.1, 0.3],
  [20, 15],
])('倍速 %s 在内核支持范围内生效，状态与实际请求一致：%s', async (requested, expected) => {
  const { core, container } = setup()
  const pending = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await pending

  core.setPlaybackRate(requested)

  expect(setPlaybackRate).toHaveBeenCalledExactlyOnceWith(expected)
  expect(core.playbackRate.value).toBe(expected)
})

it('从同版发布包的 CDN 加载 RealMedia 和 Windows Media WASM 解码器', async () => {
  const { core, container } = setup()
  const pending = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await pending

  const groups = [
    { name: 'rv', codecs: [5, 6, 68, 69] },
    { name: 'ra', codecs: [86036, 86057, 86073] },
    { name: 'wmv', codecs: [17, 18, 70, 71] },
    { name: 'wma', codecs: [86023, 86024, 86052, 86053, 86054] },
  ]
  for (const { name, codecs } of groups) {
    for (const codec of codecs)
      expect(playerOptions!.getWasm!('decoder', codec)).toBe(`https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.3/wasm/decode/${name}-simd.wasm`)
  }
})

it('从同版发布包加载按需使用的 WASM 资源', async () => {
  const { core, container } = setup()
  const pending = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await pending

  const base = 'https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.3/wasm'
  expect(playerOptions!.getWasm!('decoder', 27)).toBe(`${base}/decode/h264-simd.wasm`)
  expect(playerOptions!.getWasm!('resampler')).toBe(`${base}/resample/resample-simd.wasm`)
  expect(playerOptions!.getWasm!('stretchpitcher')).toBe(`${base}/stretchpitch/stretchpitch-simd.wasm`)
})

it('使用外部模块的构造函数和事件初始化播放器并更新播放状态', async () => {
  const { core, container, eventMitt } = setup()
  const onPlaying = vi.fn()
  const onEnded = vi.fn()
  const onError = vi.fn()
  eventMitt.on('playing', onPlaying)
  eventMitt.on('ended', onEnded)
  eventMitt.on('error', onError)
  const pending = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await pending

  expect(core.loadError.value).toBeNull()
  expect(core.getRenderElement()).toBe(container.querySelector('canvas'))
  expect(core.getRenderElement()).not.toBeNull()

  handlers.get(playerEvents.PLAYING)?.()
  expect(core.paused.value).toBe(false)
  expect(onPlaying).toHaveBeenCalledOnce()
  handlers.get(playerEvents.PAUSED)?.()
  expect(core.paused.value).toBe(true)

  handlers.get(playerEvents.PLAYING)?.()
  handlers.get(playerEvents.ENDED)?.()
  expect(onEnded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventMitt }))
  expect(core.paused.value).toBe(true)

  handlers.get(playerEvents.LOADED)?.()
  expect(core.loaded.value).toBe(true)
  expect(core.isLoading.value).toBe(false)
  handlers.get(playerEvents.SEEKING)?.()
  expect(core.isLoading.value).toBe(true)
  handlers.get(playerEvents.SEEKED)?.()
  expect(core.isLoading.value).toBe(false)
  handlers.get(playerEvents.TIME)?.(1250)
  expect(core.currentTime.value).toBe(1.25)

  const error = new Error('视频加载失败')
  handlers.get(playerEvents.ERROR)?.(error)
  expect(core.loadError.value).toBe(error)
  expect(onError).toHaveBeenCalledWith([expect.objectContaining({ eventMitt }), error])
})

it('外部播放器模块加载失败时上报错误', async () => {
  const { core, container, eventMitt } = setup()
  const onError = vi.fn()
  eventMitt.on('error', onError)
  const pending = core.init(container)
  const failure = expect(pending).rejects.toThrow('加载 @cbingb666/libmedia 模块失败')
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('error'))
  await failure

  expect(core.getRenderElement()).toBeNull()
  expect(core.loadError.value).toEqual(expect.objectContaining({ message: expect.stringContaining('加载 @cbingb666/libmedia 模块失败') }))
  expect(onError).toHaveBeenCalledWith([expect.objectContaining({ eventMitt }), core.loadError.value])
})

it('有视频流但没有可用解码器时上报错误，让候选链回退', async () => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([{ mediaType: 'Video', codecparProxy: { codecId: 0 } } as Stream])
  const { core, container, eventMitt } = setup()
  const onError = vi.fn()
  eventMitt.on('error', onError)
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  playerOptions!.getWasm!('decoder', 0, 0)

  await expect(
    core.load('https://media.example.test/video.avi', undefined, false),
  ).rejects.toThrow('AVPlayer has no supported video decoder')
  expect(play).not.toHaveBeenCalled()
  expect(onError).toHaveBeenCalledWith([expect.objectContaining({ eventMitt }), expect.objectContaining({ message: 'AVPlayer has no supported video decoder' })])
})

it('存在可用视频流时不受其他不支持的流影响', async () => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([
    { mediaType: 'Video', codecparProxy: { codecId: 0 } } as Stream,
    { mediaType: 'Video', codecparProxy: { codecId: 12 } } as Stream,
  ])
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  playerOptions!.getWasm!('decoder', 0, 0)

  await expect(core.load('https://media.example.test/video.avi', undefined, false)).resolves.toBeUndefined()
})

it('销毁播放器后迟到的外部解码器加载不得重新创建渲染实例', async () => {
  const { core, container } = setup()

  const pending = core.init(container)
  const script = document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!
  await core.destroy()
  const canceled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  script.dispatchEvent(new Event('load'))
  await canceled

  expect(core.getRenderElement()).toBeNull()
  expect(container.children).toHaveLength(0)
})

it('销毁取消待完成加载并忽略旧播放器事件', async () => {
  const { core, container, eventMitt } = setup()
  const errors = vi.fn()
  eventMitt.on('error', errors)
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  const loading = core.load('/pending.mkv', 42, false)
  expect(core.currentTime.value).toBe(42)
  const canceled = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  await canceled
  handlers.get(playerEvents.ERROR)?.(new Error('late'))
  handlers.get(playerEvents.TIME)?.(12000)
  expect(errors).not.toHaveBeenCalled()
  expect(core.currentTime.value).toBe(0)
})

it('加载后即查询运行信息，播放完成与 WebCodecs 回退后继续刷新', async () => {
  vi.useFakeTimers()
  load.mockResolvedValue(undefined)
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  await core.load('https://media.example.test/video.mkv', undefined, false)
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value?.videoDecoder?.backend).toBe('webcodecs')
  expect(getRuntimeInfo).toHaveBeenCalled()

  await core.play()
  expect(core.runtimeInfo.value).toEqual({ mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' } })
  getRuntimeInfo.mockResolvedValue({ mode: 'custom', videoDecoder: { backend: 'wasm', wasm: { variant: 'unknown', variantSource: 'unknown', threadCount: 0 } } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value).toEqual({ mode: 'custom', videoDecoder: { backend: 'wasm', wasm: { variant: 'unknown', variantSource: 'unknown', threadCount: 0 } } })
})

it('换源与销毁清除模式，忽略旧解码管线的迟到结果', async () => {
  vi.useFakeTimers()
  load.mockResolvedValue(undefined)
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  await core.load('https://media.example.test/first.mkv')
  expect(core.runtimeInfo.value?.videoDecoder?.backend).toBe('webcodecs')

  let finish!: (info: AvPlayerRuntimeInfo) => void
  getRuntimeInfo.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  await vi.advanceTimersByTimeAsync(1000)
  getRuntimeInfo.mockResolvedValue({ mode: 'unknown' })
  await core.load('https://media.example.test/second.mp4', undefined, false)
  expect(core.runtimeInfo.value).toEqual({ mode: 'unknown' })
  getRuntimeInfo.mockResolvedValue({ mode: 'mse', videoDecoder: { backend: 'browser' } })
  await core.play()
  expect(core.runtimeInfo.value).toEqual({ mode: 'mse', videoDecoder: { backend: 'browser' } })
  finish({ mode: 'custom', videoDecoder: { backend: 'wasm', wasm: { variant: 'unknown', variantSource: 'unknown', threadCount: 0 } } })
  await vi.advanceTimersByTimeAsync(0)
  expect(core.runtimeInfo.value).toEqual({ mode: 'mse', videoDecoder: { backend: 'browser' } })

  isMSE.mockReturnValue(false)
  getRuntimeInfo.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  await vi.advanceTimersByTimeAsync(1000)
  await core.destroy()
  finish({ mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value).toBeUndefined()
})

it('play 尚未完成时也展示内核原始状态，不因启动卡住而隐藏诊断', async () => {
  vi.useFakeTimers()
  load.mockResolvedValue(undefined)
  getRuntimeInfo.mockResolvedValue({ mode: 'unknown' })
  let finishPlay!: () => void
  play.mockImplementationOnce(() => new Promise<void>(resolve => finishPlay = resolve))
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  const loading = core.load('https://media.example.test/sample.iso')
  void loading.catch(() => {})
  await vi.advanceTimersByTimeAsync(1000)
  expect(play).toHaveBeenCalledOnce()
  expect(core.runtimeInfo.value).toEqual({ mode: 'unknown' })
  getRuntimeInfo.mockResolvedValue({ mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-software' } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value?.videoDecoder?.backend).toBe('webcodecs')
  finishPlay()
  await loading
})

it('诊断查询异常时显示 unknown，并在下次轮询恢复', async () => {
  vi.useFakeTimers()
  load.mockResolvedValue(undefined)
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  await core.load('https://media.example.test/sample.mp4')
  getRuntimeInfo.mockRejectedValueOnce(new Error('diagnostics unavailable'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value).toEqual({ mode: 'unknown' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(core.runtimeInfo.value?.videoDecoder?.backend).toBe('webcodecs')
})

it.each([
  ['STOPPED', 0],
  ['LOADING', 3],
  ['PLAYING', 5],
  ['SEEKING', 9],
  ['CHANGING', 10],
])('点击时内核为 %s，不发送非法播放命令', async (_name, status) => {
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  getStatus.mockReturnValue(status)
  await expect(core.togglePlay()).resolves.toBeUndefined()
  expect(play).not.toHaveBeenCalled()
  expect(pause).not.toHaveBeenCalled()
})

it('快速暂停后继续播放，等待暂停完成再执行最后一次点击', async () => {
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  getStatus.mockReturnValue(6) // PLAYED
  core.paused.value = false
  let finishPause!: () => void
  pause.mockImplementationOnce(async () => {
    await new Promise<void>(resolve => finishPause = resolve)
    getStatus.mockReturnValue(8) // PAUSED
  })
  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(6)
  })
  const pausing = core.togglePlay()
  const resuming = core.togglePlay()
  expect(pause).toHaveBeenCalledOnce()
  expect(play).not.toHaveBeenCalled()
  finishPause()
  await Promise.all([pausing, resuming])
  expect(play).toHaveBeenCalledOnce()
  expect(core.paused.value).toBe(false)
})

it('首次启动中的暂停点击等待 play 完成，不操作半初始化管线', async () => {
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  let finishPlay!: () => void
  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(5) // PLAYING
    await new Promise<void>(resolve => finishPlay = resolve)
    getStatus.mockReturnValue(6) // PLAYED
  })
  pause.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(8)
  })
  const playing = core.play()
  const pausing = core.togglePlay()
  expect(pause).not.toHaveBeenCalled()
  finishPlay()
  await Promise.all([playing, pausing])
  expect(pause).toHaveBeenCalledOnce()
  expect(core.paused.value).toBe(true)
})

it('换源后不执行上一次点击排队的恢复命令', async () => {
  load.mockResolvedValue(undefined)
  const { core, container } = setup()
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  getStatus.mockReturnValue(6)
  core.paused.value = false
  let finishPause!: () => void
  pause.mockImplementationOnce(() => new Promise<void>(resolve => finishPause = resolve))
  const pausing = core.togglePlay()
  const resuming = core.togglePlay()
  await core.load('https://media.example.test/replacement.mp4', undefined, false)
  finishPause()
  await Promise.all([pausing, resuming])
  expect(play).not.toHaveBeenCalled()
})

it('点击播放的真实错误进入错误通道，不向 UI 抛出未处理的 Promise', async () => {
  const { core, container, eventMitt } = setup()
  const errors = vi.fn()
  eventMitt.on('error', errors)
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  const error = new Error('decoder unavailable')
  play.mockRejectedValueOnce(error)
  await expect(core.togglePlay()).resolves.toBeUndefined()
  expect(core.loadError.value).toBe(error)
  expect(errors).toHaveBeenCalledOnce()
})
