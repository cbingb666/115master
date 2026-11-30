import type {
  ThumbnailDebugSnapshot,
  ThumbnailFrame,
  ThumbnailPreview,
  ThumbnailRequest,
  ThumbnailSampleState,
} from '@115master/player-features'
import type { VideoSource } from '@115master/player-session'
import type { MaybeRefOrGetter } from 'vue'
import type { PredictionRegion } from './thumbnailPrediction'
import type { ThumbnailProfile } from '@/preferences/thumbnailQuality'
import type { FrameData } from '@/utils/clipper/DecoderFlow'
import { tryOnScopeDispose } from '@vueuse/core'
import { chain } from 'lodash'
import { computed, shallowRef, toValue, watch } from 'vue'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { appLogger } from '@/utils/logger'
import { getPredictionRegion, nextPredictionIndex, predictPreviewTime } from './thumbnailPrediction'

export type ThumbnailAvailability
  = | { kind: 'idle' }
    | { kind: 'available' }
    | { kind: 'unsupported', reason: 'untranscoded' }

type ThumbnailSource = Pick<VideoSource, 'type' | 'url' | 'quality'>

interface VideoThumbnailOptions {
  profile: MaybeRefOrGetter<ThumbnailProfile>
  autoLoad?: MaybeRefOrGetter<boolean>
  debugEnabled?: MaybeRefOrGetter<boolean>
  bufferConcurrency?: number
  finishPrefetchOnMove?: boolean
}

const DEFAULT_BUFFER_CONCURRENCY = 3
const MAX_BATCH_SAMPLES = 4

/** 默认最大采样间隔 */
const DEFAULT_SAMPLING_INTERVAL = 30

/** 最小采样间隔（秒） */
const MIN_SAMPLING_INTERVAL = 2

/** 最小采样数量 */
const MIN_SAMPLING_COUNT = 160

/** 最大采样数量 */
const MAX_SAMPLING_COUNT = 300

/** 日志名称 */
const LOGGER_NAME = 'useVideoThumbnails'

/** 日志 */
const logger = appLogger.sub(LOGGER_NAME)

