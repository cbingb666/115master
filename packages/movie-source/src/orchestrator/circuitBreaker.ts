import type { MovieSourceId } from '../model/types.ts'
import type { SourceRateLimitPolicy } from './sourcePool.ts'
import { isScraperError } from '../model/errors.ts'
import { getMovieSourceMeta } from '../registry/index.ts'
import { SOURCE_RATE_LIMIT_POLICIES } from './sourcePool.ts'

export type CircuitState = 'closed' | 'open' | 'half_open'
export type SourceHealthStatus = 'healthy' | 'degraded' | 'cooldown'

export interface SourceHealthSnapshot {
  readonly id: MovieSourceId
  readonly state: CircuitState
  readonly health: SourceHealthStatus
  readonly cooldownUntil?: number
  readonly consecutiveFailures: number
  readonly ewmaLatencyMs?: number
}

interface BreakerEntry {
  state: CircuitState
  consecutiveFailures: number
  openCount: number
  cooldownUntil?: number
  probeInFlight: boolean
  ewmaLatencyMs?: number
  lastError?: unknown
}

export interface SourceCircuitBreakerOptions {
  policies?: Partial<Record<MovieSourceId, Partial<SourceRateLimitPolicy>>>
  now?: () => number
  degradedLatencyMs?: number
}

export interface SourceCircuitBreaker {
  /** 检查某源当前是否允许发起请求（open 冷却期内 0ms 返回 false；冷却到期转 half_open 仅放行 1 个探针） */
  canAttempt: (sourceId: MovieSourceId) => boolean
  /** 若源在冷却期内，返回剩余冷却截止时间戳 */
  getCooldownUntil: (sourceId: MovieSourceId) => number | undefined
  /** 返回最近一次触发熔断的错误对象（用于全部源失败时向 UI 呈现原因） */
  getLastError: (sourceId: MovieSourceId) => unknown
  /** 标记一次尝试开始（half_open 状态下锁定单探针） */
  beginAttempt: (sourceId: MovieSourceId) => void
  /** 记录请求成功并更新 EWMA 延迟，将 half_open/degraded 恢复为 closed */
  recordSuccess: (sourceId: MovieSourceId, elapsedMs?: number) => void
  /** 记录请求失败，按错误类型与连续失败次数决定是否立即熔断 */
  recordFailure: (sourceId: MovieSourceId, error: unknown) => void
  /** 查询单个源的健康快照 */
  getHealth: (sourceId: MovieSourceId) => SourceHealthSnapshot
  /** 查询全部源的健康快照 */
  getAllHealth: (sourceIds: readonly MovieSourceId[]) => SourceHealthSnapshot[]
  /** 重置单个或全部熔断器状态 */
  reset: (sourceId?: MovieSourceId) => void
}

function getHttpStatus(error: unknown): number | undefined {
  if (isScraperError(error))
    return error.httpStatus
  if (error && typeof error === 'object') {
    if ('httpStatus' in error && typeof error.httpStatus === 'number')
      return error.httpStatus
    if ('status' in error && typeof error.status === 'number')
      return error.status
  }
  return undefined
}

function getRetryAt(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'retryAt' in error && typeof error.retryAt === 'number')
    return error.retryAt
  return undefined
}

function isImmediateTripError(sourceId: MovieSourceId, error: unknown): boolean {
  if (isScraperError(error, 'challenge') || isScraperError(error, 'rate_limited'))
    return true
  if (error && typeof error === 'object' && 'kind' in error && error.kind === 'verification')
    return true
  const status = getHttpStatus(error)
  if (status !== undefined && getMovieSourceMeta(sourceId).tripOnHttpStatuses.includes(status))
    return true
  return false
}

function isNonFailureError(error: unknown): boolean {
  return isScraperError(error, 'not_found') || isScraperError(error, 'ambiguous')
}

/**
 * 源级半开熔断器（Circuit Breaker）：
 * - JavBus 撞 driver-verify（15min 冷却）、豆瓣撞 403/418/302（5–10min 指数冷却）、429 限流、连续 3 次网络/超时错自动熔断
 * - Open 冷却期内 0ms 跳过，绝不阻塞整条链路
 * - 冷却期满转 Half-Open，仅放行 1 个探针请求：成功恢复 Closed，失败 2× 指数拉长冷却
 */
