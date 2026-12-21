import type { AvPlayerRuntimeInfo, PlayerCoreMethods } from '@115master/player-session'
import type { Stats } from '@libmedia/avpipeline'
import type AVPlayer from '@libmedia/avplayer'
import type { AVPlayerOptions } from '@libmedia/avplayer'
import type { AVCodecParameters, AVRational } from '@libmedia/avutil'
import type { Data } from '@libmedia/common'
import type { PlayerDriverEnvironment } from './environment.js'
import { EVENTS, PlayerCoreType, usePlayerCoreState } from '@115master/player-session'
import { time as timeUtils } from '@115master/utils'
import { AVPlayerProgress, AVPlayerStatus } from '@libmedia/avplayer'
import { AVCodecID, AVMediaType } from '@libmedia/avutil'
import { useDebounceFn, useIntervalFn, useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { readAvPlayerRuntimeInfo } from './avPlayerRuntimeInfo.js'
import { getAvPlayerWasmBaseUrl, loadAvPlayerModule } from './libmedia.js'
/** 获取 wasm 参数 */
type GetWasmArgs = Parameters<NonNullable<AVPlayerOptions['getWasm']>>

/** 流 */
export interface Stream {
  /** 媒体类型 */
  mediaType: string
  /** 编码器参数 */
  codecparProxy: AVCodecParameters
  /** 索引 */
  index: number
  /** 流 id */
  id: number
  /** 编码器参数 */
  codecpar: pointer<AVCodecParameters>
  /** 帧数 */
  nbFrames: int64
  /** 元数据 */
  metadata: Data
  /** 时长 */
  duration: int64
  /** 开始时间 */
  startTime: int64
  /** 显示方式 */
  disposition: int32
  /** 时间基 */
  timeBase: AVRational
}

function getVideoRotation(stream: Stream) {
  const matrix: unknown = stream.metadata?.matrix
  return Array.isArray(matrix) && typeof matrix[0] === 'number' && typeof matrix[3] === 'number'
    ? -Math.atan2(matrix[3], matrix[0]) * (180 / Math.PI)
    : 0
}

function getDisplayRatio(stream: Stream) {
  const { width, height, sampleAspectRatio } = stream.codecparProxy
  const sar = sampleAspectRatio && sampleAspectRatio.num > 0 && sampleAspectRatio.den > 0
    ? sampleAspectRatio.num / sampleAspectRatio.den
    : 1
  const displayWidth = Math.floor(width * sar)
  if (displayWidth <= 0 || height <= 0)
    return undefined

  return Math.abs(getVideoRotation(stream)) === 90 ? height / displayWidth : displayWidth / height
}

const FIRST_FRAME_TIMEOUT_MS = 1500

/** 默认配置 */
export const DEFAULT_OPTIONS: Partial<AVPlayerOptions> = {
  /** 是否为直播 */
  isLive: false,
  /** 是否启用硬件加速 */
  enableHardware: true,
  /** 是否启用 WebCodecs */
  enableWebCodecs: true,
  /** 是否启用 WebGPU */
  enableWebGPU: true,
  /** 是否启用 worker */
  enableWorker: true,
  /** 缓冲时间 */
  preLoadTime: 60,
}

/** 收集播放统计数据 */
export const PICK_STATS_KEYS = [
  /** 音频编码器 */
  'audiocodec',
  /** 视频编码器 */
  'videocodec',
  /** 音频当前时间 */
  'audioCurrentTime',
  /** 视频当前时间 */
  'videoCurrentTime',
  /** 宽度 */
  'width',
  /** 高度 */
  'height',
  /** 通道 */
  'channels',
  /** 采样率 */
  'sampleRate',
  /** 带宽 */
  'bandwidth',
  /** 音频比特率 */
  'audioBitrate',
  /** 视频比特率 */
  'videoBitrate',
  /** 音频包队列长度 */
  'audioPacketQueueLength',
  /** 视频包队列长度 */
  'videoPacketQueueLength',
  /** 视频编码帧率 */
  'videoEncodeFramerate',
  /** 视频解码帧率 */
  'videoDecodeFramerate',
  /** 视频渲染帧率 */
  'videoRenderFramerate',
  /** 关键帧间隔 */
  'keyFrameInterval',
  /** 音频编码帧率 */
  'audioEncodeFramerate',
  /** 音频解码帧率 */
  'audioDecodeFramerate',
  /** 音频渲染帧率 */
  'audioRenderFramerate',
  /** 音频帧解码间隔最大值 */
  'audioFrameDecodeIntervalMax',
  /** 音频帧渲染间隔最大值 */
  'audioFrameRenderIntervalMax',
  /** 视频帧解码间隔最大值 */
  'videoFrameDecodeIntervalMax',
  /** 视频帧渲染间隔最大值 */
  'videoFrameRenderIntervalMax',
  /** 抖动 */
  'jitter',
  /** 音频卡顿次数 */
  'audioStutter',
  /** 视频卡顿次数 */
  'videoStutter',
] as const satisfies readonly (keyof Stats)[]

interface SeekRequest {
  timestamp: bigint
  resolve: () => void
  reject: (error: unknown) => void
}

interface SeekBatch {
  paused: boolean
  playRequested: boolean
  active?: SeekRequest
  pending?: SeekRequest
}

interface ToggleBatch {
  paused: boolean
  pending?: Promise<void>
}

/** 获取 wasm 地址 */
function getWasmUrl(wasmBaseUrl: string, ...args: GetWasmArgs) {
  const [type, codecId, mediaType] = args
  const DECODE_BASE_URL = `${wasmBaseUrl}/decode`
  const RESAMPLE_BASE_URL = `${wasmBaseUrl}/resample`
  const STRETCHPITCH_BASE_URL = `${wasmBaseUrl}/stretchpitch`

  switch (type) {
    case 'decoder':
      // PCM
      if (codecId && codecId >= 65536 && codecId <= 65572) {
        return `${DECODE_BASE_URL}/pcm-simd.wasm`
      }
      switch (codecId) {
        // -- 视频解码器 --
        // RealVideo
        case AVCodecID.AV_CODEC_ID_RV10:
        case AVCodecID.AV_CODEC_ID_RV20:
        case AVCodecID.AV_CODEC_ID_RV30:
        case AVCodecID.AV_CODEC_ID_RV40:
          return `${DECODE_BASE_URL}/rv-simd.wasm`
        // Windows Media Video / VC-1
        case AVCodecID.AV_CODEC_ID_WMV1:
        case AVCodecID.AV_CODEC_ID_WMV2:
        case AVCodecID.AV_CODEC_ID_WMV3:
        case AVCodecID.AV_CODEC_ID_VC1:
          return `${DECODE_BASE_URL}/wmv-simd.wasm`
        // H264
        case AVCodecID.AV_CODEC_ID_H264:
          return `${DECODE_BASE_URL}/h264-simd.wasm`
          // HEVC
        case AVCodecID.AV_CODEC_ID_HEVC:
          return `${DECODE_BASE_URL}/hevc-simd.wasm`
          // MPEG4
        case AVCodecID.AV_CODEC_ID_MPEG4:
          return `${DECODE_BASE_URL}/mpeg4-simd.wasm`
          // VVC
        case AVCodecID.AV_CODEC_ID_VVC:
          return `${DECODE_BASE_URL}/vvc-simd.wasm`
          // AV1
        case AVCodecID.AV_CODEC_ID_AV1:
          return `${DECODE_BASE_URL}/av1-simd.wasm`
          // VP8
        case AVCodecID.AV_CODEC_ID_VP8:
          return `${DECODE_BASE_URL}/vp8-simd.wasm`
          // VP9
        case AVCodecID.AV_CODEC_ID_VP9:
          return `${DECODE_BASE_URL}/vp9-simd.wasm`
          // THEORA
        case AVCodecID.AV_CODEC_ID_THEORA:
          return `${DECODE_BASE_URL}/theora-simd.wasm`
          // MPEG1/2
        case AVCodecID.AV_CODEC_ID_MPEG2VIDEO:
          return `${DECODE_BASE_URL}/mpeg2video-simd.wasm`

          // -- 音频解码器 --
          // RealAudio
        case AVCodecID.AV_CODEC_ID_COOK:
        case AVCodecID.AV_CODEC_ID_SIPR:
        case AVCodecID.AV_CODEC_ID_RALF:
          return `${DECODE_BASE_URL}/ra-simd.wasm`
          // Windows Media Audio
        case AVCodecID.AV_CODEC_ID_WMAV1:
        case AVCodecID.AV_CODEC_ID_WMAV2:
        case AVCodecID.AV_CODEC_ID_WMAVOICE:
        case AVCodecID.AV_CODEC_ID_WMAPRO:
        case AVCodecID.AV_CODEC_ID_WMALOSSLESS:
          return `${DECODE_BASE_URL}/wma-simd.wasm`
          // AAC
        case AVCodecID.AV_CODEC_ID_AAC:
          return `${DECODE_BASE_URL}/aac-simd.wasm`
          // MP3
        case AVCodecID.AV_CODEC_ID_MP3:
          return `${DECODE_BASE_URL}/mp3-simd.wasm`
          // OPUS
        case AVCodecID.AV_CODEC_ID_OPUS:
          return `${DECODE_BASE_URL}/opus-simd.wasm`
          // FLAC
        case AVCodecID.AV_CODEC_ID_FLAC:
          return `${DECODE_BASE_URL}/flac-simd.wasm`
          // SPEEX
        case AVCodecID.AV_CODEC_ID_SPEEX:
          return `${DECODE_BASE_URL}/speex-simd.wasm`
          // VORBIS
        case AVCodecID.AV_CODEC_ID_VORBIS:
          return `${DECODE_BASE_URL}/vorbis-simd.wasm`
          // AC3
        case AVCodecID.AV_CODEC_ID_AC3:
          return `${DECODE_BASE_URL}/ac3-simd.wasm`
          // EAC3
        case AVCodecID.AV_CODEC_ID_EAC3:
          return `${DECODE_BASE_URL}/eac3-simd.wasm`
          // DTS (很多会出现部分声音缺失)
        case AVCodecID.AV_CODEC_ID_DTS:
          return `${DECODE_BASE_URL}/dca-simd.wasm`
        default:
          return new Error(
            `Unsupported decoder: ${type} ${codecId} ${mediaType}`,
          )
      }
    case 'resampler':
      return `${RESAMPLE_BASE_URL}/resample-simd.wasm`
    case 'stretchpitcher':
      return `${STRETCHPITCH_BASE_URL}/stretchpitch-simd.wasm`
    default:
      return new Error(`Unsupported wasm: ${type} ${codecId} ${mediaType}`)
  }
}

/** 收集不支持的 wasm */
function collectUnsupportWasm(collect: Array<GetWasmArgs>, getWasmFn: (...args: GetWasmArgs) => string | Error) {
  return (...args: GetWasmArgs) => {
    const result = getWasmFn(...args)
    if (result instanceof Error) {
      collect.push(args)
      return ''
    }
    return result
  }
}

function isPlaybackException(error: unknown): error is DOMException {
  return Object.prototype.toString.call(error) === '[object DOMException]'
}

const DESTROY_TIMEOUT_MS = 500

async function releasePlayer(player: AVPlayer, logger: PlayerDriverEnvironment['logger']) {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      player.destroy().catch(error => logger.warn('释放 AVPlayer 失败', error)),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, DESTROY_TIMEOUT_MS)
      }),
    ])
  }
  finally {
    clearTimeout(timeout)
  }
}

