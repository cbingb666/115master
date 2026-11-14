import type { Ref } from 'vue'
import type { PredictionRegion } from './thumbnailPrediction'
import type {
  ThumbnailDebugSnapshot,
  ThumbnailFrame,
  ThumbnailPreview,
  ThumbnailRequest,
  ThumbnailSampleState,
  VideoSource,
} from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { tryOnUnmounted, useWindowSize } from '@vueuse/core'
import { chain } from 'lodash'
import { computed, shallowRef, watch } from 'vue'
import { resolveThumbnailProfile } from '@/components/XPlayer/thumbnailQuality'
import { FRIENDLY_ERROR_MESSAGE } from '@/constants'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { appLogger } from '@/utils/logger'
import { getPredictionRegion, nextPredictionIndex, predictPreviewTime } from './thumbnailPrediction'

const BUFFER_CONCURRENCY = 4

/** 默认最大采样间隔 */
const DEFAULT_SAMPLING_INTERVAL = 30

/** 最小采样间隔（秒） */
const MIN_SAMPLING_INTERVAL = 2

/** 最小采样数量 */
const MIN_SAMPLING_COUNT = 160

/** 最大采样数量 */
const MAX_SAMPLING_COUNT = 300

/** 日志名称 */
const LOGGER_NAME = 'useDataThumbnails'

/** 日志 */
const logger = appLogger.sub(LOGGER_NAME)

/** 使用缓存 */
function useCache(profile: () => ReturnType<typeof resolveThumbnailProfile>) {
  /** 缓存缩略图 */
  const cache = new Map<number, { frame: NonNullable<ThumbnailFrame>, bytes: number, release: () => void }>()
  let cacheBytes = 0
  let releaseForeground: (() => void) | undefined

  /** 获取缓存 */
  const getCache = (time: number) => {
    const entry = cache.get(time)
    if (!entry)
      return
    cache.delete(time)
    cache.set(time, entry)
    const release = entry.frame.retain?.()
    releaseForeground?.()
    releaseForeground = release
    return entry.frame
  }

  /** 是否存在缓存 */
  const hasCache = (time: number) => {
    return cache.has(time)
  }

  /** 释放单个缓存；显示中的位图由最后一个使用者释放。 */
  const removeCache = (time: number) => {
    const entry = cache.get(time)
    if (!entry)
      return
    cache.delete(time)
    cacheBytes -= entry.bytes
    entry.release()
  }

  const setCache = (time: number, thumbnail: NonNullable<ThumbnailFrame>) => {
    removeCache(time)
    let cached = true
    let retained = 0
    const frame = {
      ...thumbnail,
      retain: () => {
        retained++
        let released = false
        return () => {
          if (released)
            return
          released = true
          retained--
          if (!cached && !retained)
            thumbnail.img.close()
        }
      },
    }
    const bytes = thumbnail.img.width * thumbnail.img.height * 4
    cache.set(time, { frame, bytes, release: () => {
      cached = false
      if (!retained)
        thumbnail.img.close()
    } })
    cacheBytes += bytes
    for (const key of cache.keys()) {
      if (cacheBytes <= profile().cacheBytes)
        break
      removeCache(key)
    }
    return frame
  }

  /** 释放缓存 */
  const releaseCache = () => {
    releaseForeground?.()
    releaseForeground = undefined
    for (const time of cache.keys())
      removeCache(time)
  }

  const canBuffer = (reservedFrames: number) => {
    const { maxWidth, maxHeight, cacheBytes: budget } = profile()
    return cacheBytes + reservedFrames * maxWidth * maxHeight * 4 <= budget
  }

  const reserveBuffer = (reservedFrames: number, keep: (time: number) => boolean) => {
    for (const time of cache.keys()) {
      if (canBuffer(reservedFrames))
        return true
      if (!keep(time))
        removeCache(time)
    }
    return canBuffer(reservedFrames)
  }

  return {
    getCache,
    hasCache,
    setCache,
    releaseCache,
    canBuffer,
    reserveBuffer,
  }
}

/**
 * 缩略图生成
 * @param preferences 偏好设置
 */
