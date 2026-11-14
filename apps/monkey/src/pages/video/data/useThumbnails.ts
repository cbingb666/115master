import type {
  ThumbnailFrame,
  ThumbnailRequest,
  VideoSource,
} from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { array, time as timeUtil } from '@115master/utils'
import { tryOnUnmounted, useWindowSize } from '@vueuse/core'
import { chain } from 'lodash'
import { computed, shallowRef, watch } from 'vue'
import { resolveThumbnailProfile } from '@/components/XPlayer/thumbnailQuality'
import { FRIENDLY_ERROR_MESSAGE } from '@/constants'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { appLogger } from '@/utils/logger'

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

  return {
    getCache,
    hasCache,
    setCache,
    releaseCache,
    canBuffer,
  }
}

/**
 * 缩略图生成
 * @param preferences 偏好设置
 */
export function useDataThumbnails(
  preferences: ReturnType<typeof usePlayerPreferences>,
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
  let hoverTime: number | undefined
  let detachHoverAbort: (() => void) | undefined
  const pending = new Map<number, {
    controller: AbortController
    promise: Promise<ThumbnailFrame>
    background: boolean
  }>()

  /** 初始化缩略图生成器 */
  const isInited = shallowRef(false)

  /** 是否执行过自动缓冲 */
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
  } = useCache(() => previewProfile.value)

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
   * @returns 调整后的采样间隔（秒）
   */
  const calculateSamplingInterval = (
    duration: number,
    maxSimplingInterval: number,
  ): number => {
    const count = Math.max(MIN_SAMPLING_COUNT, Math.min(duration / maxSimplingInterval, MAX_SAMPLING_COUNT))
    return Math.max(MIN_SAMPLING_INTERVAL, Math.min(duration / count, maxSimplingInterval))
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
      samplingInterval.value = calculateSamplingInterval(
        clipper.hlsIo.duration,
        initialSamplingInterval.value,
      )

      logger.info('初始化缩略图生成器完成，信息如下:')
      console.table({
        'M3U8 分片数量': clipper.hlsIo.segments.length,
        'M3U8 总时长(s)': clipper.hlsIo.duration,
        '最大采样间隔(s)': initialSamplingInterval.value,
        '实际采样间隔(s)': samplingInterval.value,
        '需要采集的缩略图数量': Math.ceil(clipper.hlsIo.duration / samplingInterval.value),
      })

      isInited.value = true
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

  function start(time: number, background: boolean) {
    const existing = pending.get(time)
    if (existing)
      return existing.promise
    const controller = new AbortController()
    const session = generation
    const task = { controller, background, promise: Promise.resolve<ThumbnailFrame>(undefined) }
    pending.set(time, task)
    task.promise = seekThumbnail(time, controller.signal).finally(() => {
      if (pending.get(time) !== task || session !== generation)
        return
      pending.delete(time)
      if (hoverTime === time)
        hoverTime = undefined
      pumpBuffer()
    })
    return task.promise
  }

  function cancel(time: number, requeue: boolean) {
    const task = pending.get(time)
    if (!task)
      return
    pending.delete(time)
    task.controller.abort()
    if (requeue && task.background)
      bufferQueue.push(time)
  }

  function pumpBuffer() {
    if (hoverTime !== undefined || !isInited.value)
      return
    while (pending.size < BUFFER_CONCURRENCY && bufferQueue.length && canBuffer(pending.size + 1)) {
      const time = bufferQueue.pop()!
      if (hasCache(time) || pending.has(time))
        continue
      void start(time, true).catch(() => logger.warn('缩略图预加载失败'))
    }
  }

  function prioritize(time: number, signal?: AbortSignal) {
    detachHoverAbort?.()
    hoverTime = time
    for (const key of pending.keys()) {
      if (key !== time)
        cancel(key, true)
    }
    const abort = () => {
      if (hoverTime === time) {
        hoverTime = undefined
        cancel(time, true)
        pumpBuffer()
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    detachHoverAbort = () => signal?.removeEventListener('abort', abort)
  }

  /** Cache 仅查缓存；Must 在防抖结束后生成。移动时即抢占旧任务。 */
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
    const target = timeUtil.blurTime(time, samplingInterval.value, clipper.hlsIo.duration)
    const cache = getCache(target)
    if (cache) {
      if (hoverTime !== undefined)
        cancel(hoverTime, true)
      detachHoverAbort?.()
      hoverTime = undefined
      pumpBuffer()
      return cache
    }
    prioritize(target, signal)
    if (type === 'Cache' || !isLast)
      return
    return start(target, false)
  }

  const autoBuffer = async (id: string) => {
    if (id !== currentId.value || !preferences.value.autoLoadThumbnails || isAutoBufferExecuted.value)
      return
    const session = generation
    isAutoBufferExecuted.value = true
    if (!isInited.value)
      await initializePromise
    if (session !== generation || id !== currentId.value || !isInited.value)
      return
    bufferQueue = chain(array.intervalArray(0, clipper.hlsIo.duration, samplingInterval.value))
      .map(time => timeUtil.blurTime(time, samplingInterval.value, clipper.hlsIo.duration))
      .uniq()
      .filter(time => !hasCache(time))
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

  function destory() {
    generation++
    lastInitialization = undefined
    currentId.value = undefined
    detachHoverAbort?.()
    detachHoverAbort = undefined
    hoverTime = undefined
    bufferQueue = []
    for (const time of pending.keys())
      cancel(time, false)
    clipper?.destroy()
    releaseCache()
    isInited.value = false
    isAutoBufferExecuted.value = false
  }

  tryOnUnmounted(() => {
    destory()
  })

  return {
    isInited,
    isAutoBufferExecuted,
    initialize,
    autoBuffer,
    onThumbnailRequest,
    destory,
  }
}