/**
 * 使用 AvPlayerCore
 */
export function useAvPlayerCore(environment: PlayerDriverEnvironment) {
  /** 日志 */
  const logger = environment.logger.sub('useAvPlayerCore')
  let seekBatch: SeekBatch | undefined
  let playPending: Promise<void> | undefined
  let pausePending: Promise<void> | undefined
  let playbackCommand: 'play' | 'pause' | undefined
  let toggleBatch: ToggleBatch | undefined
  let preparation: { player: AVPlayer, frameReady: () => void, dispose: () => void } | undefined
  let awaitingFirstPlay = false
  let resumeSeekTimer: ReturnType<typeof setTimeout> | undefined
  let revision = 0
  let runtime: HTMLIFrameElement | undefined
  let cancelLoad: ((error?: unknown) => void) | undefined
  const abortError = () => new DOMException('Loading canceled', 'AbortError')
  /** 播放器引用 */
  const playerRef = shallowRef<AVPlayer | null>(null)
  /** 容器引用 */
  const containerRef = shallowRef<HTMLDivElement | null>(null)
  let stopStageListeners: (() => void) | undefined
  let lastStageSize: {
    canvas: HTMLCanvasElement
    hostWindow: Window
    width: number
    height: number
    dpr: number
  } | undefined

  /** 状态 */
  const state = usePlayerCoreState()
  const canvasSelector = 'canvas:not([data-avplayer-handoff-frame])'
  let releaseResizeFrame: (() => void) | undefined
  let transferredCanvas: { hostWindow: Window, waitForPlay: boolean } | undefined

  function keepFrameDuringResize({ stage, canvas, player, width, height, hostWindow }: {
    stage: HTMLDivElement
    canvas: HTMLCanvasElement
    player: AVPlayer
    width: number
    height: number
    hostWindow: Window
  }) {
    releaseResizeFrame?.()
    const snapshot = stage.ownerDocument.createElement('canvas')
    snapshot.width = canvas.width
    snapshot.height = canvas.height
    if (!snapshot.width || !snapshot.height)
      return

    try {
      const context = snapshot.getContext('2d')
      if (!context)
        return
      context.drawImage(canvas, 0, 0)
    }
    catch {
      return
    }
    snapshot.dataset.avplayerHandoffFrame = ''
    snapshot.setAttribute('aria-hidden', 'true')
    snapshot.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none'
    stage.append(snapshot)

    let frame: number
    let resizeFrames: Stats['videoFrameRenderCount'] | undefined
    const deadline = hostWindow.performance.now() + FIRST_FRAME_TIMEOUT_MS
    function release() {
      hostWindow.cancelAnimationFrame(frame)
      snapshot.remove()
      releaseResizeFrame = undefined
    }
    function waitForFrame(now: number) {
      const frames = player.getStats()?.videoFrameRenderCount
      if (now >= deadline || (resizeFrames !== undefined && frames !== resizeFrames)) {
        release()
        return
      }
      if (canvas.width === width && canvas.height === height)
        resizeFrames = frames
      frame = hostWindow.requestAnimationFrame(waitForFrame)
    }
    releaseResizeFrame = release
    frame = hostWindow.requestAnimationFrame(waitForFrame)
  }

  function syncStageSize(forceInitialResize = false) {
    const player = playerRef.value
    const stage = containerRef.value
    const canvas = stage?.querySelector<HTMLCanvasElement>(canvasSelector)
    if (!player || !stage || !canvas)
      return

    const { offsetWidth: width, offsetHeight: height } = stage
    if (width <= 0 || height <= 0)
      return

    const hostWindow = stage.ownerDocument.defaultView ?? window
    const transfer = transferredCanvas?.hostWindow === hostWindow ? transferredCanvas : undefined
    if (transfer?.waitForPlay)
      return
    transferredCanvas = undefined
    const dpr = hostWindow.devicePixelRatio
    const previous = lastStageSize
    if (previous?.canvas === canvas && previous.hostWindow === hostWindow
      && previous.width === width && previous.height === height && previous.dpr === dpr) {
      return
    }

    const canvasWidth = Math.floor(width * dpr)
    const canvasHeight = Math.floor(height * dpr)
    if (forceInitialResize || previous || canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
      if (transfer)
        keepFrameDuringResize({ stage, canvas, player, width: canvasWidth, height: canvasHeight, hostWindow })
      player.resize(width, height)
    }
    lastStageSize = { canvas, hostWindow, width, height, dpr }
  }

  const resizeStage = useDebounceFn(() => syncStageSize(), 30)
  const syncRenderHostSize = () => syncStageSize(true)
  useResizeObserver(containerRef, resizeStage)
  watch(state.paused, (paused) => {
    if (!paused && transferredCanvas?.waitForPlay) {
      transferredCanvas.waitForPlay = false
      syncStageSize()
    }
  })
  /** 播放统计数据 */
  const stats = shallowRef<Partial<Pick<Stats, (typeof PICK_STATS_KEYS)[number]>>>()
  /** 内核运行信息，启动阶段也查询，由正式接口判断哪些字段已就绪。 */
  const runtimeInfo = shallowRef<AvPlayerRuntimeInfo>()
  let legacyRuntimeInfoReady = false
  let runtimeInfoRequest: object | undefined

  async function collectRuntimeInfo() {
    const player = playerRef.value
    if (!player || runtimeInfoRequest)
      return
    const request = {}
    const currentRevision = revision
    runtimeInfoRequest = request
    try {
      const info = await readAvPlayerRuntimeInfo(player, legacyRuntimeInfoReady)
      if (player === playerRef.value && currentRevision === revision)
        runtimeInfo.value = info
    }
    catch {
      // 查询失败保留未知状态，下一轮重试；不隐藏整个诊断区。
      if (player === playerRef.value && currentRevision === revision)
        runtimeInfo.value = { mode: 'unknown' }
    }
    finally {
      if (runtimeInfoRequest === request)
        runtimeInfoRequest = undefined
    }
  }

  function resetRuntimeInfo() {
    legacyRuntimeInfoReady = false
    runtimeInfoRequest = undefined
    runtimeInfo.value = undefined
  }
  /** 不支持的 wasm */
  const unsupportWasm = shallowRef<GetWasmArgs[]>([])
  /** 流 */
  const streams = ref<Stream[]>([])
  /** 音频流 id */
  const audioStreamId = ref<number | null>(null)
  const audioSelectionWarning = shallowRef<{ message: string, cause: unknown }>()
  const audioResumeWarning = shallowRef<typeof audioSelectionWarning.value>()
  const audioWarning = computed(() => audioResumeWarning.value ?? audioSelectionWarning.value)
  let audioSelection: { id: number } | undefined
  let audioSelectionPending: Promise<void> | undefined
  let audioSelectionReady = false
  let audioResumeRequest: object | undefined
  const audioRecoveryPauses = new WeakMap<AVPlayer, number>()
  /** 视频流 id */
  const videoStreamId = ref<number | null>(null)
  /** 字幕流 id */
  const subtitleStreamId = ref<number | null>(null)
  /** 音频流 */
  const audioStreams = computed(() => {
    return streams.value.filter(stream => stream.mediaType === 'Audio')
  })
  /** 视频流 */
  const videoStreams = computed(() => {
    return streams.value.filter(stream => stream.mediaType === 'Video')
  })
  /** 当前视频流 */
  const currentVideoStream = computed(() => {
    return videoStreams.value.find(
      stream => stream.id === videoStreamId.value,
    )
  })
  const displayAspectRatio = computed(() => {
    const stream = currentVideoStream.value
    return stream ? getDisplayRatio(stream) : undefined
  })
  /** 是否第一次播放 */
  const isFirstPlay = ref(true)
  /** 上次播放时间 */
  const lastTime = ref<number | null>(null)
  /** 检查 player */
  const checkPlayer = () => {
    if (!playerRef.value) {
      throw new Error('playerRef is not found')
    }
    return playerRef.value
  }
  // 监听当前视频流
  watch(currentVideoStream, (stream) => {
    if (stream) {
      state.videoWidth.value = stream.codecparProxy.width
      state.videoHeight.value = stream.codecparProxy.height
    }
    const stage = containerRef.value
    if (stage) {
      const ratio = playerRef.value?.isMSE() ? undefined : displayAspectRatio.value
      stage.style.width = ratio === undefined ? '' : `min(100cqw, calc(100cqh * ${ratio}))`
      stage.style.height = ratio === undefined ? '' : `min(100cqh, calc(100cqw / ${ratio}))`
    }
  }, { flush: 'sync' })

  /** 收集播放统计数据 */
  const { pause: pauseCollectStats, resume: resumeCollectStats }
    = useIntervalFn(
      () => {
        if (environment.isDiagnosticsVisible?.() === false) {
          // 缓冲提示也使用带宽，面板隐藏时无需收集其他诊断字段。
          if (state.isLoading.value && state.manualStart.value !== 'ready')
            stats.value = { bandwidth: playerRef.value?.getStats()?.bandwidth }
          return
        }
        void collectRuntimeInfo()
        const current = playerRef.value?.getStats()
        if (current)
          stats.value = Object.fromEntries(PICK_STATS_KEYS.map(key => [key, current[key]]))
      },
      1000,
      {
        immediate: false,
      },
    )

  /** 检查流是否支持 */
  const isSupportStream = (stream: Stream) => {
    return !unsupportWasm.value.find(
      ([type, codecId]) =>
        type === 'decoder' && codecId === stream.codecparProxy.codecId,
    )
  }

  /** 销毁事件监听 */
  const offEvents = () => {
    for (const [key, events] of Object.entries(
      playerRef.value?.listeners ?? {},
    )) {
      for (const event of events) {
        playerRef.value?.off(key, event.fn)
      }
    }
  }

  function resetAudioSelection() {
    streams.value = []
    audioStreamId.value = null
    audioSelectionWarning.value = undefined
    audioResumeWarning.value = undefined
    audioSelection = undefined
    audioSelectionPending = undefined
    audioSelectionReady = false
    audioResumeRequest = undefined
  }

  function reportPlaybackError(cause: unknown) {
    if (state.loadError.value != null)
      return
    audioSelectionWarning.value = undefined
    audioResumeWarning.value = undefined
    cancelLoad?.(cause)
    state.loadError.value = cause
    environment.events.emit(EVENTS.ERROR, cause)
  }

  async function repairAudioSelection(player: AVPlayer, request: number) {
    // 切轨拒绝后 libmedia 可能卡在 CHANGING。内部暂停用于恢复内核状态。
    audioRecoveryPauses.set(player, request)
    try {
      await player.pause()
    }
    finally {
      if (audioRecoveryPauses.get(player) === request)
        audioRecoveryPauses.delete(player)
    }
  }

  function applyAudioSelection(player: AVPlayer) {
    const selection = audioSelection
    if (!selection)
      return

    const request = revision
    const isCurrentSource = () => request === revision && player === playerRef.value && state.loadError.value == null
    /** AVPlayer 忽略切换中的切轨调用。上次调用结束后再提交最新请求。 */
    const pending = Promise.resolve(audioSelectionPending).then(async () => {
      if (!isCurrentSource() || audioSelection !== selection)
        return

      const current = player.getSelectedAudioStreamId()
      let failure: { cause: unknown } | undefined
      try {
        if (current !== selection.id)
          await player.selectAudio(selection.id)
      }
      catch (cause) {
        if (!isCurrentSource())
          return
        const video = containerRef.value?.querySelector('video')
        if (video?.error) {
          reportPlaybackError(video.error)
          return
        }
        try {
          if (player.getStatus() === AVPlayerStatus.CHANGING) {
            await repairAudioSelection(player, request)
            if (!isCurrentSource())
              return
            if (player.getStatus() === AVPlayerStatus.CHANGING)
              throw cause
            if (!state.paused.value)
              await playPlayer(player)
          }
        }
        catch (recoveryError) {
          if (isCurrentSource())
            reportPlaybackError(video?.error ?? recoveryError)
          return
        }
        if (!isCurrentSource())
          return
        if (video?.error) {
          reportPlaybackError(video.error)
          return
        }
        failure = { cause }
      }

      if (!isCurrentSource() || audioSelection !== selection)
        return
      const actual = player.getSelectedAudioStreamId()
      audioStreamId.value = actual < 0 ? null : actual
      if (failure || actual !== selection.id) {
        audioSelectionWarning.value = {
          message: '切换音轨失败',
          cause: failure ? failure.cause : new Error(`AVPlayer did not select audio stream ${selection.id}`),
        }
      }
    })
    audioSelectionPending = pending
    return pending
  }

  async function setAudioStream(id: number) {
    const player = playerRef.value
    const stream = audioStreams.value.find(stream => stream.id === id)
    if (!player || !stream || !isSupportStream(stream))
      return
    audioSelectionWarning.value = undefined
    audioSelection = { id }
    if (audioSelectionReady)
      await applyAudioSelection(player)
  }

  function initializeAudioSelection(player: AVPlayer) {
    if (audioSelectionReady || !audioStreams.value.length || state.loadError.value != null)
      return
    audioSelectionReady = true
    const actual = player.getSelectedAudioStreamId()
    if (actual < 0) {
      if (videoStreamId.value !== null && videoStreamId.value >= 0) {
        audioSelectionWarning.value = {
          message: '音轨无法播放',
          cause: new Error('AVPlayer started video without selecting any available audio stream'),
        }
      }
      return
    }
    audioStreamId.value = actual
    void applyAudioSelection(player)
  }

  /** 方法 */
  const methods: PlayerCoreMethods = {
    init: async (container) => {
      const request = ++revision
      cancelSeeks()
      /** 让每个播放器独占 libmedia 管线和实例表，渲染宿主仍可在主窗口与 PiP 间移动。 */
      const frame = document.createElement('iframe')
      frame.hidden = true
      frame.name = crypto.randomUUID()
      runtime = frame
      document.body.append(frame)
      try {
        const { default: AVPlayer, Events: AVPlayerEvents } = await loadAvPlayerModule(environment, frame)
        if (request !== revision)
          throw abortError()
        const stage = container.ownerDocument.createElement('div')
        stage.dataset.avplayerStage = ''
        stage.style.position = 'relative'
        const wasmBaseUrl = getAvPlayerWasmBaseUrl(environment)
        const player = new AVPlayer({
          ...DEFAULT_OPTIONS,
          ...environment.avPlayerConfig,
          container: stage,
          getWasm: collectUnsupportWasm(unsupportWasm.value, (...args) => getWasmUrl(wasmBaseUrl, ...args)),
        })

        cancelSeeks()
        container.append(stage)
        containerRef.value = stage
        playerRef.value = player

        function handleExternalPlayback(event: Event) {
          if (player !== playerRef.value || !player.isMSE() || preparation?.player === player
            || seekBatch || audioRecoveryPauses.has(player)) {
            return
          }
          const video = stage.querySelector('video')
          if (!video || event.target !== video)
            return

          const status = player.getStatus()
          if (event.type === 'pause') {
            if (!video.paused || video.ended)
              return
            if (toggleBatch ? toggleBatch.paused : playbackCommand === 'pause')
              return
            if (!toggleBatch && playbackCommand !== 'play' && status !== AVPlayerStatus.PLAYED)
              return
            void requestToggle(player, true)
          }
          else if (event.type === 'play') {
            if (video.paused)
              return
            if (toggleBatch ? !toggleBatch.paused : playbackCommand === 'play')
              return
            if (!toggleBatch && playbackCommand !== 'pause' && status !== AVPlayerStatus.PAUSED && status !== AVPlayerStatus.ENDED)
              return
            void requestToggle(player, false)
          }
        }

        stopStageListeners?.()
        stage.addEventListener('play', handleExternalPlayback, true)
        stage.addEventListener('pause', handleExternalPlayback, true)
        environment.events.on(EVENTS.RENDER_HOST_CHANGE, syncRenderHostSize)
        const stageObserver = new MutationObserver(() => {
          const canvas = stage.querySelector<HTMLCanvasElement>(canvasSelector)
          if (canvas && lastStageSize && lastStageSize.canvas !== canvas)
            syncStageSize(true)
        })
        stageObserver.observe(stage, { childList: true })
        stopStageListeners = () => {
          stageObserver.disconnect()
          stage.removeEventListener('play', handleExternalPlayback, true)
          stage.removeEventListener('pause', handleExternalPlayback, true)
          environment.events.off(EVENTS.RENDER_HOST_CHANGE, syncRenderHostSize)
        }

        player.on(AVPlayerEvents.PROGRESS, (progress, data: unknown) => {
          if (player === playerRef.value && progress === AVPlayerProgress.LOAD_VIDEO_DECODER
            && data && typeof data === 'object' && 'id' in data && typeof data.id === 'number') {
            videoStreamId.value = data.id
          }
        })
        player.on(AVPlayerEvents.CHANGED, (type, id) => {
          if (player === playerRef.value && type === AVMediaType.AVMEDIA_TYPE_VIDEO)
            videoStreamId.value = id
        })
        player.on(AVPlayerEvents.FIRST_VIDEO_RENDERED, () => {
          const stream = currentVideoStream.value
          // Libmedia exchanges the viewport axes for 90° and 270° only.
          if (player === playerRef.value && !player.isMSE() && stream && getVideoRotation(stream) === -90)
            player.setRotate(270)
          if (preparation?.player === player)
            preparation.frameReady()
        })

        player.on(AVPlayerEvents.PLAYED, () => {
          if (player !== playerRef.value || preparation?.player === player)
            return
          state.manualStart.value = 'none'
          state.paused.value = false
          environment.events.emit(EVENTS.PLAYING, undefined)
        })
        player.on(AVPlayerEvents.PAUSED, () => {
          if (player !== playerRef.value || audioRecoveryPauses.has(player) || preparation?.player === player)
            return
          state.paused.value = true
          environment.events.emit(EVENTS.PAUSED, undefined)
        })
        player.on(AVPlayerEvents.ENDED, () => {
          if (player !== playerRef.value)
            return
          if (preparation?.player === player) {
            preparation.frameReady()
            return
          }
          state.paused.value = true
          if (Number.isFinite(state.duration.value) && state.duration.value > 0)
            state.currentTime.value = state.duration.value
          environment.events.emit(EVENTS.ENDED, undefined)
        })
        player.on(AVPlayerEvents.LOADED, () => {
          if (player !== playerRef.value)
            return
          environment.events.emit(EVENTS.LOADED, undefined)
          state.isLoading.value = false
          state.loaded.value = true
        })
        player.on(AVPlayerEvents.SEEKING, () => {
          if (player !== playerRef.value || preparation?.player === player)
            return
          environment.events.emit(EVENTS.SEEKING, undefined)
          state.isLoading.value = true
        })
        player.on(AVPlayerEvents.SEEKED, () => {
          if (player !== playerRef.value || preparation?.player === player)
            return
          environment.events.emit(EVENTS.SEEKED, undefined)
          state.isLoading.value = false
        })
        player.on(AVPlayerEvents.TIMEOUT, () => {
          if (player !== playerRef.value)
            return
          environment.events.emit(EVENTS.TIMEOUT, undefined)
          logger.warn('avplayer timeout')
        })
        player.on(AVPlayerEvents.TIME, (pts) => {
          if (player !== playerRef.value)
            return
          if (seekBatch || preparation?.player === player)
            return
          state.currentTime.value = timeUtils.millisecondsToSeconds(Number(pts))
          environment.events.emit(EVENTS.TIMEUPDATE, undefined)
        })
        player.on(AVPlayerEvents.ERROR, (error) => {
          if (player !== playerRef.value)
            return
          reportPlaybackError(error)
        })
      }
      catch (error) {
        if (request !== revision)
          throw abortError()
        if (!playerRef.value) {
          frame.remove()
          runtime = undefined
        }
        logger.error('初始化 AVPlayer 失败')
        state.loadError.value = error as Error
        environment.events.emit(EVENTS.ERROR, error)
        throw error
      }
    },
    load: async (url, _lastTime, autoPlay = state.autoPlay.value) => {
      cancelSeeks()
      cancelLoad?.()
      const request = ++revision
      resetAudioSelection()
      videoStreamId.value = null
      state.loadError.value = undefined
      resetRuntimeInfo()
      stats.value = undefined
      pauseCollectStats()
      const canceled = new Promise<never>((_resolve, reject) => {
        cancelLoad = (error = abortError()) => reject(error)
      })
      const assertCurrent = () => {
        if (request !== revision)
          throw abortError()
      }
      lastTime.value = _lastTime ?? null
      if (_lastTime !== undefined)
        state.currentTime.value = _lastTime
      const player = checkPlayer()
      await Promise.race([player
        .load(url, {
          ioLoaderOptions: environment.avPlayerIoLoaderOptions,
          http: {
            credentials: environment.requestCredentials ?? 'same-origin',
          },
        })
        .then(async () => {
          assertCurrent()
          const loadedStreams = await player.getStreams()
          assertCurrent()
          streams.value = loadedStreams

          // AVPlayer 会静默忽略无法解码的视频流，并继续播放音频，表现为进度正常但画面黑屏。
          // 没有任何可用视频解码器时主动报错，让 sources 候选链回退到转码流。
          if (videoStreams.value.length && !videoStreams.value.some(isSupportStream))
            throw new Error('AVPlayer has no supported video decoder')

          // 恢复收集播放统计数据
          resumeCollectStats()
          void collectRuntimeInfo()

          const prepare = !autoPlay && videoStreams.value.length > 0 && !player.isLive()
          if (!prepare) {
            methods.setVolume(state.volume.value)
            methods.setMute(state.muted.value)
          }

          // 设置播放速率
          methods.setPlaybackRate(state.playbackRate.value)

          // 自动播放
          if (autoPlay) {
            await methods
              .play()
              .then(async () => {
                assertCurrent()
                state.canplay.value = true
                environment.events.emit(EVENTS.CANPLAY, undefined)

                state.isSuspended.value
                  = !state.muted.value && player.isSuspended()
              })
              .catch((error) => {
                assertCurrent()
                if (isPlaybackException(error) && error.name === 'NotAllowedError')
                  state.manualStart.value = 'ready'
                if (isPlaybackException(error) && ['AbortError', 'NotAllowedError'].includes(error.name))
                  return
                logger.error('播放失败')
                state.loadError.value = error
                environment.events.emit(EVENTS.ERROR, error)
              })
          }
          else {
            if (prepare) {
              await prepareFirstFrame(player, request)
              assertCurrent()
            }
            state.canplay.value = true
            environment.events.emit(EVENTS.CANPLAY, undefined)
          }
        })
        .catch((error) => {
          assertCurrent()
          if (state.loadError.value == null) {
            state.loadError.value = error
            environment.events.emit(EVENTS.ERROR, error)
          }
          pauseCollectStats()
          throw error
        }), canceled])
      assertCurrent()
      cancelLoad = undefined
      // 获取视频时长
      state.duration.value = timeUtils.millisecondsToSeconds(Number(player.getDuration()))
    },
    promotePlayback: (autoPlay) => {
      const stage = containerRef.value
      if (stage?.querySelector(canvasSelector)) {
        transferredCanvas = {
          hostWindow: stage.ownerDocument.defaultView ?? window,
          waitForPlay: !autoPlay,
        }
      }
    },
    getRenderElement: () => {
      return (
        containerRef.value?.querySelector<HTMLCanvasElement>(canvasSelector)
        ?? containerRef.value?.querySelector('video')
        ?? null
      )
    },
    play: async () => {
      const player = checkPlayer()
      if (seekBatch) {
        seekBatch.paused = false
        seekBatch.playRequested = true
        state.paused.value = false
        return
      }
      if (preparation?.player === player) {
        await requestToggle(player, false)
        return
      }
      /** Libmedia ignores play() in PLAYED even if adopting the video paused the element. */
      const video = containerRef.value?.querySelector('video')
      if (video?.paused && player.getStatus() === AVPlayerStatus.PLAYED && player.isMSE()) {
        await video.play()
        return
      }
      await playPlayer(player)
    },
    pause: async () => {
      const player = checkPlayer()
      if (seekBatch) {
        seekBatch.paused = true
        state.paused.value = true
        return
      }
      if (preparation?.player === player) {
        if (toggleBatch)
          toggleBatch.paused = true
        await playPending
        return
      }
      await pausePlayer(player)
    },
    togglePlay: async () => {
      const player = playerRef.value
      if (!player)
        return
      if (toggleBatch) {
        toggleBatch.paused = !toggleBatch.paused
        return toggleBatch.pending
      }
      if (seekBatch)
        return seekBatch.paused ? methods.play() : methods.pause()

      const status = player.getStatus()
      if (preparation?.player === player)
        return requestToggle(player, false)
      if (!canToggle(status) && !(status === AVPlayerStatus.PLAYING && playPending))
        return
      return requestToggle(player, status === AVPlayerStatus.PLAYED || status === AVPlayerStatus.PLAYING)
    },
    setPlaybackRate: (rate) => {
      const player = checkPlayer()
      const playbackRate = Math.min(Math.max(rate, 0.3), 15)
      state.playbackRate.value = playbackRate
      player.setPlaybackRate(playbackRate)
    },
    setVolume: (volume) => {
      const player = checkPlayer()
      state.volume.value = volume
      if (preparation?.player !== player)
        applyVolume(player)
    },
    setMute: (muted) => {
      const player = checkPlayer()
      state.muted.value = muted
      if (preparation?.player !== player)
        applyVolume(player)
      if (muted) {
        audioResumeRequest = undefined
        audioResumeWarning.value = undefined
        state.isSuspended.value = false
      }
      else if (!awaitingFirstPlay) {
        void methods.resumeSuspended()
      }
    },
    toggleMute: () => {
      methods.setMute(!state.muted.value)
    },
    resumeSuspended: async () => {
      const player = playerRef.value
      if (!player || state.muted.value || preparation?.player === player)
        return
      const request = revision
      const resume = {}
      audioResumeRequest = resume
      const isCurrent = () => request === revision && player === playerRef.value && audioResumeRequest === resume && state.loadError.value == null
      try {
        await player.resume()
        if (!isCurrent())
          return
        state.isSuspended.value = player.isSuspended()
        if (!state.isSuspended.value)
          audioResumeWarning.value = undefined
      }
      catch (cause) {
        if (!isCurrent() || (isPlaybackException(cause) && cause.name === 'AbortError'))
          return
        const videoError = containerRef.value?.querySelector('video')?.error
        if (videoError) {
          reportPlaybackError(videoError)
          return
        }
        audioResumeWarning.value = { message: '恢复音频失败', cause }
        state.isSuspended.value = true
      }
    },
    setAutoPlay: (autoPlay) => {
      state.autoPlay.value = autoPlay
    },
    seek: async (time) => {
      const player = checkPlayer()
      const timestamp = BigInt(timeUtils.secondsToMilliseconds(time, 'floor'))
      cancelResumeSeek()
      lastTime.value = null
      return new Promise<void>((resolve, reject) => {
        const request = { timestamp, resolve, reject }
        if (seekBatch) {
          seekBatch.pending?.resolve()
          seekBatch.pending = request
          state.currentTime.value = time
          return
        }

        const batch = { paused: state.paused.value, playRequested: false, active: request }
        seekBatch = batch
        state.currentTime.value = time
        void drainSeeks(player, batch)
      })
    },
    /** 销毁 */
    destroy: async () => {
      transferredCanvas = undefined
      releaseResizeFrame?.()
      revision++
      resetAudioSelection()
      resetRuntimeInfo()
      stats.value = undefined
      cancelLoad?.()
      cancelLoad = undefined
      cancelSeeks()
      // 销毁事件监听
      stopStageListeners?.()
      stopStageListeners = undefined
      lastStageSize = undefined
      offEvents()
      // 暂停收集播放统计数据
      pauseCollectStats()
      // 重置状态
      state.reset()
      /** 销毁播放器 */
      const player = playerRef.value
      const stage = containerRef.value
      playerRef.value = null
      containerRef.value = null
      const frame = runtime
      runtime = undefined
      stage?.remove()
      if (!player) {
        frame?.remove()
        return
      }

      for (const media of stage?.querySelectorAll<HTMLMediaElement>('video, audio') ?? []) {
        media.muted = true
        if (!media.paused)
          media.pause()
      }
      try {
        player.setVolume(0, true)
        player.getAudioOutputNode?.()?.disconnect()
      }
      catch (error) {
        logger.warn('关闭 AVPlayer 音频输出失败', error)
      }
      try {
        await releasePlayer(player, logger)
      }
      finally {
        frame?.remove()
      }
    },
  }

  function canToggle(status: AVPlayerStatus) {
    return status === AVPlayerStatus.LOADED || status === AVPlayerStatus.PLAYED
      || status === AVPlayerStatus.PAUSED || status === AVPlayerStatus.ENDED
  }

  function applyVolume(player: AVPlayer) {
    player.setVolume(state.muted.value ? 0 : (state.volume.value / 100) * 3)
  }

  function syncStreamSelection(player: AVPlayer) {
    videoStreamId.value = player.getSelectedVideoStreamId()
    subtitleStreamId.value = player.getSelectedSubtitleStreamId()
    void resizeStage()
    initializeAudioSelection(player)
  }

  function prepareFirstFrame(player: AVPlayer, request: number) {
    const stage = containerRef.value
    const events = new AbortController()
    let frameReady!: () => void
    const firstFrame = new Promise<void>((resolve) => {
      frameReady = resolve
    })
    const observeMedia = () => {
      for (const media of stage?.querySelectorAll<HTMLMediaElement>('video, audio') ?? [])
        media.muted = true
      const video = stage?.querySelector('video')
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
        frameReady()
    }
    const observer = stage && new MutationObserver(observeMedia)
    let timer: ReturnType<typeof setTimeout> | undefined
    const current = {
      player,
      frameReady,
      dispose() {
        clearTimeout(timer)
        observer?.disconnect()
        events.abort()
        frameReady()
      },
    }
    preparation = current
    state.paused.value = true
    stage?.addEventListener('loadeddata', observeMedia, { capture: true, signal: events.signal })
    if (stage)
      observer?.observe(stage, { childList: true })

    /** Libmedia creates its renderer during play(). Prepare the frame without publishing playback events. */
    const pending = (async () => {
      player.setVolume(0, true)
      observeMedia()
      await player.play({ audio: true, subtitle: false, video: true })
      if (preparation !== current)
        return
      if (player.getStatus() === AVPlayerStatus.PLAYED) {
        timer = setTimeout(frameReady, FIRST_FRAME_TIMEOUT_MS)
        await firstFrame
        if (preparation !== current)
          return
        if (player.getStatus() === AVPlayerStatus.PLAYED)
          await player.pause()
      }
      if (preparation !== current)
        return

      const resumeTime = lastTime.value
      if (resumeTime !== null && Number.isFinite(resumeTime) && resumeTime > 0 && !seekBatch && player.getStatus() === AVPlayerStatus.PAUSED) {
        await player.seek(BigInt(timeUtils.secondsToMilliseconds(resumeTime, 'floor')))
        if (preparation !== current)
          return
        lastTime.value = null
      }
      awaitingFirstPlay = true
      legacyRuntimeInfoReady = true
      syncStreamSelection(player)
      await collectRuntimeInfo()
    })().finally(() => {
      current.dispose()
      if (preparation === current) {
        preparation = undefined
        if (awaitingFirstPlay && request === revision && playerRef.value === player) {
          applyVolume(player)
          for (const media of stage?.querySelectorAll<HTMLMediaElement>('video, audio') ?? [])
            media.muted = false
        }
      }
      if (playPending === pending)
        playPending = undefined
    })
    playPending = pending
    return pending
  }

  function requestToggle(player: AVPlayer, paused: boolean) {
    if (toggleBatch) {
      toggleBatch.paused = paused
      return toggleBatch.pending
    }
    const batch: ToggleBatch = { paused }
    toggleBatch = batch
    batch.pending = drainToggle(player, batch, revision)
    return batch.pending
  }

  /** 点击命令串行执行，连续点击只保留最新意图；加载或切流时不越过内核状态机。 */
  async function drainToggle(player: AVPlayer, batch: ToggleBatch, request: number) {
    const isCurrent = () => toggleBatch === batch && revision === request && playerRef.value === player
    try {
      if (playPending)
        await playPending
      if (pausePending)
        await pausePending
      while (isCurrent()) {
        const paused = batch.paused
        if (seekBatch) {
          await (paused ? methods.pause() : methods.play())
        }
        else {
          const status = player.getStatus()
          if (!canToggle(status))
            break
          if (paused && status === AVPlayerStatus.PLAYED)
            await pausePlayer(player)
          else if (!paused && status !== AVPlayerStatus.PLAYED)
            await playPlayer(player)
          if (!isCurrent())
            return
          // 直播等内核可能忽略暂停，以实际状态为准。
          state.paused.value = player.getStatus() !== AVPlayerStatus.PLAYED
        }
        if (paused === batch.paused)
          break
      }
    }
    catch (error) {
      if (!isCurrent() || (isPlaybackException(error) && error.name === 'AbortError'))
        return
      state.paused.value = player.getStatus() !== AVPlayerStatus.PLAYED
      state.loadError.value = error
      environment.events.emit(EVENTS.ERROR, error)
    }
    finally {
      if (toggleBatch === batch)
        toggleBatch = undefined
    }
  }

  function playPlayer(player: AVPlayer) {
    if (playPending)
      return playPending

    const request = revision
    playbackCommand = 'play'
    let pending: Promise<void>
    try {
      pending = player
        .play({
          audio: true,
          subtitle: false,
          video: true,
        })
        .then(async () => {
          if (request !== revision)
            throw abortError()
          legacyRuntimeInfoReady = true
          void collectRuntimeInfo()
          if (isFirstPlay.value) {
            const resumeTime = lastTime.value
            // 仅恢复有效的历史位置；从头播放不需要再次刷新解码器和网络读取。
            if (resumeTime !== null && Number.isFinite(resumeTime) && resumeTime > 0) {
              // 必须在播放后恢复，否则部分高画质视频会无法播放。
              resumeSeekTimer = setTimeout(() => {
                resumeSeekTimer = undefined
                if (request === revision)
                  void methods.seek(resumeTime)
              }, 1000)
            }
            isFirstPlay.value = false
          }

          syncStreamSelection(player)
          if (awaitingFirstPlay) {
            awaitingFirstPlay = false
            if (player.isSuspended())
              await methods.resumeSuspended()
          }
        })
        .finally(() => {
          if (playPending === pending) {
            playPending = undefined
            if (playbackCommand === 'play')
              playbackCommand = undefined
          }
        })
    }
    catch (error) {
      if (playbackCommand === 'play')
        playbackCommand = undefined
      throw error
    }
    playPending = pending
    state.paused.value = false
    return pending
  }

  function pausePlayer(player: AVPlayer) {
    state.paused.value = true
    if (pausePending)
      return pausePending
    // 首次播放前保持 LOADED；提前进入 PAUSED 会让 play 跳过解码与渲染初始化。
    if (player.getStatus() === AVPlayerStatus.LOADED)
      return
    playbackCommand = 'pause'
    let pending: Promise<void>
    try {
      pending = Promise.resolve(player.pause()).finally(() => {
        if (pausePending === pending) {
          pausePending = undefined
          if (playbackCommand === 'pause')
            playbackCommand = undefined
        }
      })
    }
    catch (error) {
      if (playbackCommand === 'pause')
        playbackCommand = undefined
      throw error
    }
    pausePending = pending
    return pending
  }

  function cancelResumeSeek() {
    clearTimeout(resumeSeekTimer)
    resumeSeekTimer = undefined
  }

  function cancelSeeks() {
    cancelResumeSeek()
    preparation?.dispose()
    preparation = undefined
    awaitingFirstPlay = false
    toggleBatch = undefined
    playPending = undefined
    pausePending = undefined
    playbackCommand = undefined
    seekBatch?.active?.resolve()
    seekBatch?.pending?.resolve()
    seekBatch = undefined
  }

  async function drainSeeks(player: AVPlayer, batch: SeekBatch) {
    while (batch.active) {
      if (seekBatch !== batch)
        return
      const request = batch.active
      try {
        // 等待进行中的播放初始化完成，避免跳转与链路建立并发。
        if (playPending)
          await playPending
        if (seekBatch !== batch)
          return
        await player.seek(request.timestamp)
        await nextTick()

        // 内核在跳转时可能忽略播放命令，或从结尾跳转后自行播放。
        for (;;) {
          if (seekBatch !== batch || batch.pending)
            break
          const paused = batch.paused
          if (paused)
            await pausePlayer(player)
          else if (batch.playRequested)
            await playPlayer(player)
          if (paused === batch.paused)
            break
        }
        request.resolve()
      }
      catch (error) {
        request.reject(error)
      }

      batch.active = batch.pending
      batch.pending = undefined
    }

    if (seekBatch === batch)
      seekBatch = undefined
  }

  return {
    ...state,
    ...methods,
    stats,
    runtimeInfo,
    streams,
    audioStreams,
    videoStreams,
    displayAspectRatio,
    audioStreamId,
    audioWarning,
    videoStreamId,
    subtitleStreamId,
    isSupportStream,
    setAudioStream,
    getRenderTime: () => {
      const pts = playerRef.value?.getStats()?.videoCurrentTime
      return pts === undefined ? state.currentTime.value : timeUtils.millisecondsToSeconds(Number(pts))
    },
    type: PlayerCoreType.AvPlayer as const,
  }
}
