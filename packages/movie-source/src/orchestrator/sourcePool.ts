import type { MovieSourceId } from '../model/types.ts'
import { getMovieSourceMeta } from '../registry/index.ts'

export type ScrapePriority = 0 | 1 | 2 | 3

export interface SourceRateLimitPolicy {
  /** 单源最大并发数 */
  readonly maxConcurrency: number
  /** 两次请求最小发包间隔（毫秒） */
  readonly minIntervalMs: number
  /** 后台低优先级（P2/P3）最小发包间隔（毫秒） */
  readonly backgroundMinIntervalMs?: number
  /** 单 HTTP 请求超时（毫秒） */
  readonly requestTimeoutMs: number
  /** 单源总超时预算（毫秒） */
  readonly sourceBudgetMs: number
  /** 熔断基础冷却时长（毫秒） */
  readonly cooldownMs: number
  /** 指数退避冷却上限（毫秒） */
  readonly maxCooldownMs: number
  /** 连续失败触发熔断阈值 */
  readonly failureThreshold: number
}

/**
 * 各数据源独立限流与熔断策略表（严格对齐 PRD §4.4）：
 * 废除全局 4 并发混池与授权 API 并发 1 瓶颈，按源隔离并发、间隔、单源预算与冷却时长。
 */
export const SOURCE_RATE_LIMIT_POLICIES: Readonly<Record<MovieSourceId, SourceRateLimitPolicy>> = Object.freeze({
  JavDB: Object.freeze({
    maxConcurrency: 1,
    minIntervalMs: 1_000,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 3_500,
    cooldownMs: 60_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  JavBus: Object.freeze({
    maxConcurrency: 1,
    minIntervalMs: 600,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 2_500,
    cooldownMs: 15 * 60_000,
    maxCooldownMs: 30 * 60_000,
    failureThreshold: 3,
  }),
  Douban: Object.freeze({
    maxConcurrency: 1,
    minIntervalMs: 1_200,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 3_500,
    cooldownMs: 5 * 60_000,
    maxCooldownMs: 10 * 60_000,
    failureThreshold: 3,
  }),
  JustWatch: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 300,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 2_500,
    cooldownMs: 60_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  Bangumi: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 500,
    requestTimeoutMs: 2_500,
    sourceBudgetMs: 3_500,
    cooldownMs: 60_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  IMDb: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 300,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 2_000,
    cooldownMs: 60_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  TVmaze: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 500,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 2_500,
    cooldownMs: 30_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  AniList: Object.freeze({
    maxConcurrency: 1,
    minIntervalMs: 2_100,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 2_500,
    cooldownMs: 60_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  TMDB: Object.freeze({
    maxConcurrency: 3,
    minIntervalMs: 150,
    requestTimeoutMs: 2_000,
    sourceBudgetMs: 3_500,
    cooldownMs: 30_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  StashDB: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 300,
    requestTimeoutMs: 3_000,
    sourceBudgetMs: 4_000,
    cooldownMs: 30_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
  ThePornDB: Object.freeze({
    maxConcurrency: 2,
    minIntervalMs: 300,
    requestTimeoutMs: 3_000,
    sourceBudgetMs: 4_000,
    cooldownMs: 30_000,
    maxCooldownMs: 5 * 60_000,
    failureThreshold: 3,
  }),
})

export function getSourceRateLimitPolicy(sourceId: MovieSourceId): SourceRateLimitPolicy {
  const base = SOURCE_RATE_LIMIT_POLICIES[sourceId]
  const backgroundMinIntervalMs = getMovieSourceMeta(sourceId).backgroundMinIntervalMs
  return backgroundMinIntervalMs !== undefined
    ? { ...base, backgroundMinIntervalMs }
    : base
}

interface QueuedEntry {
  priority: ScrapePriority
  seq: number
  signal?: AbortSignal
  onAbort: () => void
  start: () => void
}

interface SourceBucket {
  running: number
  lastStartedAt: number
  blockedUntil: number
  timer?: ReturnType<typeof setTimeout>
  timerTargetAt?: number
  queue: QueuedEntry[]
}

export interface SourceRateLimiterPoolOptions {
  policies?: Partial<Record<MovieSourceId, Partial<SourceRateLimitPolicy>>>
  now?: () => number
}

export interface SourceRateLimiterPool {
  /** 获取某源当前策略 */
  getPolicy: (sourceId: MovieSourceId) => SourceRateLimitPolicy
  /** 某源此刻是否有空闲并发槽且无排队/间隔等待（供阶梯对冲判断是否可立即补发） */
  isIdle: (sourceId: MovieSourceId) => boolean
  /** 某源当前正在执行的任务数 */
  getRunningCount: (sourceId: MovieSourceId) => number
  /** 动态增加冷却/避让时间（如 AniList x-ratelimit-remaining=0 或 429） */
  penalize: (sourceId: MovieSourceId, untilMs: number) => void
  /** 将任务按优先级提交到该源独立限流桶 */
  schedule: <T>(
    sourceId: MovieSourceId,
    task: (signal?: AbortSignal) => Promise<T>,
    options?: { signal?: AbortSignal, priority?: ScrapePriority },
  ) => Promise<T>
  /** 清空所有排队计时器 */
  dispose: () => void
}

/**
 * 分源独立限流桶（Per-Source Token Bucket + 优先级队列）：
 * 不同源之间完全隔离并行，单源严格遵守并发上限与最小请求间隔，支持 P0 > P1 > P2 > P3 抢占。
 */
export function createSourceRateLimiterPool(
  options: SourceRateLimiterPoolOptions = {},
): SourceRateLimiterPool {
  const now = options.now ?? (() => Date.now())
  const buckets = new Map<MovieSourceId, SourceBucket>()
  let seqCounter = 0

  function getPolicy(sourceId: MovieSourceId): SourceRateLimitPolicy {
    const base = getSourceRateLimitPolicy(sourceId)
    const override = options.policies?.[sourceId]
    return override ? { ...base, ...override } : base
  }

  function getBucket(sourceId: MovieSourceId): SourceBucket {
    let bucket = buckets.get(sourceId)
    if (!bucket) {
      bucket = { running: 0, lastStartedAt: 0, blockedUntil: 0, queue: [] }
      buckets.set(sourceId, bucket)
    }
    return bucket
  }

  function nextAvailableDelay(
    sourceId: MovieSourceId,
    bucket: SourceBucket,
    priority: ScrapePriority = 0,
  ): number {
    const policy = getPolicy(sourceId)
    const current = now()
    const effectiveMinIntervalMs = priority >= 2 && policy.backgroundMinIntervalMs !== undefined
      ? Math.max(policy.minIntervalMs, policy.backgroundMinIntervalMs)
      : policy.minIntervalMs
    const intervalRemaining = bucket.lastStartedAt > 0
      ? Math.max(0, bucket.lastStartedAt + effectiveMinIntervalMs - current)
      : 0
    const penaltyRemaining = Math.max(0, bucket.blockedUntil - current)
    return Math.max(intervalRemaining, penaltyRemaining)
  }

  function pump(sourceId: MovieSourceId) {
    const bucket = buckets.get(sourceId)
    if (!bucket || !bucket.queue.length)
      return

    const policy = getPolicy(sourceId)
    if (bucket.running >= policy.maxConcurrency)
      return

    // 先按优先级（数值最小优先，同优先级 FIFO）排序，再以队首优先级计算等待间隔
    bucket.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
    while (bucket.queue.length && bucket.queue[0]!.signal?.aborted) {
      const stale = bucket.queue.shift()!
      stale.signal?.removeEventListener('abort', stale.onAbort)
    }
    const head = bucket.queue[0]
    if (!head)
      return

    const delay = nextAvailableDelay(sourceId, bucket, head.priority)
    if (delay > 0) {
      const targetAt = now() + delay
      if (bucket.timer && bucket.timerTargetAt !== undefined && bucket.timerTargetAt <= targetAt)
        return
      if (bucket.timer) {
        clearTimeout(bucket.timer)
        bucket.timer = undefined
      }
      bucket.timerTargetAt = targetAt
      bucket.timer = setTimeout(() => {
        bucket.timer = undefined
        bucket.timerTargetAt = undefined
        pump(sourceId)
      }, delay)
      return
    }

    if (bucket.timer) {
      clearTimeout(bucket.timer)
      bucket.timer = undefined
      bucket.timerTargetAt = undefined
    }

    const entry = bucket.queue.shift()
    if (!entry)
      return
    entry.signal?.removeEventListener('abort', entry.onAbort)
    if (entry.signal?.aborted) {
      pump(sourceId)
      return
    }

    bucket.running++
    bucket.lastStartedAt = now()
    entry.start()

    // 若还有并发槽且最小间隔为 0，继续推进
    if (bucket.running < policy.maxConcurrency && bucket.queue.length)
      pump(sourceId)
  }

  function isIdle(sourceId: MovieSourceId): boolean {
    const bucket = buckets.get(sourceId)
    const policy = getPolicy(sourceId)
    if (!bucket)
      return policy.maxConcurrency > 0
    return bucket.running < policy.maxConcurrency
      && bucket.queue.length === 0
      && nextAvailableDelay(sourceId, bucket) === 0
  }

  function getRunningCount(sourceId: MovieSourceId): number {
    return buckets.get(sourceId)?.running ?? 0
  }

  function penalize(sourceId: MovieSourceId, untilMs: number) {
    const bucket = getBucket(sourceId)
    bucket.blockedUntil = Math.max(bucket.blockedUntil, untilMs)
  }

  function schedule<T>(
    sourceId: MovieSourceId,
    task: (signal?: AbortSignal) => Promise<T>,
    scheduleOptions: { signal?: AbortSignal, priority?: ScrapePriority } = {},
  ): Promise<T> {
    const { signal, priority = 0 } = scheduleOptions
    if (signal?.aborted)
      return Promise.reject(signal.reason)

    const bucket = getBucket(sourceId)
    return new Promise<T>((resolve, reject) => {
      const entry: QueuedEntry = {
        priority,
        seq: ++seqCounter,
        signal,
        onAbort: () => {
          const index = bucket.queue.indexOf(entry)
          if (index !== -1)
            bucket.queue.splice(index, 1)
          reject(signal?.reason)
        },
        start: () => {
          let promise: Promise<T>
          try {
            promise = Promise.resolve(task(signal))
          }
          catch (error) {
            bucket.running = Math.max(0, bucket.running - 1)
            pump(sourceId)
            reject(error)
            return
          }
          promise.then(resolve, reject).finally(() => {
            bucket.running = Math.max(0, bucket.running - 1)
            pump(sourceId)
          })
        },
      }
      signal?.addEventListener('abort', entry.onAbort, { once: true })
      bucket.queue.push(entry)
      pump(sourceId)
    })
  }

  function dispose() {
    for (const bucket of buckets.values()) {
      if (bucket.timer) {
        clearTimeout(bucket.timer)
        bucket.timer = undefined
        bucket.timerTargetAt = undefined
      }
      for (const entry of bucket.queue)
        entry.signal?.removeEventListener('abort', entry.onAbort)
      bucket.queue.length = 0
    }
    buckets.clear()
  }

  return {
    getPolicy,
    isIdle,
    getRunningCount,
    penalize,
    schedule,
    dispose,
  }
}
