import type { Ref } from 'vue'
import { image as imageUtil } from '@115master/utils'
import { useElementVisibility, useScroll } from '@vueuse/core'
import { computed, onUnmounted, reactive, watch } from 'vue'
import { videoCoverCache } from '@/utils/cache'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { drive115 } from '@/utils/drive115Instance'
import { Scheduler, SchedulerError, TaskStatus } from '@/utils/scheduler'

/** 最大宽度 */
const MAX_WIDTH = 1280

/** 最大高度 */
const MAX_HEIGHT = 1280

/** 播放源检查不与分片下载、解码共用并发名额。 */
const videoSourceScheduler = new Scheduler<string>({ maxConcurrent: 3 })
const COVER_TIMEOUT_MS = 10_000
let nextRunId = 0

/** 视频封面调度器 */
const videoCoverScheduler = new Scheduler<VideoCover[]>({
  maxConcurrent: 3,
})

/** 视频封面基础数据 */
interface VideoCoverBase {
  /** 宽度 */
  width: number
  /** 高度 */
  height: number
  /** 帧实际时间（秒） */
  frameTime: number
  /** 跳转时间（秒） */
  seekTime: number
}

/**
 * 视频封面原始数据
 */
export type VideoCoverRaw = VideoCoverBase & {
  /** 图片 blob */
  blob: Blob
}

/**
 * 视频封面数据
 */
export type VideoCover = VideoCoverBase & {
  /** 图片 blob URL */
  img: string
}

/**
 * 视频封面选项
 */
export interface VideoCoverOptions {
  /** sha1 */
  sha1: string
  /** 文件提取码 */
  pickCode: string
  /** 数量 */
  coverNum: number
  /** 持续时间 */
  duration: number
}

/**
 * 智能加载配置
 */
export interface SmartLoadConfig {
  /** 元素可见性检测的根元素 */
  elementRef: Ref<HTMLElement | undefined>
  /** 额外的可见性条件（如父容器可见性） */
  additionalVisible?: Ref<boolean>
  /** 滚动容器（用于优化可见性检测和滚动防抖） */
  scrollTarget?: Ref<HTMLElement | undefined> | HTMLElement
  /** 可见性检测的阈值 */
  threshold?: number
  /** 根边距 */
  rootMargin?: string
}

/**
 * 生成任务ID
 */
function generateTaskId(options: VideoCoverOptions): string {
  return `cover_${options.sha1}_${options.pickCode}_${options.coverNum}_${options.duration}`
}

/**
 * 获取缓存键
 */
const getCacheKey = (sha1: string, time: number): string => `${sha1}_${time}`

/**
 * 计算视频封面时间点
 * @param duration 视频时长
 * @param coverNum 封面数量
 * @returns 视频封面时间点数组
 */
function calculateVideoCoverTimes(duration: number, coverNum: number): number[] {
  /** 偏移量 */
  const offset = duration / 5
  /** 获取最小时间 */
  const minTime = offset
  /** 获取最大时间 */
  const maxTime = duration - offset
  /** 范围 */
  const range = maxTime - minTime

  // 计算时间
  return Array.from({ length: coverNum }, (_, i) =>
    Math.floor(minTime + (range / coverNum) * i))
}

/**
 * 将数据转换为可显示数据
 */
function toDisplayableData(rawData: VideoCoverRaw): VideoCover {
  return {
    img: URL.createObjectURL(rawData.blob),
    ...rawData,
  }
}

/**
 * 生成单个视频封面原始数据
 */
