import type { MovieSourceId } from '../model/types.ts'
import type {
  FlowMemberId,
  FlowPolicyRegistry,
  MemberFlowPolicy,
  MemberFlowPolicyOverride,
} from './flowPolicy.ts'
import { DEFAULT_MOVIE_SOURCE_ORDER } from '../registry/index.ts'
import {
  createFlowPolicyRegistry,
  DEFAULT_MEMBER_FLOW_POLICIES,
  mergeMemberFlowPolicy,
} from './flowPolicy.ts'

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

function toLegacyPolicy(policy: MemberFlowPolicy): SourceRateLimitPolicy {
  return Object.freeze({
    maxConcurrency: policy.concurrency.max,
    minIntervalMs: policy.pacing.foregroundMinIntervalMs,
    backgroundMinIntervalMs: policy.pacing.backgroundMinIntervalMs,
    requestTimeoutMs: policy.timeout.requestBudgetMs,
    sourceBudgetMs: policy.timeout.requestBudgetMs,
    cooldownMs: policy.circuitBreaker.baseCooldownMs,
    maxCooldownMs: policy.circuitBreaker.maxCooldownMs,
    failureThreshold: policy.circuitBreaker.failureThreshold,
  })
}

function legacyOverrideToFlowOverride(override: Partial<SourceRateLimitPolicy>): MemberFlowPolicyOverride {
  return {
    ...(override.maxConcurrency !== undefined ? { concurrency: { max: override.maxConcurrency } } : {}),
    ...(override.minIntervalMs !== undefined || override.backgroundMinIntervalMs !== undefined
      ? {
          pacing: {
            ...(override.minIntervalMs !== undefined ? { foregroundMinIntervalMs: override.minIntervalMs } : {}),
            ...(override.backgroundMinIntervalMs !== undefined ? { backgroundMinIntervalMs: override.backgroundMinIntervalMs } : {}),
          },
        }
      : {}),
    ...(override.requestTimeoutMs !== undefined || override.sourceBudgetMs !== undefined
      ? {
          timeout: {
            ...(override.sourceBudgetMs !== undefined ? { queueBudgetMs: override.sourceBudgetMs } : {}),
            requestBudgetMs: override.requestTimeoutMs ?? override.sourceBudgetMs,
          },
        }
      : {}),
    ...(override.cooldownMs !== undefined || override.maxCooldownMs !== undefined || override.failureThreshold !== undefined
      ? {
          circuitBreaker: {
            ...(override.cooldownMs !== undefined ? { baseCooldownMs: override.cooldownMs } : {}),
            ...(override.maxCooldownMs !== undefined ? { maxCooldownMs: override.maxCooldownMs } : {}),
            ...(override.failureThreshold !== undefined ? { failureThreshold: override.failureThreshold } : {}),
          },
        }
      : {}),
  }
}

/**
 * 各数据源独立限流与熔断策略表（从 `DEFAULT_MEMBER_FLOW_POLICIES` 单一声明源派生）。
 */
export const SOURCE_RATE_LIMIT_POLICIES: Readonly<Record<MovieSourceId, SourceRateLimitPolicy>> = Object.freeze(
  Object.fromEntries(
    DEFAULT_MOVIE_SOURCE_ORDER.map(id => [id, toLegacyPolicy(DEFAULT_MEMBER_FLOW_POLICIES[id])] as const),
  ) as Record<MovieSourceId, SourceRateLimitPolicy>,
)

export function getSourceRateLimitPolicy(sourceId: MovieSourceId): SourceRateLimitPolicy {
  return SOURCE_RATE_LIMIT_POLICIES[sourceId]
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
  /** 统一声明式流控策略注册表（优先于局部覆写） */
  policyRegistry?: FlowPolicyRegistry
  /** 按成员 ID 覆盖声明式流控策略 */
  flowPolicies?: Partial<Record<FlowMemberId, MemberFlowPolicyOverride>>
  /** 兼容旧版源级扁平策略覆写 */
  policies?: Partial<Record<MovieSourceId, Partial<SourceRateLimitPolicy>>>
  now?: () => number
}

