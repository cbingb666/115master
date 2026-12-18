import type { Ref, ShallowRef } from 'vue'
import type { VideoCoverLease } from './memory'
import type { Segment } from '@/utils/clipper/io/HlsIO'
import { Core } from '@115master/drive115'
import { image as imageUtil } from '@115master/utils'
import { useDebounceFn, useElementVisibility, useEventListener, useThrottleFn } from '@vueuse/core'
import { computed, onUnmounted, reactive, shallowRef, watch } from 'vue'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { hlsSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { videoCoverCache } from '@/utils/cache'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { drive115 } from '@/utils/drive115Instance'
import { createScheduler } from '@/utils/scheduler'
import { clearRecentVideoCovers, createVideoCoverResource, getCoverCacheGeneration, getRecentVideoCover } from './memory'

/** 最大宽度 */
const MAX_WIDTH = 1280

/** 最大高度 */
const MAX_HEIGHT = 1280

/** 播放源检查不与分片下载、解码共用并发名额。 */
const videoSourceScheduler = createScheduler(3)
const COVER_TIMEOUT_MS = 10_000
const SCROLL_RETURN_GRACE_MS = 500

/** 视频封面调度器 */
const videoCoverScheduler = createScheduler(3)

/** 视频封面基础数据 */
interface VideoCoverBase {
  /** 宽度 */
  width: number
  /** 高度 */
  height: number
  /** 封面帧时间（秒），未校准时取分片起点 */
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
  displayed: boolean
  markDisplayed: () => void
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
  /** 文件项与封面共享可见性，整张列表共享滚动状态。 */
  visibility?: Readonly<Ref<boolean>>
  scrolling?: Readonly<Ref<boolean>>
  /** 额外的可见性条件（如父容器可见性） */
  additionalVisible?: Ref<boolean>
  /** 滚动容器（用于优化可见性检测和滚动防抖） */
  scrollTarget?: Ref<HTMLElement | undefined> | HTMLElement
  /** 可见性检测的阈值 */
  threshold?: number
  /** 根边距 */
  rootMargin?: string
  reuseWhileScrolling?: boolean
}

function getCoverRequest(options: VideoCoverOptions) {
  const { sha1, pickCode, coverNum, duration } = options
  const times = calculateVideoCoverTimes(duration, coverNum)
  return {
    sha1,
    pickCode,
    times,
    resourceKey: {
      file: JSON.stringify([pickCode, times]),
      content: sha1 ? JSON.stringify([sha1, times]) : undefined,
    },
    requestKey: JSON.stringify([sha1, pickCode, times]),
  }
}

type CoverJobRequest = ReturnType<typeof getCoverRequest> & {
  generation: number
  refresh: boolean
  cached: Map<number, VideoCoverRaw>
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
async function getVideoCoversFromCache(sha1: string, times: number[]) {
  const cached = new Map<number, VideoCoverRaw>()
  if (sha1) {
    await Promise.all(Array.from(new Set(times), async (time) => {
      const cache = await videoCoverCache.get(getCacheKey(sha1, time))
      if (cache)
        cached.set(time, cache.value)
    }))
  }
  return cached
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

export const VIDEO_COVER_NOT_TRANSCODED_MESSAGE = '未转码，无法获取封面'

class VideoCoverNotTranscodedError extends Error {}

export function isVideoCoverNotTranscodedError(error: unknown): boolean {
  if (typeof error === 'string')
    return error === VIDEO_COVER_NOT_TRANSCODED_MESSAGE
  if (error instanceof Error)
    return error.message === VIDEO_COVER_NOT_TRANSCODED_MESSAGE
  return false
}

async function confirmNotTranscoded(pickCode: string, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted()
  const info = await drive115.video.getFilesVideo({ pickcode: pickCode, share_id: '', local: '0' }, signal)
    .catch(() => undefined)
  return Boolean(
    info?.state && info.file_status === 0
    && !info.definition_list && !info.video_url && !info.video_url_demo,
  )
}

async function getCoverSource(pickCode: string, signal: AbortSignal): Promise<string> {
  let fallbackError: unknown
  const sources = await hlsSourceRequests.get(pickCode, 'preview', signal).catch((error: unknown) => {
    if (error instanceof Core.Drive115Error && error.statusCode === 403 && error.code === Core.Drive115ErrorCode.NetworkError) {
      fallbackError = error
      return undefined
    }
    throw error
  })
  const source = sources && [...sources].sort((a, b) => a.quality - b.quality)[0]
  if (source)
    return source.url
  if (await confirmNotTranscoded(pickCode, signal))
    throw new VideoCoverNotTranscodedError(VIDEO_COVER_NOT_TRANSCODED_MESSAGE)
  throw fallbackError ?? new Error('未获取到可用的视频播放源')
}

async function getVideoCover(url: string, times: number[], signal: AbortSignal): Promise<VideoCoverRaw[]> {
  const clipper = new M3U8ClipperNew({ url, timelineMode: 'segment' })
  const abort = () => clipper.destroy()
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  try {
    await withCoverTimeout(requestSignal => clipper.open(requestSignal), signal)
    /** 分片读取也可能挂起，不能仅依赖解码器读取完成后的超时检查。 */
    const raw = await withCoverTimeout(async (requestSignal) => {
      if (times.length === 1)
        return [await generateVideoCoverRaw(clipper, times[0], requestSignal)]

      /** 同一分片的取样点都使用首帧，共用下载、解码和 WebP 编码。 */
      const bySegment = new Map<Segment, Promise<VideoCoverRaw>>()
      async function extract(time: number) {
        const segment = clipper.hlsIo.readSegment(time)
        const existing = bySegment.get(segment)
        if (existing)
          return { ...await existing, seekTime: time }
        const cover = generateVideoCoverRaw(clipper, time, requestSignal)
        bySegment.set(segment, cover)
        return cover
      }
      let failure: { error: unknown } | undefined
      const results = await Promise.allSettled(times.map(time =>
        extract(time).catch((error) => {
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
    return raw
  }
  finally {
    signal.removeEventListener('abort', abort)
    clipper.destroy()
  }
}

interface CoverJob {
  request: CoverJobRequest
  controller: AbortController
  loading: ShallowRef<boolean>
  promise: Promise<ReturnType<typeof createVideoCoverResource>>
  users: number
  keepInMemory: boolean
  cancelTimer?: ReturnType<typeof setTimeout>
  resume?: () => void
}

const coverJobs = new Map<string, CoverJob>()

function cancelCoverJob(key: string, job: CoverJob) {
  coverJobs.delete(key)
  job.controller.abort()
  job.resume?.()
}

watch(historySessionSignal, () => {
  clearRecentVideoCovers()
  for (const [key, job] of coverJobs)
    cancelCoverJob(key, job)
}, { flush: 'sync' })

function releaseCoverJob(key: string, job: CoverJob, allowGrace: boolean) {
  job.users--
  if (job.users || coverJobs.get(key) !== job)
    return

  if (allowGrace && job.loading.value) {
    job.cancelTimer = setTimeout(() => cancelCoverJob(key, job), SCROLL_RETURN_GRACE_MS)
    return
  }
  cancelCoverJob(key, job)
}

async function runCoverJob(key: string, job: CoverJob) {
  const { controller: { signal }, request } = job
  const { pickCode, times, generation, refresh, cached } = request
  try {
    signal.throwIfAborted()
    const url = await videoSourceScheduler(async () => {
      signal.throwIfAborted()
      job.loading.value = true
      return withCoverTimeout(requestSignal => getCoverSource(pickCode, requestSignal), signal)
    }, signal)

    signal.throwIfAborted()
    job.loading.value = false
    if (!job.users) {
      await new Promise<void>((resolve) => {
        job.resume = resolve
      })
      job.resume = undefined
      signal.throwIfAborted()
    }
    const missing = [...new Set(times)].filter(time => !cached.has(time))
    const generated = await videoCoverScheduler(() => {
      signal.throwIfAborted()
      job.loading.value = true
      return getVideoCover(url, missing, signal)
    }, signal)
    signal.throwIfAborted()

    const { sha1, resourceKey } = request
    const currentCache = generation === getCoverCacheGeneration()
    if (currentCache && sha1) {
      void Promise.allSettled(generated.map(cover =>
        videoCoverCache.set(getCacheKey(sha1, cover.seekTime), cover),
      ))
    }
    const memoryKey = currentCache && job.keepInMemory ? resourceKey : undefined
    if (memoryKey && !refresh) {
      const recent = getRecentVideoCover(memoryKey)
      if (recent)
        return recent
    }
    for (const cover of generated)
      cached.set(cover.seekTime, cover)
    return createVideoCoverResource(times.map(time => cached.get(time)!), memoryKey)
  }
  finally {
    clearTimeout(job.cancelTimer)
    if (coverJobs.get(key) === job)
      coverJobs.delete(key)
  }
}

function normalizeError(error: unknown): Error | string {
  if (error instanceof VideoCoverNotTranscodedError)
    return error.message
  return error instanceof Error ? error : String(error)
}

export function useCoverScrolling(config: Pick<SmartLoadConfig, 'scrolling' | 'scrollTarget'> & { leading?: boolean }) {
  if (config.scrolling)
    return config.scrolling

  const scrolling = shallowRef(false)
  if (config.scrollTarget) {
    const interval = 1000 / 60
    const stop = () => {
      scrolling.value = false
    }
    const onIdle = useDebounceFn(stop, interval + 100)
    const onScroll = useThrottleFn(() => {
      scrolling.value = true
      void onIdle()
    }, interval, true, config.leading ?? false)
    useEventListener(config.scrollTarget, 'scroll', onScroll, { passive: true })
    useEventListener(config.scrollTarget, 'scrollend', stop, { passive: true })
  }
  return scrolling
}

/**
 * 智能视频封面 Hook
 * @description 带滚动加载
 */
export function useSmartVideoCover(options: Ref<VideoCoverOptions>, config: SmartLoadConfig) {
  const { reuseWhileScrolling = false } = config
  const lease = shallowRef<VideoCoverLease>()
  const activeJob = shallowRef<CoverJob>()
  const error = shallowRef<Error | string>()
  const videoCover = reactive({
    isReady: computed(() => !!lease.value),
    isLoading: computed(() => activeJob.value?.loading.value ?? false),
    error,
    state: computed(() => lease.value?.covers ?? []),
  })

  interface CoverLoad {
    promise: Promise<void>
    releaseJob?: (allowGrace: boolean) => void
  }
  let activeLoad: CoverLoad | undefined
  let disposed = false
  const request = computed(() => getCoverRequest(options.value))
  const visibility = config.visibility ?? useElementVisibility(config.elementRef, {
    threshold: config.threshold ?? 0,
    rootMargin: config.rootMargin ?? '0%',
    scrollTarget: config.scrollTarget,
  })
  const visible = computed(() => visibility.value && (config.additionalVisible?.value ?? true))
  const scrolling = useCoverScrolling(config)

  function restoreCover() {
    if (reuseWhileScrolling)
      lease.value = getRecentVideoCover(request.value.resourceKey)?.acquire()
  }

  function cancelLoad(allowGrace = false) {
    const load = activeLoad
    activeLoad = undefined
    activeJob.value = undefined
    load?.releaseJob?.(allowGrace && reuseWhileScrolling)
  }

  async function getData(refresh = false): Promise<void> {
    if (disposed || lease.value || error.value)
      return
    if (activeLoad)
      return activeLoad.promise

    if (!refresh) {
      restoreCover()
      if (lease.value)
        return
    }

    const currentRequest = request.value
    const generation = getCoverCacheGeneration()
    const { sha1, times, resourceKey, requestKey } = currentRequest
    const fileKey = `${generation}:${resourceKey.file}`
    function jobKey() {
      const pending = coverJobs.get(fileKey)?.request.sha1
      return sha1 && pending && sha1 !== pending ? `${generation}:${requestKey}` : fileKey
    }
    const load: CoverLoad = { promise: Promise.resolve() }
    activeLoad = load

    load.promise = (async () => {
      try {
        let key = jobKey()
        let job = coverJobs.get(key)
        const cached = !job && !refresh ? await getVideoCoversFromCache(sha1, times) : undefined
        if (cached) {
          if (activeLoad !== load || generation !== getCoverCacheGeneration())
            return
          key = jobKey()
          job = coverJobs.get(key)
          if (!job) {
            const memoryKey = reuseWhileScrolling && generation === getCoverCacheGeneration() ? resourceKey : undefined
            const recent = memoryKey ? getRecentVideoCover(memoryKey) : undefined
            if (recent || times.every(time => cached.has(time))) {
              lease.value = (recent ?? createVideoCoverResource(times.map(time => cached.get(time)!), memoryKey)).acquire()
              return
            }
          }
        }

        if (!job) {
          // 缓存读取期间也可能开始滚动，创建新任务前再检查一次。
          if (!refresh && scrolling.value)
            return
          const newJob: CoverJob = {
            controller: new AbortController(),
            loading: shallowRef(false),
            users: 0,
            keepInMemory: reuseWhileScrolling,
            request: { ...currentRequest, generation, refresh, cached: cached ?? new Map() },
            promise: Promise.resolve().then(() => runCoverJob(key, newJob)),
          }
          coverJobs.set(key, newJob)
          job = newJob
        }

        const sharedJob = job
        if (sha1 && !sharedJob.request.sha1) {
          sharedJob.request.sha1 = sha1
          sharedJob.request.resourceKey = resourceKey
        }
        clearTimeout(sharedJob.cancelTimer)
        sharedJob.users++
        sharedJob.keepInMemory ||= reuseWhileScrolling
        sharedJob.resume?.()
        activeJob.value = sharedJob
        load.releaseJob = allowGrace => releaseCoverJob(key, sharedJob, allowGrace)

        const resource = await sharedJob.promise
        if (activeLoad === load)
          lease.value = resource.acquire()
      }
      catch (cause) {
        if (activeLoad === load && !activeJob.value?.controller.signal.aborted)
          error.value = normalizeError(cause)
      }
      finally {
        if (activeLoad === load)
          cancelLoad()
      }
    })()
    return load.promise
  }

  function reset(allowGrace = false) {
    cancelLoad(allowGrace)
    lease.value?.release()
    lease.value = undefined
    error.value = undefined
  }
  const retry = () => {
    hlsSourceRequests.invalidate(request.value.pickCode)
    reset()
    return getData(true)
  }

  restoreCover()
  watch([visible, scrolling], ([value, moving], [wasVisible]) => {
    if (!value)
      cancelLoad(true)
    else if (!wasVisible || !moving)
      void getData()
  }, { immediate: true })
  watch(() => request.value.requestKey, () => {
    reset()
    restoreCover()
    if (visible.value)
      void getData()
  })
  onUnmounted(() => {
    disposed = true
    reset(true)
  })

  return { videoCover, retry }
}
