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

export type AdaptivePacingSignal = 'success' | 'latency_degraded' | 'rate_limited' | 'challenge'

export interface RecordOutcomeOptions {
  /** 真实网络耗时（毫秒，不含本地排队与本地节拍等待） */
  readonly elapsedMs?: number
  /** 发起本次请求时的优先级（用于选择基础间隔基线） */
  readonly priority?: ScrapePriority
  /** 本次请求是否拿到了非空结果（用于清零软限流让行计数） */
  readonly matched?: boolean
  /** 整个候选执行的真实墙钟耗时（含 `pacing.scope: 'http'` 的本地节拍等待），用于估算饱和源槽位占用 */
  readonly lookupElapsedMs?: number
}

export interface ScheduledTaskContext {
  /**
   * 当成员声明 `pacing.scope === 'http'` 时，对单次调度内的每次 HTTP 请求施加串行与最小间隔节拍；
   * `pacing.scope === 'lookup'` 时直接透传执行。
   */
  readonly paceHttp: <R>(task: (signal?: AbortSignal) => Promise<R>, signal?: AbortSignal) => Promise<R>
  /** 返回当前调度内因本地 HTTP 节拍等待累计的毫秒数（供编排器扣减，避免污染真实网络延迟）。 */
  readonly getLocalPacingDelayMs: () => number
}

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
  adaptiveIntervalMs?: number
  consecutiveSuccesses: number
  /** 软限流让行截止时间戳（到期后允许探测恢复） */
  yieldUntil: number
  /** 当前连续快速空结果计数 */
  yieldMissStreak: number
  /** 已触发的让行次数（用于指数退避） */
  yieldBackoffStreak: number
  /** 真实网络耗时 EWMA（用于估算饱和源的下一次可用槽位） */
  latencyEwmaMs: number
  /** 单次候选完整执行耗时 EWMA（含多跳 HTTP 的本地节拍等待） */
  lookupEwmaMs: number
  timer?: ReturnType<typeof setTimeout>
  timerTargetAt?: number
  httpTimers: Set<ReturnType<typeof setTimeout>>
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
  /** 某源当前是否处于软限流让行期（快速连续空结果后的临时退避） */
  isYielding: (sourceId: FlowMemberId) => boolean
  /** 估算新提交任务在该源真正开始执行的等待毫秒数（含队列深度、并发饱和与惩罚） */
  estimateWaitMs: (sourceId: FlowMemberId, priority?: ScrapePriority) => number
  /** 估算某源单次完整查询执行耗时（用于排队前判断是否来得及在硬超时内完成） */
  estimateLookupMs: (sourceId: FlowMemberId, priority?: ScrapePriority) => number
  /** 记录一次真实网络返回「空结果」的耗时，用于识别快速软限流并让行 */
  recordEmptyResult: (sourceId: FlowMemberId, elapsedMs: number) => void
  /** 某源当前正在执行的任务数 */
  getRunningCount: (sourceId: FlowMemberId) => number
  /** 某源下一次允许发包的时间戳（毫秒） */
  getNextReadyAt: (sourceId: FlowMemberId, priority?: ScrapePriority) => number
  /** 某源最近一次真正开始执行的时间戳（0 表示尚未执行或已重置） */
  getLastStartedAt: (sourceId: FlowMemberId) => number
  /** 获取某成员当前生效的最小发包间隔（含 AIMD 动态调整） */
  getEffectiveIntervalMs: (sourceId: FlowMemberId, priority?: ScrapePriority) => number
  /** 向声明式 AIMD 引擎反馈一次真实请求结果信号（未配置 adaptive 的成员静默忽略） */
  recordOutcome: (sourceId: FlowMemberId, signal: AdaptivePacingSignal, options?: RecordOutcomeOptions) => void
  /** 动态增加冷却/避让时间（如 AniList x-ratelimit-remaining=0 或 429） */
  penalize: (sourceId: FlowMemberId, untilMs: number) => void
  /** 显式重置单个成员的间隔、惩罚与 AIMD 动态状态（替代时钟偏移 hack） */
  resetSource: (sourceId: FlowMemberId) => void
  /** 将任务按优先级提交到该源独立限流桶 */
  schedule: <T>(
    sourceId: FlowMemberId,
    task: (signal?: AbortSignal, context?: ScheduledTaskContext) => Promise<T>,
    options?: { signal?: AbortSignal, priority?: ScrapePriority },
  ) => Promise<T>
  /** 对单次 HTTP 请求施加成员级并发与节拍约束（适用于 `pacing.scope: 'http'` 独立通道） */
  scheduleHttp: <T>(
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
      bucket = {
        running: 0,
        lastStartedAt: 0,
        blockedUntil: 0,
        consecutiveSuccesses: 0,
        yieldUntil: 0,
        yieldMissStreak: 0,
        yieldBackoffStreak: 0,
        latencyEwmaMs: 0,
        lookupEwmaMs: 0,
        httpTimers: new Set(),
        queue: [],
      }
      buckets.set(sourceId, bucket)
    }
    return bucket
  }

  function getBaseIntervalMs(policy: MemberFlowPolicy, priority: ScrapePriority = 0): number {
    return priority >= 2
      ? Math.max(policy.pacing.foregroundMinIntervalMs, policy.pacing.backgroundMinIntervalMs)
      : policy.pacing.foregroundMinIntervalMs
  }

  function getEffectiveIntervalMs(sourceId: FlowMemberId, priority: ScrapePriority = 0): number {
    const policy = getFlowPolicy(sourceId)
    const base = getBaseIntervalMs(policy, priority)
    const adaptive = policy.pacing.adaptive
    if (!adaptive)
      return base
    const dynamic = buckets.get(sourceId)?.adaptiveIntervalMs
    if (dynamic === undefined)
      return base
    return Math.max(base, Math.min(adaptive.maxIntervalMs, dynamic))
  }

  function nextAvailableDelay(
    sourceId: FlowMemberId,
    bucket: SourceBucket,
    priority: ScrapePriority = 0,
  ): number {
    const current = now()
    const effectiveMinIntervalMs = getEffectiveIntervalMs(sourceId, priority)
    const intervalRemaining = bucket.lastStartedAt > 0
      ? Math.max(0, bucket.lastStartedAt + effectiveMinIntervalMs - current)
      : 0
    const penaltyRemaining = Math.max(0, bucket.blockedUntil - current)
    return Math.max(intervalRemaining, penaltyRemaining)
  }

  function waitHttpDelay(bucket: SourceBucket, delayMs: number, signal?: AbortSignal): Promise<void> {
    if (delayMs <= 0)
      return Promise.resolve()
    if (signal?.aborted)
      return Promise.reject(signal.reason)
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = () => {
        if (timer !== undefined) {
          clearTimeout(timer)
          bucket.httpTimers.delete(timer)
        }
        reject(signal?.reason)
      }
      timer = setTimeout(() => {
        if (timer !== undefined)
          bucket.httpTimers.delete(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, delayMs)
      bucket.httpTimers.add(timer)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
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
      && !isYielding(sourceId)
      && nextAvailableDelay(sourceId, bucket) === 0
  }

  function isYielding(sourceId: FlowMemberId): boolean {
    const bucket = buckets.get(sourceId)
    return Boolean(bucket && bucket.yieldUntil > now())
  }

  function computeYieldCooldownMs(
    config: NonNullable<MemberFlowPolicy['yieldBackoff']>,
    streak: number,
  ): number {
    const exponent = Math.max(0, Math.min(4, streak - 1))
    return Math.max(1, Math.min(config.maxCooldownMs, Math.round(config.cooldownMs * (2 ** exponent))))
  }

  function clearYield(bucket: SourceBucket) {
    bucket.yieldUntil = 0
    bucket.yieldMissStreak = 0
    bucket.yieldBackoffStreak = 0
  }

  function recordEmptyResult(sourceId: FlowMemberId, elapsedMs: number) {
    const config = getFlowPolicy(sourceId).yieldBackoff
    if (!config)
      return
    const bucket = getBucket(sourceId)
    const current = now()
    if (!Number.isFinite(elapsedMs) || elapsedMs > config.maxElapsedMs) {
      bucket.yieldMissStreak = 0
      return
    }
    // 让行冷却到期后的首次探测若仍是快速空结果，立即按指数退避再次让行，避免反复消耗冷却周期
    if (bucket.yieldUntil > 0 && current >= bucket.yieldUntil) {
      bucket.yieldMissStreak = 0
      bucket.yieldBackoffStreak += 1
      bucket.yieldUntil = current + computeYieldCooldownMs(config, bucket.yieldBackoffStreak)
      return
    }
    bucket.yieldMissStreak += 1
    if (bucket.yieldMissStreak < Math.max(1, Math.floor(config.threshold)))
      return
    bucket.yieldMissStreak = 0
    bucket.yieldBackoffStreak += 1
    bucket.yieldUntil = current + computeYieldCooldownMs(config, bucket.yieldBackoffStreak)
  }

  /** 单次查询耗时估算：优先使用观测到的 lookup 墙钟 EWMA，无观测时按声明式策略保守回退 */
  function estimateLookupMs(sourceId: FlowMemberId, priority: ScrapePriority = 0): number {
    const bucket = buckets.get(sourceId)
    const policy = getFlowPolicy(sourceId)
    if (bucket && bucket.lookupEwmaMs > 0)
      return Math.max(1, Math.round(bucket.lookupEwmaMs))
    const interval = getEffectiveIntervalMs(sourceId, priority)
    return policy.pacing.scope === 'http'
      ? Math.max(1_000, interval * 2 + 400)
      : Math.max(400, interval)
  }

  /**
   * 估算此刻提交一个任务时，真正开始执行前需要等待的毫秒数：
   * 并发槽饱和时，前面既有正在执行的查询余量，也有队列中每个等待者各自的查询生命周期；
   * 与「最小发包间隔剩余」「惩罚剩余」「已有排队条目 × 间隔」取最大值，避免只看节拍低估整段多跳查询排队。
   */
  function estimateWaitMs(sourceId: FlowMemberId, priority: ScrapePriority = 0): number {
    const bucket = buckets.get(sourceId)
    if (!bucket)
      return 0
    const current = now()
    const policy = getFlowPolicy(sourceId)
    const interval = getEffectiveIntervalMs(sourceId, priority)
    const penaltyRemaining = Math.max(0, bucket.blockedUntil - current)
    const intervalRemaining = bucket.lastStartedAt > 0
      ? Math.max(0, bucket.lastStartedAt + interval - current)
      : 0
    let delay = Math.max(penaltyRemaining, intervalRemaining)
    if (bucket.queue.length > 0)
      delay += bucket.queue.length * interval
    const maxConcurrency = Math.max(1, maxConcurrencyForPriority(policy, priority))
    if (bucket.running >= maxConcurrency) {
      const lookupEstimate = estimateLookupMs(sourceId, priority)
      const wavesAhead = Math.ceil((bucket.queue.length + 1) / maxConcurrency)
      delay = Math.max(delay, wavesAhead * lookupEstimate)
    }
    else if (bucket.queue.length > 0) {
      // 仍有空槽但队列非空通常只是节拍等待窗口，按节拍间距累计即可
      delay += Math.ceil(bucket.queue.length / maxConcurrency) * estimateLookupMs(sourceId, priority)
    }
    return Math.max(0, Math.round(delay))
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

  function recordOutcome(
    sourceId: FlowMemberId,
    signal: AdaptivePacingSignal,
    outcomeOptions: RecordOutcomeOptions = {},
  ) {
    const policy = getFlowPolicy(sourceId)
    const adaptive = policy.pacing.adaptive
    const bucket = getBucket(sourceId)
    const elapsedMs = outcomeOptions.elapsedMs
    if (elapsedMs !== undefined && Number.isFinite(elapsedMs) && elapsedMs >= 0) {
      bucket.latencyEwmaMs = bucket.latencyEwmaMs > 0
        ? Math.max(1, Math.round(bucket.latencyEwmaMs * 0.7 + elapsedMs * 0.3))
        : Math.max(1, Math.round(elapsedMs))
    }
    const lookupElapsedMs = outcomeOptions.lookupElapsedMs ?? elapsedMs
    if (lookupElapsedMs !== undefined && Number.isFinite(lookupElapsedMs) && lookupElapsedMs >= 0) {
      bucket.lookupEwmaMs = bucket.lookupEwmaMs > 0
        ? Math.max(1, Math.round(bucket.lookupEwmaMs * 0.7 + lookupElapsedMs * 0.3))
        : Math.max(1, Math.round(lookupElapsedMs))
    }
    // 仅真实拿到非空结果才说明源并非软限流，清零让行状态；HTTP 200 但空结果不重置
    if (outcomeOptions.matched === true)
      clearYield(bucket)
    if (!adaptive)
      return

    const priority = outcomeOptions.priority ?? 0
    const effectiveSignal: AdaptivePacingSignal = signal === 'success'
      && outcomeOptions.elapsedMs !== undefined
      && Number.isFinite(outcomeOptions.elapsedMs)
      && outcomeOptions.elapsedMs > policy.circuitBreaker.degradedLatencyMs
      ? 'latency_degraded'
      : signal

    if (effectiveSignal === 'success') {
      if (bucket.adaptiveIntervalMs === undefined) {
        bucket.consecutiveSuccesses = 0
        return
      }
      bucket.consecutiveSuccesses += 1
      const threshold = Math.max(1, Math.floor(adaptive.recoverAfterSuccesses))
      if (bucket.consecutiveSuccesses < threshold)
        return
      bucket.consecutiveSuccesses = 0
      const floorMs = Math.max(0, policy.pacing.foregroundMinIntervalMs)
      const ratio = Math.min(1, Math.max(0, adaptive.recoverStepRatio))
      const step = Math.max(1, Math.round(bucket.adaptiveIntervalMs * ratio))
      const next = bucket.adaptiveIntervalMs - step
      bucket.adaptiveIntervalMs = next <= floorMs ? undefined : next
      pump(sourceId)
      return
    }

    // 乘性减（Multiplicative Decrease）：拉长动态间隔并重置成功连击
    bucket.consecutiveSuccesses = 0
    const base = getBaseIntervalMs(policy, priority)
    const maxIntervalMs = Math.max(base, adaptive.maxIntervalMs)
    const factor = adaptive.backoffFactor > 1 ? adaptive.backoffFactor : 1
    const current = Math.max(bucket.adaptiveIntervalMs ?? 0, base)
    const seed = current > 0 ? current : Math.min(maxIntervalMs, Math.max(50, policy.pacing.backgroundMinIntervalMs || 100))
    bucket.adaptiveIntervalMs = Math.min(maxIntervalMs, Math.round(seed * factor))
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
    bucket.adaptiveIntervalMs = undefined
    bucket.consecutiveSuccesses = 0
    bucket.latencyEwmaMs = 0
    bucket.lookupEwmaMs = 0
    clearYield(bucket)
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
    task: (signal?: AbortSignal, context?: ScheduledTaskContext) => Promise<T>,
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

          let httpChain: Promise<void> = Promise.resolve()
          let isFirstHttp = true
          let localPacingDelayMs = 0

          const taskContext: ScheduledTaskContext = {
            getLocalPacingDelayMs: () => localPacingDelayMs,
            paceHttp: <R>(httpTask: (activeSignal?: AbortSignal) => Promise<R>, httpSignal?: AbortSignal): Promise<R> => {
              const effectiveSignal = httpSignal ?? signal
              if (getFlowPolicy(sourceId).pacing.scope !== 'http')
                return Promise.resolve(httpTask(effectiveSignal))

              const run = async (): Promise<R> => {
                if (effectiveSignal?.aborted)
                  throw effectiveSignal.reason
                if (isFirstHttp) {
                  isFirstHttp = false
                  const penalty = Math.max(0, bucket.blockedUntil - now())
                  if (penalty > 0) {
                    const waitStart = now()
                    await waitHttpDelay(bucket, penalty, effectiveSignal)
                    localPacingDelayMs += Math.max(0, now() - waitStart)
                  }
                }
                else {
                  let delay = nextAvailableDelay(sourceId, bucket, priority)
                  while (delay > 0) {
                    const waitStart = now()
                    await waitHttpDelay(bucket, delay, effectiveSignal)
                    localPacingDelayMs += Math.max(0, now() - waitStart)
                    delay = nextAvailableDelay(sourceId, bucket, priority)
                  }
                }
                if (effectiveSignal?.aborted)
                  throw effectiveSignal.reason
                bucket.lastStartedAt = now()
                return httpTask(effectiveSignal)
              }

              const resultPromise = httpChain.then(run, run)
              httpChain = resultPromise.then(() => undefined, () => undefined)
              return resultPromise
            },
          }

          let promise: Promise<T>
          try {
            promise = Promise.resolve(task(signal, taskContext))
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

  function scheduleHttp<T>(
    sourceId: FlowMemberId,
    task: (signal?: AbortSignal) => Promise<T>,
    scheduleOptions: { signal?: AbortSignal, priority?: ScrapePriority } = {},
  ): Promise<T> {
    return schedule(
      sourceId,
      (activeSignal, context) => context ? context.paceHttp(task, activeSignal) : task(activeSignal),
      scheduleOptions,
    )
  }

  function dispose() {
    for (const bucket of buckets.values()) {
      if (bucket.timer) {
        clearTimeout(bucket.timer)
        bucket.timer = undefined
        bucket.timerTargetAt = undefined
      }
      for (const timer of bucket.httpTimers)
        clearTimeout(timer)
      bucket.httpTimers.clear()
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
    isYielding,
    estimateWaitMs,
    estimateLookupMs,
    recordEmptyResult,
    getRunningCount,
    getNextReadyAt,
    getLastStartedAt,
    getEffectiveIntervalMs,
    recordOutcome,
    penalize,
    resetSource,
    schedule,
    scheduleHttp,
    dispose,
  }
}