async function generateVideoCoverRaw(clipper: M3U8ClipperNew, time: number, signal: AbortSignal): Promise<VideoCoverRaw> {
  const result = await clipper.seek(time, true, 1, undefined, signal)
  if (!result)
    throw new Error('未能提取视频封面')

  let bitmap: ImageBitmap | undefined
  try {
    signal.throwIfAborted()
    const resize = imageUtil.resize(
      result.videoFrame.displayWidth,
      result.videoFrame.displayHeight,
      MAX_WIDTH,
      MAX_HEIGHT,
    )
    const canvas = new OffscreenCanvas(resize.width, resize.height)
    const ctx = canvas.getContext('2d')
    if (!ctx)
      throw new Error('无法绘制视频封面')

    bitmap = await createImageBitmap(result.videoFrame, {
      resizeQuality: 'pixelated',
      resizeWidth: resize.width,
      resizeHeight: resize.height,
    })
    signal.throwIfAborted()
    ctx.drawImage(bitmap, 0, 0, resize.width, resize.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
    signal.throwIfAborted()
    return { blob, width: resize.width, height: resize.height, frameTime: result.frameTime, seekTime: time }
  }
  finally {
    bitmap?.close()
    result.videoFrame.close()
  }
}

/**
 * 从缓存获取视频封面
 */
async function getVideoCoversFromCache(sha1: string, times: number[]): Promise<VideoCover[]> {
  const raw: VideoCoverRaw[] = []
  for (const time of times) {
    const cache = await videoCoverCache.get(getCacheKey(sha1, time))
    if (!cache)
      return []
    raw.push(cache.value)
  }
  return raw.map(toDisplayableData)
}

/** 超时会中止底层请求，计时覆盖响应体读取；排队时间不计入。 */
async function withCoverTimeout<T>(execute: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('封面加载超时，请重试')), COVER_TIMEOUT_MS)
  try {
    const result = await execute(controller.signal)
    controller.signal.throwIfAborted()
    return result
  }
  catch (error) {
    // FetchRequest 可能包装 AbortError，保留本次取消或超时的真实原因。
    throw controller.signal.aborted ? controller.signal.reason : error
  }
  finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

async function getVideoCover(sha1: string, url: string, times: number[], signal: AbortSignal): Promise<VideoCover[]> {
  const clipper = new M3U8ClipperNew({ url })
  const abort = () => clipper.destroy()
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  try {
    await withCoverTimeout(requestSignal => clipper.open(requestSignal), signal)
    /** 分片读取也可能挂起，不能仅依赖解码器读取完成后的超时检查。 */
    const raw = await withCoverTimeout(async (requestSignal) => {
      let failure: { error: unknown } | undefined
      const results = await Promise.allSettled(times.map(time =>
        generateVideoCoverRaw(clipper, time, requestSignal).catch((error) => {
          if (!failure) {
            failure = { error }
            clipper.destroy()
          }
          throw error
        }),
      ))
      if (failure)
        throw failure.error
      return results.map((result) => {
        if (result.status === 'rejected')
          throw result.reason
        return result.value
      })
    }, signal)
    signal.throwIfAborted()
    /** 缓存写回不阻塞封面交付和截帧队列；CacheCore 自行记录写入错误。 */
    void Promise.allSettled(raw.map(async (cover, index) =>
      videoCoverCache.set(getCacheKey(sha1, times[index]!), cover),
    ))
    return raw.map(toDisplayableData)
  }
  finally {
    signal.removeEventListener('abort', abort)
    clipper.destroy()
  }
}

/**
 * 清理 blob URL
 */
function cleanupBlobUrl(covers: string[]): void {
  covers.forEach((cover) => {
    if (cover.startsWith('blob:')) {
      URL.revokeObjectURL(cover)
    }
  })
}

function normalizeError(error: unknown): Error | string {
  return error instanceof Error ? error : String(error)
}

/**
 * 智能视频封面 Hook
 * @description 带滚动加载
 */