export interface SourceRateLimiterPool {
  /** 获取某成员当前兼容策略视图 */
  getPolicy: (sourceId: FlowMemberId) => SourceRateLimitPolicy
  /** 获取某成员完整声明式流控策略 */
  getFlowPolicy: <Id extends FlowMemberId>(memberId: Id) => MemberFlowPolicy<Id>
  /** 运行时覆盖单个成员的声明式策略 */
  setFlowPolicyOverride: <Id extends FlowMemberId>(memberId: Id, override: MemberFlowPolicyOverride) => MemberFlowPolicy<Id>
  /** 某源此刻是否有空闲并发槽且无排队/间隔等待（供阶梯对冲判断是否可立即补发） */
  isIdle: (sourceId: FlowMemberId) => boolean
  /** 某源当前正在执行的任务数 */
  getRunningCount: (sourceId: FlowMemberId) => number
  /** 某源下一次允许发包的时间戳（毫秒） */
  getNextReadyAt: (sourceId: FlowMemberId, priority?: ScrapePriority) => number
  /** 某源最近一次真正开始执行的时间戳（0 表示尚未执行或已重置） */
  getLastStartedAt: (sourceId: FlowMemberId) => number
  /** 动态增加冷却/避让时间（如 AniList x-ratelimit-remaining=0 或 429） */
  penalize: (sourceId: FlowMemberId, untilMs: number) => void
  /** 显式重置单个成员的间隔与惩罚状态（替代时钟偏移 hack） */
  resetSource: (sourceId: FlowMemberId) => void
  /** 将任务按优先级提交到该源独立限流桶 */
  schedule: <T>(
    sourceId: FlowMemberId,
    task: (signal?: AbortSignal) => Promise<T>,
    options?: { signal?: AbortSignal, priority?: ScrapePriority },
  ) => Promise<T>
  /** 清空所有排队计时器 */
  dispose: () => void
}

/**
 * 分源独立限流桶（Per-Member Concurrency + Pacing + Priority Queue）：
 * 不同成员之间完全隔离并行，单成员严格遵守声明式并发上限、前台保留槽与最小请求间隔，支持 P0 > P1 > P2 > P3 抢占。
 */
