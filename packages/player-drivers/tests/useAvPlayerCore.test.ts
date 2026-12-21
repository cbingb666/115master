// @vitest-environment jsdom

import type { AvPlayerRuntimeInfo, MediaEvents, PlayerCoreAdapter } from '@115master/player-session'
import type { AVPlayerOptions } from '@libmedia/avplayer'
import type { PlayerDriverEnvironment } from '../src/index.js'
import type { Stream } from '../src/useAvPlayerCore.js'
import { EventMitt, EVENTS, PlayerCoreType, usePlaybackSession } from '@115master/player-session'
import { Logger } from '@115master/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { avPlayerIntegrity } from '../src/libmedia.js'

let useAvPlayerCore: typeof import('../src/useAvPlayerCore.js').useAvPlayerCore
const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []
const fetchModule = vi.fn<typeof fetch>()
const revokeObjectURL = vi.fn<typeof URL.revokeObjectURL>()
const loadModule = vi.fn<NonNullable<PlayerDriverEnvironment['loadModule']>>()
const load = vi.fn<() => Promise<void>>()
const setVolume = vi.fn<(volume: number, force?: boolean) => void>()
const setPlaybackRate = vi.fn<(rate: number) => void>()
const getRuntimeInfo = vi.fn<() => Promise<AvPlayerRuntimeInfo>>()
const getStats = vi.fn<() => { videoCurrentTime: bigint } | undefined>()
const getStreams = vi.fn<() => Promise<Stream[]>>()
const isMSE = vi.fn(() => false)
const getSelectedAudioStreamId = vi.fn(() => -1)
const selectAudio = vi.fn<(id: number) => Promise<void>>()
const resume = vi.fn<() => Promise<void>>()
const isSuspended = vi.fn(() => false)
const seek = vi.fn<() => Promise<void>>()
const destroy = vi.fn<() => Promise<void>>()
const disconnect = vi.fn()
const play = vi.fn(async () => {})
const pause = vi.fn(async () => {})
const resize = vi.fn<(width: number, height: number) => void>()
/** 默认处于 AVPlayerStatus.LOADED。 */
const getStatus = vi.fn(() => 4)
let playerOptions: (AVPlayerOptions & { container: HTMLDivElement }) | undefined
let playerModule: unknown
const handlers = new Map<string, (value?: number | Error) => void>()
const playerEvents = {
  PLAYED: 'avplayer-played',
  PAUSED: 'avplayer-paused',
  ENDED: 'avplayer-ended',
  LOADED: 'avplayer-loaded',
  SEEKING: 'avplayer-seeking',
  SEEKED: 'avplayer-seeked',
  TIMEOUT: 'avplayer-timeout',
  TIME: 'avplayer-time',
  ERROR: 'avplayer-error',
  PROGRESS: 'avplayer-progress',
  CHANGED: 'avplayer-changed',
  FIRST_VIDEO_RENDERED: 'avplayer-first-video-rendered',
}