export function useSmartVideoCover(options: Ref<VideoCoverOptions>, config: SmartLoadConfig) {
  /** 数据 */
  const videoCover = reactive<{
    isReady: boolean
    isLoading: boolean
    error: Error | string | undefined
    state: VideoCover[]
  }>({
    isReady: false,
    isLoading: false,
    error: undefined,
    state: [],
  })

  interface CoverRun {
    id: string
    controller: AbortController
    cacheOnly: boolean
    promise: Promise<void>
  }
  let activeRun: CoverRun | undefined
  let disposed = false
  const visibility = useElementVisibility(config.elementRef, {
    threshold: config.threshold ?? 0,
    rootMargin: config.rootMargin ?? '0%',
    scrollTarget: config.scrollTarget,
  })
  const visible = computed(() => visibility.value && (config.additionalVisible?.value ?? true))
  const isCurrent = (run: CoverRun) => !disposed && activeRun === run && !run.controller.signal.aborted

  const cancelTask = () => {
    const run = activeRun
    activeRun = undefined
    if (run) {
      run.controller.abort()
      // 正在执行的任务由 abort 后的 finally 释放名额，不能提前放行更多请求。
      if (videoSourceScheduler.get(run.id)?.status === TaskStatus.Pending)
        videoSourceScheduler.cancel(run.id)
      if (videoCoverScheduler.get(run.id)?.status === TaskStatus.Pending)
        videoCoverScheduler.cancel(run.id)
    }
    videoCover.isLoading = false
  }

  const getData = async (cacheOnly = false, skipCache = false): Promise<void> => {
    if (disposed || videoCover.isReady || videoCover.error)
      return
    if (activeRun) {
      const previous = activeRun
      await previous.promise
      if (previous.cacheOnly && !cacheOnly && visible.value)
        return getData()
      return
    }

    const currentOptions = { ...options.value }
    const times = calculateVideoCoverTimes(currentOptions.duration, currentOptions.coverNum)
    const run: CoverRun = {
      id: `${generateTaskId(currentOptions)}_${++nextRunId}`,
      controller: new AbortController(),
      cacheOnly,
      promise: Promise.resolve(),
    }
    activeRun = run
    const signal = run.controller.signal
    run.promise = (async () => {
      try {
        if (!skipCache) {
          const cached = await getVideoCoversFromCache(currentOptions.sha1, times)
          if (!isCurrent(run)) {
            cleanupBlobUrl(cached.map(item => item.img))
            return
          }
          if (cached.length) {
            videoCover.state = cached
            videoCover.isReady = true
            return
          }
        }
        if (cacheOnly || !isCurrent(run))
          return

        const url = await videoSourceScheduler.add(async () => {
          signal.throwIfAborted()
          if (isCurrent(run))
            videoCover.isLoading = true
          return withCoverTimeout(async (requestSignal) => {
            const sources = await drive115.video.getM3u8(currentOptions.pickCode, requestSignal)
            const source = sources.sort((a, b) => a.quality - b.quality)[0]
            if (!source)
              throw new Error('未获取到可用的视频播放源')
            return source.url
          }, signal)
        }, { id: run.id, immediate: true, action: 'push' })
        if (!isCurrent(run))
          return
        videoCover.isLoading = false
        const data = await videoCoverScheduler.add(() => {
          signal.throwIfAborted()
          if (isCurrent(run))
            videoCover.isLoading = true
          return getVideoCover(currentOptions.sha1, url, times, signal)
        }, { id: run.id, immediate: true, action: 'push' })
        if (!isCurrent(run)) {
          cleanupBlobUrl(data.map(item => item.img))
          return
        }
        videoCover.state = data
        videoCover.isReady = true
      }
      catch (error) {
        if (isCurrent(run) && !(error instanceof SchedulerError.TaskCancelled))
          videoCover.error = normalizeError(error)
      }
      finally {
        videoSourceScheduler.remove(run.id)
        videoCoverScheduler.remove(run.id)
        if (activeRun === run) {
          videoCover.isLoading = false
          activeRun = undefined
        }
      }
    })()
    return run.promise
  }

  const reset = () => {
    cancelTask()
    cleanupBlobUrl(videoCover.state.map(item => item.img))
    videoCover.state = []
    videoCover.isReady = false
    videoCover.error = undefined
  }
  const retry = () => {
    reset()
    return getData(false, true)
  }

  const { isScrolling } = useScroll(config.scrollTarget, {
    throttle: 1000 / 60,
    idle: 100,
    onStop: () => {
      if (visible.value)
        void getData()
    },
  })
  watch(visible, (value) => {
    if (value)
      void getData(isScrolling.value)
    else
      cancelTask()
  })
  watch(() => generateTaskId(options.value), () => {
    reset()
    if (visible.value)
      void getData(isScrolling.value)
  })
  onUnmounted(() => {
    disposed = true
    reset()
  })

  return { videoCover, retry }
}