export function createSourceRateLimiterPool(
  options: SourceRateLimiterPoolOptions = {},
): SourceRateLimiterPool {
  const now = options.now ?? (() => Date.now())
  const registry = options.policyRegistry ?? createFlowPolicyRegistry(options.flowPolicies)
  const buckets = new Map<FlowMemberId, SourceBucket>()
  let seqCounter = 0

  function getFlowPolicy<Id extends FlowMemberId>(memberId: Id): MemberFlowPolicy<Id> {
    let policy = registry.get(memberId)
    if (options.policyRegistry && options.flowPolicies?.[memberId])
      policy = mergeMemberFlowPolicy(policy, options.flowPolicies[memberId])
    const legacyOverride = options.policies?.[memberId as MovieSourceId]
    if (legacyOverride)
      policy = mergeMemberFlowPolicy(policy, legacyOverrideToFlowOverride(legacyOverride))
    return policy
  }

  function getPolicy(sourceId: FlowMemberId): SourceRateLimitPolicy {
    return toLegacyPolicy(getFlowPolicy(sourceId))
  }

  function setFlowPolicyOverride<Id extends FlowMemberId>(
    memberId: Id,
    override: MemberFlowPolicyOverride,
  ): MemberFlowPolicy<Id> {
    const next = registry.setOverride(memberId, override)
    pump(memberId)
    return next
  }

  function getBucket(sourceId: FlowMemberId): SourceBucket {
    let bucket = buckets.get(sourceId)
    if (!bucket) {
      bucket = { running: 0, lastStartedAt: 0, blockedUntil: 0, queue: [] }
      buckets.set(sourceId, bucket)
    }
    return bucket
  }

  function nextAvailableDelay(
    sourceId: FlowMemberId,
    bucket: SourceBucket,
    priority: ScrapePriority = 0,
  ): number {
    const policy = getFlowPolicy(sourceId)
    const current = now()
    const effectiveMinIntervalMs = priority >= 2
      ? Math.max(policy.pacing.foregroundMinIntervalMs, policy.pacing.backgroundMinIntervalMs)
      : policy.pacing.foregroundMinIntervalMs
    const intervalRemaining = bucket.lastStartedAt > 0
      ? Math.max(0, bucket.lastStartedAt + effectiveMinIntervalMs - current)
      : 0
    const penaltyRemaining = Math.max(0, bucket.blockedUntil - current)
    return Math.max(intervalRemaining, penaltyRemaining)
  }

  function maxConcurrencyForPriority(policy: MemberFlowPolicy, priority: ScrapePriority): number {
    if (priority >= 2 && policy.concurrency.foregroundReserve !== undefined && policy.concurrency.foregroundReserve > 0)
      return Math.max(0, policy.concurrency.max - policy.concurrency.foregroundReserve)
    return policy.concurrency.max
  }

  function pump(sourceId: FlowMemberId) {
    const bucket = buckets.get(sourceId)
    if (!bucket || !bucket.queue.length)
      return

    const policy = getFlowPolicy(sourceId)
    if (bucket.running >= policy.concurrency.max)
      return

    bucket.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
    while (bucket.queue.length && bucket.queue[0]!.signal?.aborted) {
      const stale = bucket.queue.shift()!
      stale.signal?.removeEventListener('abort', stale.onAbort)
    }
    const head = bucket.queue[0]
    if (!head)
      return

    if (bucket.running >= maxConcurrencyForPriority(policy, head.priority))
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

    if (bucket.running < policy.concurrency.max && bucket.queue.length)
      pump(sourceId)
  }

  function isIdle(sourceId: FlowMemberId): boolean {
    const bucket = buckets.get(sourceId)
    const policy = getFlowPolicy(sourceId)
    if (!bucket)
      return policy.concurrency.max > 0
    return bucket.running < policy.concurrency.max
      && bucket.queue.length === 0
      && nextAvailableDelay(sourceId, bucket) === 0
  }

  function getRunningCount(sourceId: FlowMemberId): number {
    return buckets.get(sourceId)?.running ?? 0
  }

  function getNextReadyAt(sourceId: FlowMemberId, priority: ScrapePriority = 0): number {
    const current = now()
    const bucket = buckets.get(sourceId)
    if (!bucket)
      return current
    return current + nextAvailableDelay(sourceId, bucket, priority)
  }

  function getLastStartedAt(sourceId: FlowMemberId): number {
    return buckets.get(sourceId)?.lastStartedAt ?? 0
  }

  function penalize(sourceId: FlowMemberId, untilMs: number) {
    const bucket = getBucket(sourceId)
    bucket.blockedUntil = Math.max(bucket.blockedUntil, untilMs)
  }

  function resetSource(sourceId: FlowMemberId) {
    const bucket = buckets.get(sourceId)
    if (!bucket)
      return
    bucket.lastStartedAt = 0
    bucket.blockedUntil = 0
    if (bucket.timer) {
      clearTimeout(bucket.timer)
      bucket.timer = undefined
      bucket.timerTargetAt = undefined
    }
    if (bucket.queue.length)
      pump(sourceId)
  }

  function schedule<T>(
    sourceId: FlowMemberId,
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
          const finish = () => {
            bucket.running = Math.max(0, bucket.running - 1)
            pump(sourceId)
          }
          let promise: Promise<T>
          try {
            promise = Promise.resolve(task(signal))
          }
          catch (error) {
            finish()
            reject(error)
            return
          }
          promise.then(
            (value) => {
              finish()
              resolve(value)
            },
            (error) => {
              finish()
              reject(error)
            },
          )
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
    getFlowPolicy,
    setFlowPolicyOverride,
    isIdle,
    getRunningCount,
    getNextReadyAt,
    getLastStartedAt,
    penalize,
    resetSource,
    schedule,
    dispose,
  }
}