/** 使用缓存 */
function useCache(profile: () => ThumbnailProfile) {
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

  const setCache = (time: number, thumbnail: NonNullable<ThumbnailFrame>, reservedBytes: number) => {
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
      if (cacheBytes + reservedBytes <= profile().cacheBytes)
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

  const canBuffer = (reservedBytes: number) => {
    return cacheBytes + reservedBytes <= profile().cacheBytes
  }

  const reserveBuffer = (reservedBytes: number, keep: (time: number) => boolean) => {
    for (const time of cache.keys()) {
      if (canBuffer(reservedBytes))
        return true
      if (!keep(time))
        removeCache(time)
    }
    return canBuffer(reservedBytes)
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

export function useVideoThumbnails({
  profile,
  autoLoad,
  debugEnabled,
  bufferConcurrency = DEFAULT_BUFFER_CONCURRENCY,
  finishPrefetchOnMove = false,
}: VideoThumbnailOptions) {
  const previewProfile = computed(() => toValue(profile))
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
    if (toValue(debugEnabled))
      debugRevision.value++
  }
  let hoverTime: number | undefined
  let hoverRevision = 0
  const consumers = new Map<symbol, number>()
  const foregroundWaiters = new Set<() => void>()
  const jobs = new Set<{ kind: 'foreground' | 'background' }>()
  let notifyChange: () => void = () => {}
  let schedulerChanged = new Promise<void>((resolve) => {
    notifyChange = resolve
  })
  const pending = new Map<number, {
    controller: AbortController
    promise: Promise<ThumbnailFrame>
    session: number
    kind: 'foreground' | 'background'
    reservedBytes: number
  }>()

  function wakeScheduler() {
    notifyChange()
    schedulerChanged = new Promise<void>((resolve) => {
      notifyChange = resolve
    })
    for (const check of foregroundWaiters)
      check()
  }

  /** 初始化缩略图生成器 */
  const isInited = shallowRef(false)
  const availability = shallowRef<ThumbnailAvailability>({ kind: 'idle' })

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
    if (!toValue(debugEnabled) || !isInited.value)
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
  const findPreviewHLS = (sources: readonly ThumbnailSource[]): ThumbnailSource | null => {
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
  const initializeImpl = async (id: string, sources: readonly ThumbnailSource[], interval?: number) => {
    destroy()
    currentId.value = id
    const session = generation
    state.value.error = undefined
    try {
      isInited.value = false
      const source = findPreviewHLS(sources)
      if (!source) {
        availability.value = { kind: 'unsupported', reason: 'untranscoded' }
        return
      }
      availability.value = { kind: 'available' }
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

      logger.info('初始化缩略图生成器完成', {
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

  function reservedBytes() {
    let bytes = 0
    for (const task of pending.values())
      bytes += task.reservedBytes
    return bytes
  }

  async function createThumbnail(
    time: number,
    resultPromise: Promise<FrameData | undefined>,
    task: { controller: AbortController, session: number, reservedBytes: number },
    dimensions: ThumbnailProfile,
  ): Promise<ThumbnailFrame> {
    const signal = task.controller.signal
    let frame: VideoFrame | undefined
    try {
      const result = await resultPromise
      frame = result?.videoFrame
      if (signal.aborted || task.session !== generation)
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
      if (signal.aborted || task.session !== generation) {
        img.close()
        return
      }
      task.reservedBytes = 0
      const thumbnail = setCache(time, { img, seekTime: time, seekBlurTime: time, frameTime: result.frameTime, consumedTime: result.consumedTime }, reservedBytes())
      return hoverTime === time ? getCache(time) : thumbnail
    }
    catch (error) {
      if (!signal.aborted && task.session === generation)
        throw error
    }
    finally {
      frame?.close()
    }
  }

  function startBatch(times: number[], kind: 'foreground' | 'background') {
    const dimensions = previewProfile.value
    const tasks = times.map(time => ({
      time,
      controller: new AbortController(),
      session: generation,
      kind,
      reservedBytes: dimensions.maxWidth * dimensions.maxHeight * 4,
      promise: Promise.resolve<ThumbnailFrame>(undefined),
    }))
    const subLogger = logger.sub(`sample ${times.join(',')}s`)
    subLogger.enableSilentMode()
    const batch = clipper.seekBatch({
      requests: tasks.map(task => ({ time: task.time, signal: task.controller.signal })),
      firstFramePriority: false,
      samplingInterval: samplingInterval.value,
      logger: subLogger,
    })
    const job = { kind }
    jobs.add(job)
    for (const [index, task] of tasks.entries()) {
      const { time, session, controller } = task
      failedSamples.delete(time)
      failedBackground.delete(time)
      if (preview.kind === 'active')
        preview.failed.delete(sampleTimes.indexOf(time))
      pending.set(time, task)
      task.promise = createThumbnail(time, batch.frames[index]!.result, task, dimensions).catch((error) => {
        if (session === generation && !controller.signal.aborted) {
          failedSamples.add(time)
          if (preview.kind === 'active')
            preview.failed.add(sampleTimes.indexOf(time))
          else
            failedBackground.add(time)
        }
        throw error
      }).finally(() => {
        if (pending.get(time) === task)
          pending.delete(time)
        touchDebug()
        wakeScheduler()
        pumpBuffer()
      })
      void task.promise.catch(() => logger.warn('缩略图采样失败'))
    }
    void batch.finished.then(() => {
      jobs.delete(job)
      subLogger.clearLogs()
      wakeScheduler()
      pumpBuffer()
    })
    touchDebug()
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

  function shouldFinishPrefetch(time: number) {
    return finishPrefetchOnMove && preview.kind === 'active' && pending.get(time)?.kind === 'background'
  }

  function updatePrediction(observation: Extract<ThumbnailPreview, { kind: 'observe' }>) {
    const previous = preview.kind === 'active' ? preview.observation : undefined
    const predictedTime = predictPreviewTime({ observation, previous, samplingInterval: samplingInterval.value, sampleCount: sampleTimes.length, duration: clipper.hlsIo.duration })
    const region = getPredictionRegion({ count: sampleTimes.length, center: sampleIndex(predictedTime) })
    const sameRegion = preview.kind === 'active' && preview.region?.center === region?.center
    const failed = sameRegion && preview.kind === 'active' ? preview.failed : new Set<number>()
    preview = { kind: 'active', observation, region, failed }
    cancelOtherTasks(time => time === hoverTime || isPredictionTime(time) || shouldFinishPrefetch(time))
  }

  function observePreview(id: string, observation: ThumbnailPreview) {
    if (id !== currentId.value || availability.value.kind === 'unsupported')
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

  function hasPrefetchDemand(time: number) {
    return preview.kind === 'active'
      ? isPredictionTime(time)
      : toValue(autoLoad) && bufferQueue.includes(time)
  }

  function pumpBuffer() {
    try {
      if (!isInited.value)
        return
      const foreground = hoverTime === undefined ? undefined : pending.get(hoverTime)
      if (hoverTime !== undefined && (!foreground || foreground.controller.signal.aborted || foreground.session !== generation))
        return
      if (preview.kind === 'idle' && (hoverTime !== undefined || !toValue(autoLoad)))
        return
      while ([...jobs].filter(job => job.kind === 'background').length < bufferConcurrency) {
        const time = preview.kind === 'active'
          ? nextPredictionTime()
          : bufferQueue.find(time => !hasCache(time) && !pending.has(time) && !failedBackground.has(time))
        if (time === undefined)
          return
        const dimensions = previewProfile.value
        const frameBytes = dimensions.maxWidth * dimensions.maxHeight * 4
        const actualTime = preview.kind === 'active' ? sampleTimes[sampleIndex(preview.observation.time)] : undefined
        const available = (count: number) => {
          const bytes = reservedBytes() + (count + 1) * frameBytes
          return preview.kind === 'active'
            ? reserveBuffer(bytes, time => time === actualTime || time === hoverTime || isPredictionTime(time))
            : canBuffer(bytes)
        }
        if (!available(1))
          return
        const segment = clipper.hlsIo.readSegment(time)
        const times = [time]
        for (const candidate of sampleTimes) {
          if (times.length >= MAX_BATCH_SAMPLES)
            break
          if (candidate === time || hasCache(candidate) || pending.has(candidate) || !hasPrefetchDemand(candidate)
            || failedBackground.has(candidate) || (preview.kind === 'active' && preview.failed.has(sampleIndex(candidate)))) {
            continue
          }
          if (clipper.hlsIo.readSegment(candidate) !== segment)
            continue
          if (!available(times.length + 1))
            break
          times.push(candidate)
        }
        startBatch(times.sort((a, b) => a - b), 'background')
      }
    }
    finally {
      touchDebug()
    }
  }

  function setForeground(time: number | undefined) {
    if (hoverTime === time)
      return
    const previous = hoverTime
    hoverRevision++
    hoverTime = time
    for (const [target, task] of pending) {
      const demandEnded = target === previous && !hasPrefetchDemand(target) && !shouldFinishPrefetch(target)
      const foregroundSuperseded = time !== undefined && target !== time && task.kind === 'foreground'
      if (demandEnded || foregroundSuperseded)
        task.controller.abort()
    }
    touchDebug()
    wakeScheduler()
  }

  async function foregroundFrame(time: number, session: number, revision: number, signal?: AbortSignal): Promise<ThumbnailFrame> {
    const isCurrent = () => session === generation && hoverTime === time && revision === hoverRevision && !signal?.aborted
    while (isCurrent()) {
      const cached = getCache(time)
      if (cached)
        return cached
      const task = pending.get(time)
      if (task && task.session === session && !task.controller.signal.aborted) {
        pumpBuffer()
        return new Promise<ThumbnailFrame>((resolve, reject) => {
          const changed = () => {
            if (!isCurrent()) {
              foregroundWaiters.delete(changed)
              resolve(undefined)
            }
          }
          foregroundWaiters.add(changed)
          void task.promise.then((frame) => {
            foregroundWaiters.delete(changed)
            resolve(isCurrent() ? frame : undefined)
          }, (error) => {
            foregroundWaiters.delete(changed)
            if (isCurrent())
              reject(error)
            else
              resolve(undefined)
          })
          changed()
        })
      }
      if (!task && ![...jobs].some(job => job.kind === 'foreground')) {
        const { maxWidth, maxHeight } = previewProfile.value
        if (reserveBuffer(reservedBytes() + maxWidth * maxHeight * 4, () => false)) {
          startBatch([time], 'foreground')
          continue
        }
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
    if (availability.value.kind !== 'available')
      return
    if (state.value.error)
      throw state.value.error
    const target = sampleTimes[sampleIndex(time)]!
    const cache = getCache(target)
    if (cache) {
      if (hoverTime !== target)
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
    setForeground(target)
    const consumer = Symbol('thumbnail-consumer')
    consumers.set(consumer, target)
    const abort = () => {
      consumers.delete(consumer)
      if (hoverTime === target && ![...consumers.values()].includes(target))
        setForeground(undefined)
      wakeScheduler()
      pumpBuffer()
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      return await foregroundFrame(target, session, hoverRevision, signal)
    }
    finally {
      signal?.removeEventListener('abort', abort)
      abort()
    }
  }

  const autoBuffer = async (id: string) => {
    if (id !== currentId.value || isAutoBufferExecuted.value || availability.value.kind === 'unsupported')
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
    if (!lastInitialization || availability.value.kind === 'unsupported')
      return
    const args = lastInitialization
    const initialized = initialize(...args)
    const session = generation
    void initialized.then(() => {
      if (session === generation)
        return autoBuffer(args[0])
    })
  }, { flush: 'sync' })

  watch(() => toValue(autoLoad), (enabled) => {
    if (!enabled && preview.kind === 'idle')
      cancelOtherTasks(time => time === hoverTime)
    pumpBuffer()
  }, { flush: 'sync' })

  function destroy() {
    generation++
    lastInitialization = undefined
    currentId.value = undefined
    consumers.clear()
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
    availability.value = { kind: 'idle' }
    state.value.error = undefined
    isAutoBufferExecuted.value = false
    wakeScheduler()
  }

  tryOnScopeDispose(destroy)

  return {
    debug,
    availability,
    isInited,
    isAutoBufferExecuted,
    initialize,
    autoBuffer,
    observePreview,
    onThumbnailRequest,
    destroy,
  }
}