beforeEach(async () => {
  vi.resetModules()
  loadModule.mockReset().mockImplementation(async <T>() => playerModule as T)
  fetchModule.mockReset().mockImplementation(async () => new Response('export {}'))
  vi.stubGlobal('fetch', fetchModule)
  const coreModule = await import('../src/useAvPlayerCore.js')
  useAvPlayerCore = coreModule.useAvPlayerCore
  playerOptions = undefined
  handlers.clear()
  load.mockReset()
  seek.mockReset().mockResolvedValue(undefined)
  destroy.mockReset().mockResolvedValue(undefined)
  disconnect.mockReset()
  setVolume.mockReset()
  setPlaybackRate.mockReset()
  getRuntimeInfo.mockReset().mockResolvedValue({ mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' } })
  getStats.mockReset()
  getStreams.mockReset().mockResolvedValue([])
  isMSE.mockReset().mockReturnValue(false)
  getSelectedAudioStreamId.mockReset().mockReturnValue(-1)
  selectAudio.mockReset().mockImplementation(async (id) => {
    getSelectedAudioStreamId.mockReturnValue(id)
  })
  resume.mockReset().mockResolvedValue(undefined)
  isSuspended.mockReset().mockReturnValue(false)
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset().mockResolvedValue(undefined)
  resize.mockReset()
  getStatus.mockReset().mockReturnValue(4)
  load.mockImplementation(() => new Promise(() => {}))
  let objectUrlCount = 0
  revokeObjectURL.mockClear()
  vi.stubGlobal('URL', class extends URL {
    static revokeObjectURL = revokeObjectURL
    static createObjectURL() { return `blob:avplayer-${++objectUrlCount}` }
  })
  playerModule = {
    default: class {
      renderElement = isMSE() ? document.createElement('video') : document.createElement('canvas')
      listeners = {}
      load = load
      setVolume = setVolume
      setPlaybackRate = setPlaybackRate
      seek = seek
      play = play
      pause = pause
      getStatus = getStatus
      isMSE = isMSE
      getRuntimeInfo = getRuntimeInfo
      getStats = getStats
      getStreams = getStreams
      getSelectedAudioStreamId = getSelectedAudioStreamId
      selectAudio = selectAudio
      isSuspended = isSuspended
      resume = resume
      resize = resize
      constructor(options: AVPlayerOptions & { container: HTMLDivElement }) {
        playerOptions = options
        options.container.append(this.renderElement)
      }

      getAudioOutputNode = () => ({ disconnect })
      hasVideo = () => true
      getDuration = () => 60000n
      getSelectedVideoStreamId = () => 0
      getSelectedSubtitleStreamId = () => -1
      isHls = () => false
      isDash = () => false
      isLive = () => false

      on(event: string, handler: (value?: number | Error) => void) {
        handlers.set(event, handler)
      }

      async destroy() {
        await destroy()
        this.renderElement.remove()
      }
    },
    Events: playerEvents,
  }
})

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup(options?: Partial<PlayerDriverEnvironment>) {
  const scope = effectScope()
  scopes.push(scope)
  const eventMitt = new EventMitt<MediaEvents>()
  const core = scope.run(() => useAvPlayerCore({
    logger: new Logger('test'),
    events: eventMitt,
    loadModule,
    ...options,
  }))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)
  return { core, container, eventMitt, scope }
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function initCore(core: ReturnType<typeof useAvPlayerCore>, container: HTMLDivElement) {
  await core.init(container)
}

it.each([158, 159])('macOS Chrome %i 使用 WebGPU、硬解和渲染线程', async (version) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/${version}.0.0.0`)
  const { core, container } = setup()
  await core.init(container)
  expect(playerOptions).toMatchObject({ enableWebGPU: true, enableWebCodecs: true, enableHardware: true, enableWorker: true })
})

it('向 AVPlayer 传递应用指定的网络重试次数和凭据策略', async () => {
  const { core, container } = setup({ requestCredentials: 'include', avPlayerIoLoaderOptions: { retryCount: 2 } })
  await core.init(container)
  load.mockResolvedValueOnce()
  await core.load('/sample.mp4', undefined, false)
  expect(load).toHaveBeenCalledWith('/sample.mp4', {
    http: { credentials: 'include' },
    ioLoaderOptions: { retryCount: 2 },
  })
})

it('页面只下载一次内核，每次播放使用独立的执行环境', async () => {
  const first = setup()
  const second = setup()
  const response = deferred()
  fetchModule.mockImplementationOnce(async () => {
    await response.promise
    return new Response('export {}')
  })

  expect(fetchModule).not.toHaveBeenCalled()
  const initialized = Promise.all([first.core.init(first.container), second.core.init(second.container)])
  expect(fetchModule).toHaveBeenCalledExactlyOnceWith(
    'https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4/avplayer.js',
    { credentials: 'omit', integrity: avPlayerIntegrity },
  )
  expect(loadModule).not.toHaveBeenCalled()

  response.resolve()
  await initialized
  expect(loadModule).toHaveBeenCalledTimes(2)
  const frames = document.querySelectorAll('iframe')
  expect(frames).toHaveLength(2)
  expect(loadModule.mock.calls[0]![0].frame).toBe(frames[0])
  expect(loadModule.mock.calls[1]![0].frame).toBe(frames[1])
  await first.core.destroy()
  expect(document.querySelectorAll('iframe')).toHaveLength(1)
  expect(first.core.getRenderElement()).toBeNull()
  expect(second.core.getRenderElement()).toBe(second.container.querySelector('canvas'))

  const third = setup()
  await third.core.init(third.container)
  expect(third.core.getRenderElement()).toBe(third.container.querySelector('canvas'))
  expect(fetchModule).toHaveBeenCalledOnce()
  expect(revokeObjectURL).not.toHaveBeenCalled()
})

it('每个 AVPlayer 来源独立加载内核，并允许配置 Wasm 地址', async () => {
  const first = setup({ libmediaBaseUrl: '/local/libmedia/', wasmBaseUrl: '/custom/wasm/' })
  await first.core.init(first.container)
  expect(fetchModule).toHaveBeenCalledExactlyOnceWith('/local/libmedia/avplayer.js', { credentials: 'omit', integrity: avPlayerIntegrity })
  expect(playerOptions!.getWasm!('decoder', 27, 0)).toBe('/custom/wasm/decode/h264-simd.wasm')

  const second = setup({ libmediaBaseUrl: '/other/libmedia' })
  await second.core.init(second.container)
  expect(fetchModule).toHaveBeenLastCalledWith('/other/libmedia/avplayer.js', { credentials: 'omit', integrity: avPlayerIntegrity })
  expect(playerOptions!.getWasm!('decoder', 27, 0)).toBe('/other/libmedia/wasm/decode/h264-simd.wasm')
})

it('下载内核收到非成功响应时，下次初始化可重新下载', async () => {
  const first = setup()
  fetchModule.mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
  await expect(first.core.init(first.container)).rejects.toThrow('HTTP 503')
  expect(loadModule).not.toHaveBeenCalled()

  const second = setup()
  await initCore(second.core, second.container)

  expect(fetchModule).toHaveBeenCalledTimes(2)
  expect(second.core.getRenderElement()).toBe(second.container.querySelector('canvas'))
})

async function setupAudioTracks(preferred = false) {
  load.mockResolvedValue(undefined)
  getSelectedAudioStreamId.mockReturnValue(1)
  getStreams.mockResolvedValue([1, 2, 3].map(id => ({
    id,
    mediaType: 'Audio',
    metadata: { language: preferred && id === 2 ? 'eng' : 'jpn' },
    codecparProxy: { codecId: 86018, sampleRate: id === 3 ? 48000 : 44100, chLayout: { nbChannels: 2 } },
  } as unknown as Stream)))
  const { core, container, eventMitt } = setup()
  await initCore(core, container)
  const errors = vi.fn()
  eventMitt.on('error', errors)
  return { core, container, eventMitt, errors }
}

it('首次播放保留内核选中的默认音轨', async () => {
  const { core, errors } = await setupAudioTracks(true)

  await expect(core.load('/tracks.mkv')).resolves.toBeUndefined()

  expect(core.canplay.value).toBe(true)
  expect(core.audioStreamId.value).toBe(1)
  expect(selectAudio).not.toHaveBeenCalled()
  expect(core.audioWarning.value).toBeUndefined()
  expect(errors).not.toHaveBeenCalled()
})

it('音轨切换失败卡在切换状态时恢复播放控制，并保留原音轨', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  getStatus.mockReturnValue(6)
  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(6)
  })
  pause.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(8)
  })
  const cause = new Error('audio decoder unavailable')
  selectAudio.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(10)
    throw cause
  })

  await core.setAudioStream(2)

  expect(core.paused.value).toBe(false)
  expect(core.audioStreamId.value).toBe(1)
  expect(core.audioWarning.value?.cause).toBe(cause)
  expect(pause).toHaveBeenCalledOnce()
  expect(play).toHaveBeenCalledTimes(2)
  expect(errors).not.toHaveBeenCalled()
})

it('内部暂停失败时，回退错误保留继续播放的意图', async () => {
  const { core, eventMitt, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  getStatus.mockReturnValue(6)
  selectAudio.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(10)
    throw new Error('audio decoder unavailable')
  })
  const cause = new Error('cannot pause pipeline')
  pause.mockImplementationOnce(async () => {
    handlers.get(playerEvents.PAUSED)?.()
    throw cause
  })
  const pausedDuringError = vi.fn(() => core.paused.value)
  eventMitt.on('error', pausedDuringError)

  await core.setAudioStream(2)

  expect(errors).toHaveBeenCalledExactlyOnceWith(cause)
  expect(pausedDuringError).toHaveReturnedWith(false)
})

it('切轨静默失败时保留实际音轨，下次成功后清除提示', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  selectAudio.mockResolvedValueOnce(undefined)

  await core.setAudioStream(2)

  expect(core.audioStreamId.value).toBe(1)
  expect(core.audioWarning.value).toMatchObject({ message: expect.any(String), cause: expect.any(Error) })
  expect(errors).not.toHaveBeenCalled()

  await core.setAudioStream(3)

  expect(core.audioStreamId.value).toBe(3)
  expect(core.audioWarning.value).toBeUndefined()
})

it('连续切轨只展示最新请求的结果', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const started = deferred()
  const obsolete = deferred()
  selectAudio.mockImplementationOnce(() => {
    started.resolve()
    return obsolete.promise
  })
  const superseded = core.setAudioStream(2)
  await started.promise
  const latest = core.setAudioStream(3)
  obsolete.reject(new Error('obsolete error'))
  await Promise.all([superseded, latest])

  expect(core.audioStreamId.value).toBe(3)
  expect(core.audioWarning.value).toBeUndefined()
  expect(errors).not.toHaveBeenCalled()
})

it.each(['load', 'destroy'] as const)('切轨迟到的失败在 %s 后失效', async (operation) => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const started = deferred()
  const obsolete = deferred()
  selectAudio.mockImplementationOnce(() => {
    started.resolve()
    return obsolete.promise
  })
  const selection = core.setAudioStream(2)
  await started.promise
  if (operation === 'load')
    await core.load('/replacement.mkv', undefined, false)
  else
    await core.destroy()
  obsolete.reject(new Error('obsolete error'))
  await selection

  expect(core.audioStreamId.value).toBeNull()
  expect(core.audioWarning.value).toBeUndefined()
  expect(errors).not.toHaveBeenCalled()
})

it('能播放视频但没有选中任何音轨时给出提示', async () => {
  const { core, errors } = await setupAudioTracks()
  getSelectedAudioStreamId.mockReturnValue(-1)

  await core.load('/tracks.mkv')

  expect(core.canplay.value).toBe(true)
  expect(core.audioStreamId.value).toBeNull()
  expect(core.audioWarning.value).toMatchObject({ message: expect.any(String), cause: expect.any(Error) })
  expect(errors).not.toHaveBeenCalled()
})

it.each(['buffering', 'paused', 'media-error', 'stuck'] as const)('切换 MSE 音轨被拒绝后按实际恢复结果处理 %s', async (outcome) => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  isMSE.mockReturnValue(true)
  const video = playerOptions!.container.appendChild(document.createElement('video'))
  const mediaError = { code: 3, message: 'video decoding failed' }
  getStatus.mockReturnValue(6)
  if (outcome === 'paused')
    await core.pause()
  pause.mockImplementationOnce(async () => {
    if (outcome !== 'stuck')
      getStatus.mockReturnValue(8)
  })
  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(6)
    if (outcome === 'media-error')
      Object.defineProperty(video, 'error', { value: mediaError })
  })
  const cause = new Error('shared MSE seek failed')
  selectAudio.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(10)
    throw cause
  })

  await core.setAudioStream(3)

  if (outcome === 'buffering' || outcome === 'paused') {
    expect(errors).not.toHaveBeenCalled()
    expect(core.paused.value).toBe(outcome === 'paused')
    expect(play).toHaveBeenCalledTimes(outcome === 'paused' ? 1 : 2)
    expect(core.audioStreamId.value).toBe(1)
    expect(core.audioWarning.value).toMatchObject({ message: '切换音轨失败', cause })
  }
  else {
    expect(errors).toHaveBeenCalledExactlyOnceWith(outcome === 'media-error' ? mediaError : cause)
    expect(core.paused.value).toBe(false)
    expect(core.audioWarning.value).toBeUndefined()
  }
})

it('换源后内核恢复的迟到暂停不会影响新视频', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const started = deferred()
  const obsolete = deferred()
  selectAudio.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(10)
    throw new Error('shared MSE seek failed')
  })
  pause.mockImplementationOnce(async () => {
    started.resolve()
    await obsolete.promise
    handlers.get(playerEvents.PAUSED)?.()
  })
  const selection = core.setAudioStream(3)
  await started.promise
  await core.load('/other.mkv')

  obsolete.resolve()
  await selection

  expect(play).toHaveBeenCalledTimes(2)
  expect(core.paused.value).toBe(false)
  expect(errors).not.toHaveBeenCalled()
  expect(core.audioWarning.value).toBeUndefined()
})

it('恢复音频失败时保留恢复入口，重试成功时清除提示', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  isSuspended.mockReturnValue(true)
  const cause = new Error('audio context unavailable')
  resume.mockRejectedValueOnce(cause)

  await expect(core.resumeSuspended()).resolves.toBeUndefined()

  expect(core.isSuspended.value).toBe(true)
  expect(core.audioWarning.value).toMatchObject({ message: '恢复音频失败', cause })
  expect(errors).not.toHaveBeenCalled()

  isSuspended.mockReturnValue(false)
  await core.resumeSuspended()

  expect(core.isSuspended.value).toBe(false)
  expect(core.audioWarning.value).toBeUndefined()
})

it('恢复音频的迟到失败不会覆盖下一次成功', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const obsolete = deferred()
  resume.mockReturnValueOnce(obsolete.promise)
  const first = core.resumeSuspended()

  await core.resumeSuspended()
  obsolete.reject(new Error('obsolete error'))
  await first

  expect(core.isSuspended.value).toBe(false)
  expect(core.audioWarning.value).toBeUndefined()
  expect(errors).not.toHaveBeenCalled()
})

it('再次静音会取消正在恢复的音频，迟到失败不提示重新恢复', async () => {
  const { core, errors } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const obsolete = deferred()
  resume.mockReturnValueOnce(obsolete.promise)
  const restoring = core.resumeSuspended()
  core.setMute(true)

  obsolete.reject(new Error('obsolete resume error'))
  await restoring

  expect(core.muted.value).toBe(true)
  expect(core.isSuspended.value).toBe(false)
  expect(core.audioWarning.value).toBeUndefined()
  expect(errors).not.toHaveBeenCalled()
})

it('切轨和恢复音频分别保留自己的失败提示', async () => {
  const { core } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  const resumeCause = new Error('audio context failed')
  resume.mockRejectedValueOnce(resumeCause)
  await core.resumeSuspended()

  await core.setAudioStream(2)
  expect(core.audioWarning.value?.cause).toBe(resumeCause)

  const selectionCause = new Error('selected track failed')
  selectAudio.mockRejectedValueOnce(selectionCause)
  await core.setAudioStream(3)
  await core.resumeSuspended()

  expect(core.audioWarning.value?.cause).toBe(selectionCause)
})

it.each([
  [0.3, 0.3],
  [1, 1],
  [3, 3],
  [15, 15],
  [0.1, 0.3],
  [20, 15],
])('倍速 %s 在内核支持范围内生效，状态与实际请求一致：%s', async (requested, expected) => {
  const { core, container } = setup()
  await initCore(core, container)

  core.setPlaybackRate(requested)

  expect(setPlaybackRate).toHaveBeenCalledExactlyOnceWith(expected)
  expect(core.playbackRate.value).toBe(expected)
})

it('从同版发布包的 CDN 加载 RealMedia 和 Windows Media WASM 解码器', async () => {
  const { core, container } = setup()
  await initCore(core, container)

  const groups = [
    { name: 'rv', codecs: [5, 6, 68, 69] },
    { name: 'ra', codecs: [86036, 86057, 86073] },
    { name: 'wmv', codecs: [17, 18, 70, 71] },
    { name: 'wma', codecs: [86023, 86024, 86052, 86053, 86054] },
  ]
  for (const { name, codecs } of groups) {
    for (const codec of codecs)
      expect(playerOptions!.getWasm!('decoder', codec)).toBe(`https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4/wasm/decode/${name}-simd.wasm`)
  }
})

it('从同版发布包加载按需使用的 WASM 资源', async () => {
  const { core, container } = setup()
  await initCore(core, container)

  const base = 'https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4/wasm'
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
  await initCore(core, container)

  expect(core.loadError.value).toBeUndefined()
  expect(core.getRenderElement()).toBe(container.querySelector('canvas'))
  expect(core.getRenderElement()).not.toBeNull()

  handlers.get(playerEvents.PLAYED)?.()
  expect(core.paused.value).toBe(false)
  expect(onPlaying).toHaveBeenCalledOnce()
  handlers.get(playerEvents.PAUSED)?.()
  expect(core.paused.value).toBe(true)

  handlers.get(playerEvents.PLAYED)?.()
  expect(core.paused.value).toBe(false)
  expect(onPlaying).toHaveBeenCalledTimes(2)
  handlers.get(playerEvents.ENDED)?.()
  expect(onEnded).toHaveBeenCalledExactlyOnceWith(undefined)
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
  expect(core.getRenderTime()).toBe(1.25)
  getStats.mockReturnValue({ videoCurrentTime: 1300n })
  expect(core.getRenderTime()).toBe(1.3)

  const error = new Error('视频加载失败')
  handlers.get(playerEvents.ERROR)?.(error)
  expect(core.loadError.value).toBe(error)
  expect(onError).toHaveBeenCalledWith(error)
})

it('模块载入失败后释放执行环境，重试复用已校验的脚本', async () => {
  const { core, container, eventMitt } = setup()
  const onError = vi.fn()
  eventMitt.on('error', onError)
  const error = new Error('invalid AVPlayer module')
  loadModule.mockRejectedValueOnce(error)
  const failure = expect(core.init(container)).rejects.toBe(error)
  await failure

  expect(core.getRenderElement()).toBeNull()
  expect(core.loadError.value).toBe(error)
  expect(onError).toHaveBeenCalledWith(core.loadError.value)
  expect(document.querySelector('iframe')).toBeNull()

  const retry = setup()
  await initCore(retry.core, retry.container)
  expect(retry.core.getRenderElement()).toBe(retry.container.querySelector('canvas'))
  expect(fetchModule).toHaveBeenCalledOnce()
  expect(loadModule).toHaveBeenCalledTimes(2)
})

it('有视频流但没有可用解码器时上报错误，让候选链回退', async () => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([{ mediaType: 'Video', codecparProxy: { codecId: 0 } } as Stream])
  const { core, container, eventMitt } = setup()
  const onError = vi.fn()
  eventMitt.on('error', onError)
  await initCore(core, container)
  playerOptions!.getWasm!('decoder', 0, 0)

  await expect(
    core.load('https://media.example.test/video.avi', undefined, false),
  ).rejects.toThrow('AVPlayer has no supported video decoder')
  expect(play).not.toHaveBeenCalled()
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'AVPlayer has no supported video decoder' }))
})

it('存在可用视频流时不受其他不支持的流影响', async () => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([
    { mediaType: 'Video', codecparProxy: { codecId: 0 } } as Stream,
    { mediaType: 'Video', codecparProxy: { codecId: 12 } } as Stream,
  ])
  const { core, container } = setup()
  await initCore(core, container)
  playerOptions!.getWasm!('decoder', 0, 0)

  await expect(core.load('https://media.example.test/video.avi', undefined, false)).resolves.toBeUndefined()
})

it.each([
  { format: '非方形像素', sampleAspectRatio: { num: 64, den: 45 }, metadata: {}, ratio: 16 / 9 },
  { format: '旋转元数据', sampleAspectRatio: { num: 1, den: 1 }, metadata: { matrix: [0, -1, 0, 1] }, ratio: 4 / 5 },
])('按$format计算显示比例', async ({ sampleAspectRatio, metadata, ratio }) => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([{
    id: 0,
    mediaType: 'Video',
    codecparProxy: { codecId: 27, width: 720, height: 576, sampleAspectRatio },
    metadata,
  } as Stream])
  const { core, container } = setup()
  await initCore(core, container)
  await core.load('/zoom.mp4')
  expect(core.displayAspectRatio.value).toBeCloseTo(ratio)
})

it.each([false, true])('关闭自动播放时静音准备首帧并响应播放，提前点击为 %s', async (playWhilePreparing) => {
  load.mockResolvedValue(undefined)
  getStreams.mockResolvedValue([{ id: 0, mediaType: 'Video', codecparProxy: { codecId: 27, width: 640, height: 360 } } as Stream])
  const { core, container, eventMitt } = setup()
  const playing = vi.fn()
  const timeupdate = vi.fn()
  eventMitt.on('playing', playing)
  eventMitt.on('timeupdate', timeupdate)
  await initCore(core, container)
  play.mockImplementation(async () => {
    getStatus.mockReturnValue(6)
    handlers.get(playerEvents.PLAYED)?.()
    handlers.get(playerEvents.TIME)?.(200)
    handlers.get(playerEvents.FIRST_VIDEO_RENDERED)?.()
  })
  const pausing = deferred()
  const finishPause = deferred()
  pause.mockImplementation(async () => {
    pausing.resolve()
    await finishPause.promise
    getStatus.mockReturnValue(8)
    handlers.get(playerEvents.PAUSED)?.()
  })

  const loading = core.load('/first-frame.mp4', 0, false)
  await pausing.promise
  expect(setVolume).toHaveBeenLastCalledWith(0, true)
  core.setVolume(50)
  expect(setVolume).toHaveBeenLastCalledWith(0, true)
  expect(core.paused.value).toBe(true)
  expect(core.currentTime.value).toBe(0)
  expect(playing).not.toHaveBeenCalled()
  expect(timeupdate).not.toHaveBeenCalled()

  const queuedPlay = playWhilePreparing ? core.togglePlay() : undefined
  finishPause.resolve()
  await loading
  expect(setVolume).toHaveBeenLastCalledWith(1.5)
  expect(core.canplay.value).toBe(true)
  if (!queuedPlay)
    expect(core.paused.value).toBe(true)

  await (queuedPlay ?? core.togglePlay())
  expect(pause).toHaveBeenCalledOnce()
  expect(core.paused.value).toBe(false)
  expect(playing).toHaveBeenCalledOnce()
  expect(timeupdate).toHaveBeenCalledOnce()
})

it('销毁播放器后迟到的外部解码器加载不得重新创建渲染实例', async () => {
  const { core, container } = setup()

  const imported = deferred()
  loadModule.mockImplementationOnce(async <T>() => {
    await imported.promise
    return playerModule as T
  })
  const pending = core.init(container)
  await vi.waitFor(() => expect(loadModule).toHaveBeenCalledOnce())
  await core.destroy()
  const canceled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  imported.resolve()
  await canceled

  expect(core.getRenderElement()).toBeNull()
  expect(container.children).toHaveLength(0)
})

it('销毁取消待完成加载并忽略旧播放器事件', async () => {
  const { core, container, eventMitt } = setup()
  const errors = vi.fn()
  eventMitt.on('error', errors)
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
  getStatus.mockReturnValue(status)
  await expect(core.togglePlay()).resolves.toBeUndefined()
  expect(play).not.toHaveBeenCalled()
  expect(pause).not.toHaveBeenCalled()
})

it('快速暂停后继续播放，等待暂停完成再执行最后一次点击', async () => {
  const { core, container } = setup()
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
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
  await initCore(core, container)
  const error = new Error('decoder unavailable')
  play.mockRejectedValueOnce(error)
  await expect(core.togglePlay()).resolves.toBeUndefined()
  expect(core.loadError.value).toBe(error)
  expect(errors).toHaveBeenCalledOnce()
})

it('切换渲染窗口和 DPR 时立即重新请求 AvPlayer 尺寸，销毁时解绑', async () => {
  const { core, container, eventMitt } = await setupAudioTracks()
  const stage = container.querySelector('[data-avplayer-stage]')!
  const canvas = stage.querySelector('canvas')!
  let width = 300
  Object.defineProperties(stage, {
    offsetWidth: { get: () => width },
    offsetHeight: { value: 150 },
  })
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const originalDpr = window.devicePixelRatio
  Object.defineProperty(pipWindow, 'devicePixelRatio', { configurable: true, value: originalDpr })
  canvas.width = Math.floor(width * originalDpr)
  canvas.height = Math.floor(150 * originalDpr)

  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, window)
  expect(resize).toHaveBeenCalledExactlyOnceWith(300, 150)

  pipWindow.document.body.append(container)
  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
  expect(resize).toHaveBeenCalledTimes(2)
  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
  expect(resize).toHaveBeenCalledTimes(2)

  Object.defineProperty(pipWindow, 'devicePixelRatio', { value: originalDpr * 2 })
  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
  expect(resize).toHaveBeenCalledTimes(3)
  width = 420
  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
  expect(resize).toHaveBeenLastCalledWith(420, 150)

  const replacement = document.createElement('canvas')
  canvas.remove()
  stage.append(replacement)
  await nextTick()
  expect(resize).toHaveBeenLastCalledWith(420, 150)
  expect(resize).toHaveBeenCalledTimes(5)

  document.body.append(container)
  eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, window)
  expect(resize).toHaveBeenCalledTimes(6)
  await core.destroy()
  expect(eventMitt.emitter.all.get(EVENTS.RENDER_HOST_CHANGE)).toEqual([])
})

it('让原生 MSE 视频的外部播放和暂停同步到 AVPlayer', async () => {
  isMSE.mockReturnValue(true)
  const { core, container } = await setupAudioTracks()
  const video = container.querySelector('video')!
  let paused = true
  Object.defineProperty(video, 'paused', { get: () => paused })
  getStatus.mockReturnValue(6)
  pause.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(8)
    handlers.get(playerEvents.PAUSED)?.()
  })
  video.dispatchEvent(new Event('pause'))
  expect(pause).toHaveBeenCalledOnce()
  expect(core.paused.value).toBe(true)

  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(6)
    handlers.get(playerEvents.PLAYED)?.()
  })
  paused = false
  video.dispatchEvent(new Event('play'))
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
  expect(core.paused.value).toBe(false)
  video.dispatchEvent(new Event('pause'))
  expect(pause).toHaveBeenCalledOnce()
  const stop = vi.spyOn(video, 'pause').mockImplementation(() => {})
  await core.destroy()
  expect(stop).toHaveBeenCalledOnce()
  expect(video.muted).toBe(true)
})

it('原生 MSE 自然播完触发 pause 后不覆盖 ENDED，快速反向播放不丢失且直接 pause 不重入', async () => {
  isMSE.mockReturnValue(true)
  const { core, container } = await setupAudioTracks()
  const video = container.querySelector('video')!
  let paused = false
  let ended = false
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
  Object.defineProperty(video, 'ended', { configurable: true, get: () => ended })
  getStatus.mockReturnValue(6)

  paused = true
  ended = true
  video.dispatchEvent(new Event('pause'))
  expect(pause).not.toHaveBeenCalled()

  ended = false
  let finishPause!: () => void
  pause.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishPause = () => {
      getStatus.mockReturnValue(8)
      handlers.get(playerEvents.PAUSED)?.()
      resolve()
    }
  }))
  play.mockImplementationOnce(async () => {
    getStatus.mockReturnValue(6)
    handlers.get(playerEvents.PLAYED)?.()
  })
  video.dispatchEvent(new Event('pause'))
  expect(pause).toHaveBeenCalledOnce()
  paused = false
  video.dispatchEvent(new Event('play'))
  finishPause()
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
  expect(core.paused.value).toBe(false)

  pause.mockImplementationOnce(async () => {
    paused = true
    video.dispatchEvent(new Event('pause'))
    getStatus.mockReturnValue(8)
    handlers.get(playerEvents.PAUSED)?.()
  })
  await core.pause()
  expect(pause).toHaveBeenCalledTimes(2)
  await core.destroy()
})

it('内核仍为 PLAYED 时直接恢复因文档迁移而暂停的 MSE 视频', async () => {
  isMSE.mockReturnValue(true)
  const { core, container } = await setupAudioTracks()
  const video = container.querySelector('video')!
  const playVideo = vi.spyOn(video, 'play').mockResolvedValue(undefined)
  getStatus.mockReturnValue(6)
  expect(video.paused).toBe(true)

  await core.play()

  expect(playVideo).toHaveBeenCalledOnce()
  expect(play).not.toHaveBeenCalled()
})

it('avPlayer 播完事件在派发前将 currentTime 同步到总时长', async () => {
  const { core, eventMitt } = await setupAudioTracks()
  await core.load('/tracks.mkv')
  core.duration.value = 180
  core.currentTime.value = 179.2

  const observed: number[] = []
  eventMitt.on('ended', () => observed.push(core.currentTime.value))

  handlers.get(playerEvents.ENDED)?.()

  expect(observed).toEqual([180])
  expect(core.paused.value).toBe(true)
})

it('隐藏播放信息时停止周期查询，展开后继续刷新', async () => {
  vi.useFakeTimers()
  let visible = false
  load.mockResolvedValue(undefined)
  const { core, container } = setup({ isDiagnosticsVisible: () => visible })
  await initCore(core, container)
  await core.load('/sample.mp4')
  core.isLoading.value = false
  getRuntimeInfo.mockClear()
  getStats.mockClear()
  await vi.advanceTimersByTimeAsync(5000)
  expect(getRuntimeInfo).not.toHaveBeenCalled()
  expect(getStats).not.toHaveBeenCalled()
  visible = true
  await vi.advanceTimersByTimeAsync(1000)
  expect(getRuntimeInfo).toHaveBeenCalledOnce()
  expect(getStats).toHaveBeenCalledOnce()
})

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function createSession(extension: string, enabled = true) {
  const host = document.createElement('div')
  const scope = effectScope()
  scopes.push(scope)
  const fallback = vi.fn(async () => {})
  const episode = ref('first')
  const session = scope.run(() => usePlaybackSession<PlayerCoreAdapter>({
    mediaId: () => episode.value,
    sources: () => [{ type: 'auto', extension, name: '原画', url: episode.value, quality: 100 }],
    sourceError: () => undefined,
    startTime: () => 0,
    preferredCore: () => 'auto',
    playerElement: shallowRef(host),
    preferences: {
      autoSwitchOnBuffering: ref(enabled),
      autoPlay: ref(true),
      muted: ref(false),
      playbackRate: ref(1),
      volume: ref(50),
      quality: ref(),
    },
    support: { supportsHls: () => false, supportsMp4: () => true, supportsNativeHls: () => false },
    createDriver(type, environment) {
      const core = useAvPlayerCore({ ...environment, loadModule })
      if (type === PlayerCoreType.AvPlayer)
        return core
      return { ...core, type, init: async () => {}, load: fallback }
    },
  }))!

  return { host, episode, fallback, session }
}

async function stalledPlayback(extension = 'mp4', slowDestroy = true) {
  vi.useFakeTimers()
  const pendingSeek = deferred()
  const release = deferred()
  load.mockResolvedValueOnce(undefined)
  seek.mockReturnValueOnce(pendingSeek.promise)
  if (slowDestroy)
    destroy.mockReturnValueOnce(release.promise)
  const { host, episode, fallback, session } = createSession(extension)
  await tick(0)
  const core = session.playerCore.value!
  handlers.get(playerEvents.TIME)?.(12000)
  await tick(500)
  await core.pause()
  const job = core.seek(170)
  await core.play()
  await tick(9999)
  expect(seek).toHaveBeenCalledOnce()
  expect(destroy).not.toHaveBeenCalled()
  await tick(1)
  expect(destroy).toHaveBeenCalledOnce()
  return { host, release, pendingSeek, fallback, job, episode, session }
}

it.each(['正常', '挂起', '迟到拒绝'])('当 AVPlayer 跳转挂起且销毁%s时，备用内核从跳转位置继续播放', async (mode) => {
  const { host, release, pendingSeek, fallback, job, session } = await stalledPlayback('mp4', mode !== '正常')
  try {
    await tick(500)
    expect(fallback).toHaveBeenCalledWith('first', 170, true)
    expect(session.playerCore.value?.type).toBe(PlayerCoreType.Mp4)
    expect(host.childElementCount).toBe(0)
    if (mode !== '正常') {
      expect(setVolume).toHaveBeenLastCalledWith(0, true)
      expect(disconnect).toHaveBeenCalledOnce()
    }
    await expect(job).resolves.toBe('cancelled')
    if (mode === '迟到拒绝')
      release.reject(new Error('回收失败'))
    else
      release.resolve()
    pendingSeek.resolve()
    handlers.get(playerEvents.ERROR)?.(new Error('旧事件'))
    await tick(0)
    expect(fallback).toHaveBeenCalledOnce()
    expect(session.fatalError.value).toBeUndefined()
    expect(destroy).toHaveBeenCalledOnce()
  }
  finally {
    release.resolve()
    pendingSeek.resolve()
    await session.dispose()
  }
})

it('回收期间切集只播放新一集，旧实例迟到不会接管', async () => {
  const { session, episode, fallback, release } = await stalledPlayback()
  episode.value = 'next'
  await tick(500)
  expect(fallback).not.toHaveBeenCalled()
  expect(load).toHaveBeenLastCalledWith('next', expect.anything())
  release.resolve()
  await tick(0)
  expect(session.current.value?.url).toBe('next')
  expect(destroy).toHaveBeenCalledOnce()
})

it('回收期间退出不再创建备用内核', async () => {
  const { session, fallback, release } = await stalledPlayback()
  const closing = session.dispose()
  await tick(500)
  await closing
  release.resolve()
  await tick(0)
  expect(fallback).not.toHaveBeenCalled()
  expect(destroy).toHaveBeenCalledOnce()
})

it('只有 AVPlayer 可用时，即使旧实例一直挂起也能从目标重试', async () => {
  const { session, release } = await stalledPlayback('mkv')
  await tick(500)
  expect(session.canRetry.value).toBe(true)
  expect(document.querySelector('iframe')).toBeNull()
  load.mockResolvedValueOnce(undefined)
  await session.retry()
  expect(session.canRetry.value).toBe(false)
  expect(load).toHaveBeenCalledTimes(2)
  await tick(1000)
  expect(seek).toHaveBeenLastCalledWith(170000n)
  release.resolve()
  await session.dispose()
})

it.each(['完成', '拒绝'])('回收超时后允许新 AVPlayer 播放，迟到%s不影响新实例', async (outcome) => {
  vi.useFakeTimers()
  const release = deferred()
  destroy.mockReturnValueOnce(release.promise)
  const { core, container } = setup()
  await core.init(container)
  const stalePlay = handlers.get(playerEvents.PLAYED)!
  const disposed = vi.fn()
  const closing = core.destroy().then(disposed)
  expect(container.childElementCount).toBe(0)
  const next = document.createElement('video')
  container.append(next)
  await vi.advanceTimersByTimeAsync(499)
  expect(disposed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await closing
  await core.destroy()
  expect(destroy).toHaveBeenCalledOnce()
  stalePlay()
  expect(core.paused.value).toBe(true)
  const second = setup()
  await second.core.init(container)
  const current = second.core.getRenderElement()
  expect(current).not.toBeNull()
  if (outcome === '完成')
    release.resolve()
  else
    release.reject(new Error('清理失败'))
  await vi.advanceTimersByTimeAsync(0)
  expect(container.firstElementChild).toBe(next)
  expect(second.core.getRenderElement()).toBe(current)
  expect(document.querySelectorAll('iframe')).toHaveLength(1)
})

it.each([true, false])('自动切换为 %s 时慢销毁不应阻止下一集 MKV 播放', async (enabled) => {
  vi.useFakeTimers()
  load.mockResolvedValue(undefined)
  const release = deferred()
  destroy.mockReturnValueOnce(release.promise)
  const { session, episode } = createSession('mkv', enabled)
  await tick(0)
  episode.value = 'two'
  await tick(1300)
  release.resolve()
  await tick(300)
  expect(load).toHaveBeenLastCalledWith('two', expect.anything())
  expect(session.fatalError.value).toBeUndefined()
  expect(play).toHaveBeenCalledTimes(2)
  await session.dispose()
})

it('内核窗口返回的自动播放限制仍然等待用户手动播放', async () => {
  const { core, container } = setup()
  await core.init(container)
  const child = document.querySelector('iframe')!.contentWindow as Window & typeof globalThis
  play.mockRejectedValueOnce(new child.DOMException('', 'NotAllowedError'))
  load.mockResolvedValueOnce(undefined)
  await core.load('/movie.mkv', 0, true)
  expect(core.manualStart.value).toBe('ready')
  expect(core.loadError.value).toBeUndefined()
})

it('下载期间退出不执行迟到的模块，也不保留内核窗口', async () => {
  const { core, container } = setup()
  const response = deferred()
  fetchModule.mockImplementationOnce(async () => {
    await response.promise
    return new Response('export {}')
  })
  const loading = core.init(container)
  await core.destroy()
  response.resolve()
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  expect(document.querySelector('iframe')).toBeNull()
  expect(loadModule).not.toHaveBeenCalled()
})