export function useDataThumbnails(
  preferences: ReturnType<typeof usePlayerPreferences>,
  debugEnabled?: Ref<boolean>,
) {
  const { width: windowWidth } = useWindowSize({ initialWidth: 1280 })
  const previewProfile = computed(() => resolveThumbnailProfile(preferences.value.thumbnailQuality, windowWidth.value))
  const currentId = shallowRef<string | undefined>(undefined)
  let lastInitialization: Parameters<typeof initializeImpl> | undefined

  /** 缩略图生成器 */
  let clipper: M3U8ClipperNew

  /** 初始化缩略图生成器 Promise */
  let initializePromise: ReturnType<typeof initializeImpl>

  let generation = 0
  let bufferQueue: number[] = []
  let sampleTimes: number[] = []
  let predictionPriorities: number[] = []
  let preview: { kind: 'idle' } | {
    kind: 'active'
    observation: Extract<ThumbnailPreview, { kind: 'observe' }>
    region: PredictionRegion | undefined
    failed: Set<number>
  } = { kind: 'idle' }
  const failedBackground = new Set<number>()
  const failedSamples = new Set<number>()
  const debugRevision = shallowRef(0)

  function touchDebug() {
    if (debugEnabled?.value)
      debugRevision.value++
  }
  let hoverTime: number | undefined
  let hoverRevision = 0
  let detachHoverAbort: (() => void) | undefined
  let notifyChange: () => void = () => {}
  let schedulerChanged = new Promise<void>((resolve) => {
    notifyChange = resolve
  })
  const pending = new Map<number, {
    controller: AbortController
    promise: Promise<ThumbnailFrame>
    session: number
  }>()

  function wakeScheduler() {
    notifyChange()
    schedulerChanged = new Promise<void>((resolve) => {
      notifyChange = resolve
    })
  }

  /** 初始化缩略图生成器 */
  const isInited = shallowRef(false)

  /** 是否已准备全片后台预加载队列 */
  const isAutoBufferExecuted = shallowRef(false)

  /** 初始的采样间隔 */
  const initialSamplingInterval = shallowRef(DEFAULT_SAMPLING_INTERVAL)

  /** 采样间隔 */
  const samplingInterval = shallowRef(DEFAULT_SAMPLING_INTERVAL)

  /** 缓存 */
  const {
    getCache,
    hasCache,
    setCache,
    releaseCache,
    canBuffer,
    reserveBuffer,
  } = useCache(() => previewProfile.value)

  const debug = computed<ThumbnailDebugSnapshot | undefined>(() => {
    if (!debugEnabled?.value || !isInited.value)
      return
    void debugRevision.value
    const region = preview.kind === 'active' ? preview.region : undefined
    return {
      duration: clipper.hlsIo.duration,
      samples: sampleTimes.map((time) => {
        const task = pending.get(time)
        let state: ThumbnailSampleState = 'idle'
        if (hasCache(time)) {
          state = 'cached'
        }
        else if (task?.session === generation) {
          if (task.controller.signal.aborted)
            state = 'cancelling'
          else if (time === hoverTime)
            state = 'foreground'
          else
            state = isPredictionTime(time) ? 'prefetching' : 'background'
        }
        else if (failedSamples.has(time)) {
          state = 'failed'
        }
        else if (isPredictionTime(time)) {
          state = 'predicted'
        }
        return { time, state }
      }),
      prediction: region
        ? { first: sampleTimes[region.first]!, last: sampleTimes[region.last]!, center: sampleTimes[region.center]! }
        : undefined,
    }
  })

  /** 错误 */
  const state = shallowRef<{
    error: Error | unknown | undefined
  }>({
    error: undefined,
  })

  /** 优先满足预览分辨率，缺少足够画质时使用最高可用的 HLS 源。 */
  const findPreviewHLS = (sources: VideoSource[]): VideoSource | null => {
    const hls = sources.filter(source => source.type === 'hls').sort((a, b) => a.quality - b.quality)
    return hls.find(source => source.quality >= previewProfile.value.maxHeight) ?? hls[hls.length - 1] ?? null
  }

  /**
   * 动态计算采样间隔
   * @description 根据视频时长和传入的间隔，动态调整采样间隔，确保生成的缩略图数量不会太少
   * @param duration 视频时长（秒）
   * @param maxSimplingInterval 最大采样间隔（秒）
   * @returns 采样间隔与实际采样点数量
   */
  const calculateSamplingPlan = (
    duration: number,
    maxSimplingInterval: number,
  ) => {
    const count = Math.max(MIN_SAMPLING_COUNT, Math.min(duration / maxSimplingInterval, MAX_SAMPLING_COUNT))
    const interval = Math.max(MIN_SAMPLING_INTERVAL, Math.min(duration / count, maxSimplingInterval))
    const sampleCount = interval === MIN_SAMPLING_INTERVAL
      ? Math.ceil(duration / MIN_SAMPLING_INTERVAL)
      : interval === maxSimplingInterval ? Math.ceil(duration / maxSimplingInterval) : Math.ceil(count)
    return { interval, count: sampleCount }
  }

  /**
   * 初始化缩略图生成器( 内部实现 )
   * @param id 唯一标识 (可以是 pickcode )
   * @param sources 视频源
   * @param interval 缩略图最大采样间隔
   */
  const initializeImpl = async (id: string, sources: VideoSource[], interval: number) => {
    destory()
    currentId.value = id
    const session = generation
    state.value.error = undefined
    try {
      isInited.value = false
      const source = findPreviewHLS(sources)
      if (!source) {
        throw FRIENDLY_ERROR_MESSAGE.CANNOT_VIDEO_COVER_WITHOUT_TRANSCODING
      }
      clipper = new M3U8ClipperNew({
        url: source.url,
      })
      await clipper.open()
      if (session !== generation)
        return

      /** 动态计算采样间隔，根据视频时长调整 */
      initialSamplingInterval.value = interval ?? DEFAULT_SAMPLING_INTERVAL
      const sampling = calculateSamplingPlan(
        clipper.hlsIo.duration,
        initialSamplingInterval.value,
      )
      samplingInterval.value = sampling.interval
      sampleTimes = Array.from({ length: sampling.count }, (_, index) => Math.min((index + 0.5) * sampling.interval, clipper.hlsIo.duration))
      predictionPriorities = sampleTimes.map(() => Math.random())

      logger.info('初始化缩略图生成器完成，信息如下:')
      console.table({
        'M3U8 分片数量': clipper.hlsIo.segments.length,
        'M3U8 总时长(s)': clipper.hlsIo.duration,
        '最大采样间隔(s)': initialSamplingInterval.value,
        '实际采样间隔(s)': samplingInterval.value,
        '需要采集的缩略图数量': sampleTimes.length,
      })

      isInited.value = true
      if (preview.kind === 'active')
        updatePrediction(preview.observation)
      pumpBuffer()
    }
    catch (error) {
      if (session !== generation) {
        return
      }
      state.value.error = error
    }
  }

  /**
   * 初始化缩略图生成器
   */
  const initialize = (...args: Parameters<typeof initializeImpl>) => {
    initializePromise = initializeImpl(...args)
    lastInitialization = args
    return initializePromise
  }

  /** 每个采样点共享生成结果；取消和切换源后不允许迟到结果写回缓存。 */
  async function seekThumbnail(time: number, signal: AbortSignal): Promise<ThumbnailFrame> {
    const session = generation
    const activeClipper = clipper
    const dimensions = previewProfile.value
    const subLogger = logger.sub(`seekThumbnail ${time}s`)
    subLogger.enableSilentMode()
    let frame: VideoFrame | undefined
    try {
      const result = await activeClipper.seek(time, false, samplingInterval.value, subLogger, signal)
      frame = result?.videoFrame
      if (signal.aborted || session !== generation)
        return
      if (!result)
        throw new Error('no find frame')
      const { displayWidth, displayHeight } = result.videoFrame
      const scale = Math.min(1, dimensions.maxWidth / displayWidth, dimensions.maxHeight / displayHeight)
      const img = await createImageBitmap(result.videoFrame, {
        resizeQuality: 'high',
        resizeWidth: Math.max(1, Math.round(displayWidth * scale)),
        resizeHeight: Math.max(1, Math.round(displayHeight * scale)),
      })
      if (signal.aborted || session !== generation) {
        img.close()
        return
      }
      const thumbnail = setCache(time, { img, seekTime: time, seekBlurTime: time, frameTime: result.frameTime, consumedTime: result.consumedTime })
      return hoverTime === time ? getCache(time) : thumbnail
    }
    catch (error) {
      if (!signal.aborted && session === generation)
        throw error
    }
    finally {
      frame?.close()
      subLogger.clearLogs()
    }
  }

  function start(time: number) {
    const controller = new AbortController()
    const session = generation
    const task = { controller, session, promise: Promise.resolve<ThumbnailFrame>(undefined) }
    failedSamples.delete(time)
    failedBackground.delete(time)
    if (preview.kind === 'active')
      preview.failed.delete(sampleTimes.indexOf(time))
    pending.set(time, task)
    touchDebug()
    task.promise = seekThumbnail(time, controller.signal).catch((error) => {
      if (session === generation && !controller.signal.aborted) {
        failedSamples.add(time)
        if (preview.kind === 'active')
          preview.failed.add(sampleTimes.indexOf(time))
        else
          failedBackground.add(time)
        touchDebug()
      }
      throw error
    }).finally(() => {
      if (pending.get(time) !== task)
        return
      pending.delete(time)
      if (session === generation && hoverTime === time && !controller.signal.aborted)
        hoverTime = undefined
      wakeScheduler()
      pumpBuffer()
    })
    return task.promise
  }

  function cancelOtherTasks(keep: (time: number) => boolean) {
    for (const [time, task] of pending) {
      if (!keep(time))
        task.controller.abort()
    }
    touchDebug()
  }

  function sampleIndex(time: number) {
    return Math.max(0, Math.min(sampleTimes.length - 1, Math.floor(time / samplingInterval.value)))
  }

  function isPredictionTime(time: number) {
    return preview.kind === 'active' && !!preview.region
      && time >= sampleTimes[preview.region.first]! && time <= sampleTimes[preview.region.last]!
  }

  function updatePrediction(observation: Extract<ThumbnailPreview, { kind: 'observe' }>) {
    const previous = preview.kind === 'active' ? preview.observation : undefined
    const predictedTime = predictPreviewTime({ observation, previous, samplingInterval: samplingInterval.value, sampleCount: sampleTimes.length, duration: clipper.hlsIo.duration })
    const region = getPredictionRegion({ count: sampleTimes.length, center: sampleIndex(predictedTime) })
    const sameRegion = preview.kind === 'active' && preview.region?.center === region?.center
    const failed = sameRegion && preview.kind === 'active' ? preview.failed : new Set<number>()
    preview = { kind: 'active', observation, region, failed }
    cancelOtherTasks(time => time === hoverTime || isPredictionTime(time))
  }

  function observePreview(id: string, observation: ThumbnailPreview) {
    if (id !== currentId.value)
      return
    if (observation.kind === 'leave') {
      preview = { kind: 'idle' }
      cancelOtherTasks(time => time === hoverTime)
      pumpBuffer()
      return
    }
    if (!Number.isFinite(observation.time) || observation.time < 0 || !Number.isFinite(observation.observedAt))
      return
    if (!isInited.value) {
      preview = { kind: 'active', observation, region: undefined, failed: new Set() }
      return
    }
    updatePrediction(observation)
    pumpBuffer()
  }

  function nextPredictionTime() {
    if (preview.kind !== 'active' || !preview.region)
      return
    const covered = new Set(preview.failed)
    for (let index = preview.region.first; index <= preview.region.last; index++) {
      const time = sampleTimes[index]!
      if (hasCache(time) || pending.has(time))
        covered.add(index)
    }
    const index = nextPredictionIndex({ region: preview.region, covered, priorities: predictionPriorities })
    return index === undefined ? undefined : sampleTimes[index]
  }

  function pumpBuffer() {
    try {
      if (!isInited.value)
        return
      const foreground = hoverTime === undefined ? undefined : pending.get(hoverTime)
      if (hoverTime !== undefined && (!foreground || foreground.controller.signal.aborted || foreground.session !== generation))
        return
      if (preview.kind === 'idle' && (hoverTime !== undefined || !preferences.value.autoLoadThumbnails))
        return
      while (pending.size < BUFFER_CONCURRENCY) {
        const time = preview.kind === 'active'
          ? nextPredictionTime()
          : bufferQueue.find(time => !hasCache(time) && !pending.has(time) && !failedBackground.has(time))
        if (time === undefined)
          return
        const actualTime = preview.kind === 'active' ? sampleTimes[sampleIndex(preview.observation.time)] : undefined
        const available = preview.kind === 'active'
          ? reserveBuffer(pending.size + 1, time => time === actualTime || time === hoverTime || isPredictionTime(time))
          : canBuffer(pending.size + 1)
        if (!available)
          return
        void start(time).catch(() => logger.warn('缩略图预加载失败'))
      }
    }
    finally {
      touchDebug()
    }
  }

  function setForeground(time: number | undefined) {
    detachHoverAbort?.()
    detachHoverAbort = undefined
    if (hoverTime !== time) {
      const previous = hoverTime
      hoverRevision++
      hoverTime = time
      if (previous !== undefined && !hasCache(previous) && !isPredictionTime(previous))
        pending.get(previous)?.controller.abort()
      touchDebug()
      wakeScheduler()
    }
  }

  function prioritize(time: number, signal?: AbortSignal) {
    setForeground(time)
    if (!pending.has(time) && pending.size >= BUFFER_CONCURRENCY && ![...pending.values()].some(task => task.controller.signal.aborted)) {
      let victim: number | undefined
      for (const key of pending.keys()) {
        if (victim === undefined || (isPredictionTime(victim) && !isPredictionTime(key))
          || (isPredictionTime(victim) === isPredictionTime(key) && Math.abs(key - time) > Math.abs(victim - time))) {
          victim = key
        }
      }
      if (victim !== undefined) {
        pending.get(victim)?.controller.abort()
        touchDebug()
      }
    }
    const abort = () => {
      if (hoverTime === time) {
        setForeground(undefined)
        pumpBuffer()
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    detachHoverAbort = () => signal?.removeEventListener('abort', abort)
  }

  async function foregroundFrame(time: number, session: number, revision: number, signal?: AbortSignal): Promise<ThumbnailFrame> {
    while (true) {
      if (session !== generation || hoverTime !== time || revision !== hoverRevision || signal?.aborted)
        return
      const task = pending.get(time)
      if (task && task.session === session && !task.controller.signal.aborted) {
        pumpBuffer()
        return task.promise
      }
      if (!task && pending.size < BUFFER_CONCURRENCY) {
        const frame = start(time)
        pumpBuffer()
        return frame
      }
      await schedulerChanged
    }
  }

  /** Cache 仅查缓存；Must 在防抖结束后申请前台任务。 */
  const onThumbnailRequest = async (options: Parameters<ThumbnailRequest>[0] & { id: string }): Promise<ThumbnailFrame> => {
    const { id, time, isLast, type, signal } = options
    const session = generation
    if (!Number.isFinite(time))
      throw new TypeError('Invalid time')
    if (!isInited.value)
      await initializePromise
    if (signal?.aborted || session !== generation || currentId.value !== id)
      return
    if (state.value.error)
      throw state.value.error
    const target = sampleTimes[sampleIndex(time)]!
    const cache = getCache(target)
    if (cache) {
      setForeground(undefined)
      pumpBuffer()
      return cache
    }
    if (type === 'Cache' || !isLast) {
      if (hoverTime !== undefined && hoverTime !== target)
        setForeground(undefined)
      pumpBuffer()
      return
    }
    prioritize(target, signal)
    return foregroundFrame(target, session, hoverRevision, signal)
  }

  const autoBuffer = async (id: string) => {
    if (id !== currentId.value || isAutoBufferExecuted.value)
      return
    const session = generation
    isAutoBufferExecuted.value = true
    if (!isInited.value)
      await initializePromise
    if (session !== generation || id !== currentId.value || !isInited.value)
      return
    bufferQueue = chain(sampleTimes)
      .shuffle()
      .value()
    pumpBuffer()
  }

  watch(previewProfile, () => {
    if (!lastInitialization)
      return
    const args = lastInitialization
    const initialized = initialize(...args)
    const session = generation
    void initialized.then(() => {
      if (session === generation)
        return autoBuffer(args[0])
    })
  }, { flush: 'sync' })

  watch(() => preferences.value.autoLoadThumbnails, (enabled) => {
    if (!enabled && preview.kind === 'idle')
      cancelOtherTasks(time => time === hoverTime)
    pumpBuffer()
  }, { flush: 'sync' })

  function destory() {
    generation++
    lastInitialization = undefined
    currentId.value = undefined
    detachHoverAbort?.()
    detachHoverAbort = undefined
    hoverTime = undefined
    hoverRevision++
    preview = { kind: 'idle' }
    bufferQueue = []
    sampleTimes = []
    predictionPriorities = []
    failedBackground.clear()
    failedSamples.clear()
    cancelOtherTasks(() => false)
    clipper?.destroy()
    releaseCache()
    isInited.value = false
    isAutoBufferExecuted.value = false
    wakeScheduler()
  }

  tryOnUnmounted(() => {
    destory()
  })

  return {
    debug,
    isInited,
    isAutoBufferExecuted,
    initialize,
    autoBuffer,
    observePreview,
    onThumbnailRequest,
    destory,
  }
}