export function createSourceCircuitBreaker(
  options: SourceCircuitBreakerOptions = {},
): SourceCircuitBreaker {
  const now = options.now ?? (() => Date.now())
  const degradedLatencyMs = options.degradedLatencyMs ?? 2_500
  const entries = new Map<MovieSourceId, BreakerEntry>()

  function getPolicy(sourceId: MovieSourceId): SourceRateLimitPolicy {
    const base = SOURCE_RATE_LIMIT_POLICIES[sourceId]
    const override = options.policies?.[sourceId]
    return override ? { ...base, ...override } : base
  }

  function getEntry(sourceId: MovieSourceId): BreakerEntry {
    let entry = entries.get(sourceId)
    if (!entry) {
      entry = { state: 'closed', consecutiveFailures: 0, openCount: 0, probeInFlight: false }
      entries.set(sourceId, entry)
    }
    return entry
  }

  function refreshState(entry: BreakerEntry, current: number) {
    if (entry.state === 'open' && entry.cooldownUntil !== undefined && current >= entry.cooldownUntil) {
      entry.state = 'half_open'
      entry.probeInFlight = false
    }
  }

  function canAttempt(sourceId: MovieSourceId): boolean {
    const entry = entries.get(sourceId)
    if (!entry)
      return true
    refreshState(entry, now())
    if (entry.state === 'closed')
      return true
    if (entry.state === 'half_open')
      return !entry.probeInFlight
    return false
  }

  function getCooldownUntil(sourceId: MovieSourceId): number | undefined {
    const entry = entries.get(sourceId)
    if (!entry)
      return undefined
    const current = now()
    refreshState(entry, current)
    return entry.state === 'open' ? entry.cooldownUntil : undefined
  }

  function getLastError(sourceId: MovieSourceId): unknown {
    return entries.get(sourceId)?.lastError
  }

  function beginAttempt(sourceId: MovieSourceId) {
    const entry = getEntry(sourceId)
    refreshState(entry, now())
    if (entry.state === 'half_open')
      entry.probeInFlight = true
  }

  function recordSuccess(sourceId: MovieSourceId, elapsedMs?: number) {
    const entry = getEntry(sourceId)
    entry.state = 'closed'
    entry.consecutiveFailures = 0
    entry.openCount = 0
    entry.cooldownUntil = undefined
    entry.probeInFlight = false
    entry.lastError = undefined
    if (elapsedMs !== undefined && Number.isFinite(elapsedMs) && elapsedMs >= 0) {
      entry.ewmaLatencyMs = entry.ewmaLatencyMs === undefined
        ? elapsedMs
        : Math.round(0.3 * elapsedMs + 0.7 * entry.ewmaLatencyMs)
    }
  }

  function tripOpen(sourceId: MovieSourceId, entry: BreakerEntry, error: unknown, current: number) {
    const policy = getPolicy(sourceId)
    entry.state = 'open'
    entry.openCount = Math.min(entry.openCount + 1, 6)
    entry.probeInFlight = false
    entry.lastError = error
    const backoff = Math.min(
      policy.maxCooldownMs,
      policy.cooldownMs * (2 ** (entry.openCount - 1)),
    )
    const explicitRetryAt = getRetryAt(error)
    const computedUntil = current + backoff
    entry.cooldownUntil = explicitRetryAt !== undefined && explicitRetryAt > current
      ? explicitRetryAt
      : computedUntil
  }

  function recordFailure(sourceId: MovieSourceId, error: unknown) {
    if (isNonFailureError(error)) {
      const entry = entries.get(sourceId)
      if (entry?.state === 'half_open') {
        entry.probeInFlight = false
        entry.state = 'closed'
        entry.consecutiveFailures = 0
        entry.openCount = 0
        entry.cooldownUntil = undefined
      }
      return
    }

    const current = now()
    const entry = getEntry(sourceId)
    const policy = getPolicy(sourceId)
    entry.probeInFlight = false
    entry.consecutiveFailures++
    entry.lastError = error

    if (entry.state === 'half_open' || isImmediateTripError(sourceId, error) || entry.consecutiveFailures >= policy.failureThreshold)
      tripOpen(sourceId, entry, error, current)
  }

  function getHealth(sourceId: MovieSourceId): SourceHealthSnapshot {
    const entry = entries.get(sourceId)
    if (!entry) {
      return {
        id: sourceId,
        state: 'closed',
        health: 'healthy',
        consecutiveFailures: 0,
      }
    }
    const current = now()
    refreshState(entry, current)
    const health: SourceHealthStatus = entry.state === 'open'
      ? 'cooldown'
      : (entry.state === 'half_open' || (entry.ewmaLatencyMs !== undefined && entry.ewmaLatencyMs > degradedLatencyMs))
          ? 'degraded'
          : 'healthy'
    return {
      id: sourceId,
      state: entry.state,
      health,
      cooldownUntil: entry.state === 'open' ? entry.cooldownUntil : undefined,
      consecutiveFailures: entry.consecutiveFailures,
      ewmaLatencyMs: entry.ewmaLatencyMs,
    }
  }

  function getAllHealth(sourceIds: readonly MovieSourceId[]): SourceHealthSnapshot[] {
    return sourceIds.map(getHealth)
  }

  function reset(sourceId?: MovieSourceId) {
    if (sourceId)
      entries.delete(sourceId)
    else
      entries.clear()
  }

  return {
    canAttempt,
    getCooldownUntil,
    getLastError,
    beginAttempt,
    recordSuccess,
    recordFailure,
    getHealth,
    getAllHealth,
    reset,
  }
}
