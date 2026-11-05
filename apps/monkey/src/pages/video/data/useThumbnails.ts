import type {
  ThumbnailFrame,
  ThumbnailRequest,
  VideoSource,
} from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { array, image as imageUtil, time as timeUtil } from '@115master/utils'
import { tryOnUnmounted } from '@vueuse/core'
import { chain } from 'lodash'
import { shallowRef } from 'vue'
import { FRIENDLY_ERROR_MESSAGE } from '@/constants'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { appLogger } from '@/utils/logger'
/** 缩略图生成器配置 */
const CLIPPER_OPTIONS = { maxWidth: 320, maxHeight: 320 }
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
function useCache() {
  /** 缓存缩略图 */
  const cache = new Map<number, ThumbnailFrame>()

  /** 获取缓存 */
  const getCache = (time: number) => {
    return cache.get(time)
  }

  /** 是否存在缓存 */
  const hasCache = (time: number) => {
    return cache.has(time)
  }

  /** 设置缓存 */
  const setCache = (time: number, thumbnail: ThumbnailFrame) => {
    const cacheOld = cache.get(time)
    if (cacheOld) {
      cacheOld.img?.close()
    }
    cache.set(time, thumbnail)
  }

  /** 释放缓存 */
  const releaseCache = () => {
    cache.forEach((thumbnail) => {
      thumbnail?.img?.close()
    })
    cache.clear()
  }

  return {
    getCache,
    hasCache,
    setCache,
    releaseCache,
  }
}

/**
 * 缩略图生成
 * @param preferences 偏好设置
 */
export function useDataThumbnails(
  preferences: ReturnType<typeof usePlayerPreferences>,
) {
  const currentId = shallowRef<string | undefined>(undefined)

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
  } = useCache()

  /** 错误 */
  const state = shallowRef<{
    error: Error | unknown | undefined
  }>({
    error: undefined,
  })

  /** 找到最低画质的 HLS 源 */
  const findLowestQualityHLS = (sources: VideoSource[]): VideoSource | null => {
    let lowestQuality: VideoSource | null = null
    sources.forEach((source) => {
      if (source.type === 'hls') {
        if (!lowestQuality || source.quality < lowestQuality.quality) {
          lowestQuality = source
        }
      }
    })
    return lowestQuality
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
      const source = findLowestQualityHLS(sources)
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
    return initializePromise
  }

  /** 每个采样点共享生成结果；取消和切换源后不允许迟到结果写回缓存。 */
  async function seekThumbnail(time: number, signal: AbortSignal): Promise<ThumbnailFrame> {
    const session = generation
    const activeClipper = clipper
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
      const resize = imageUtil.resize(result.videoFrame.displayWidth, result.videoFrame.displayHeight, CLIPPER_OPTIONS.maxWidth, CLIPPER_OPTIONS.maxHeight)
      const img = await createImageBitmap(result.videoFrame, {
        resizeQuality: 'pixelated',
        resizeWidth: resize.width,
        resizeHeight: resize.height,
      })
      if (signal.aborted || session !== generation) {
        img.close()
        return
      }
      const thumbnail = { img, seekTime: time, seekBlurTime: time, frameTime: result.frameTime, consumedTime: result.consumedTime }
      setCache(time, thumbnail)
      return thumbnail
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
    while (pending.size < BUFFER_CONCURRENCY && bufferQueue.length) {
      const time = bufferQueue.pop()!
      if (hasCache(time) || pending.has(time))
        continue
      void start(time, true).catch(error => logger.warn('缩略图预加载失败', error))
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
    if (!preferences.value.autoLoadThumbnails || isAutoBufferExecuted.value)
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

  function destory() {
    generation++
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
