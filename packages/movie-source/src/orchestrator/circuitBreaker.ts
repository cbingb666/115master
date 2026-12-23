import type { MovieSourceId } from '../model/types.ts'
import type {
  FlowIsolationGroup,
  FlowMemberId,
  FlowPolicyRegistry,
  MemberFlowPolicy,
  MemberFlowPolicyOverride,
} from './flowPolicy.ts'
import type { SourceRateLimitPolicy } from './sourcePool.ts'
import { isScraperError } from '../model/errors.ts'
import { createFlowPolicyRegistry, mergeMemberFlowPolicy } from './flowPolicy.ts'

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
  /** 统一声明式流控策略注册表 */
  policyRegistry?: FlowPolicyRegistry
  /** 按成员 ID 覆盖声明式流控策略 */
  flowPolicies?: Partial<Record<FlowMemberId, MemberFlowPolicyOverride>>
  /** 兼容旧版源级扁平策略覆写 */
  policies?: Partial<Record<MovieSourceId, Partial<SourceRateLimitPolicy>>>
  now?: () => number
  random?: () => number
  degradedLatencyMs?: number
}

export interface SourceCircuitBreaker {
  /** 检查某成员所属隔离域当前是否允许发起请求（open 冷却期内 0ms 返回 false；冷却到期转 half_open 仅放行 1 个探针） */
  canAttempt: (sourceId: FlowMemberId) => boolean
  /** 若所属隔离域在冷却期内，返回剩余冷却截止时间戳 */
  getCooldownUntil: (sourceId: FlowMemberId) => number | undefined
  /** 返回最近一次触发熔断的错误对象（用于全部源失败时向 UI 呈现原因） */
  getLastError: (sourceId: FlowMemberId) => unknown
  /** 标记一次尝试开始（half_open 状态下锁定单探针） */
  beginAttempt: (sourceId: FlowMemberId) => void
  /** 记录请求成功并更新 EWMA 延迟，将 half_open/degraded 恢复为 closed */
  recordSuccess: (sourceId: FlowMemberId, elapsedMs?: number) => void
  /** 记录请求失败，按错误类型与连续失败次数决定是否立即熔断 */
  recordFailure: (sourceId: FlowMemberId, error: unknown) => void
  /** 查询单个源的健康快照 */
  getHealth: (sourceId: MovieSourceId) => SourceHealthSnapshot
  /** 查询全部源的健康快照 */
  getAllHealth: (sourceIds: readonly MovieSourceId[]) => SourceHealthSnapshot[]
  /** 重置单个成员（及其隔离域）或全部熔断器状态 */
  reset: (sourceId?: FlowMemberId) => void
}

function getHttpStatus(error: unknown): number | undefined {
  if (isScraperError(error))
    return error.httpStatus
  if (error && typeof error === 'object') {
    if ('httpStatus' in error && typeof error.httpStatus === 'number')
      return error.httpStatus
    if ('statusCode' in error && typeof error.statusCode === 'number')
      return error.statusCode
    if ('status' in error && typeof error.status === 'number')
      return error.status
  }
  return undefined
}

function getErrorCode(error: unknown): number | string | undefined {
  if (error && typeof error === 'object') {
    if ('code' in error && (typeof error.code === 'number' || typeof error.code === 'string'))
      return error.code
    if ('errNo' in error && (typeof error.errNo === 'number' || typeof error.errNo === 'string'))
      return error.errNo
  }
  return undefined
}

function getRetryAt(error: unknown, current: number): number | undefined {
  if (error && typeof error === 'object') {
    if ('retryAt' in error && typeof error.retryAt === 'number' && Number.isFinite(error.retryAt))
      return error.retryAt
    if ('retryAfterMs' in error && typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0)
      return current + error.retryAfterMs
  }
  return undefined
}

function isImmediateTripError(policy: MemberFlowPolicy, error: unknown): boolean {
  if (isScraperError(error, 'challenge') || isScraperError(error, 'rate_limited'))
    return true
  if (error && typeof error === 'object' && 'kind' in error && error.kind === 'verification')
    return true

  const status = getHttpStatus(error)
  if (status !== undefined) {
    if (policy.errorSignals.rateLimitStatuses.includes(status))
      return true
    if (policy.errorSignals.challengeStatuses?.includes(status))
      return true
  }

  const code = getErrorCode(error)
  if (code !== undefined) {
    if (policy.errorSignals.rateLimitCodes?.includes(code))
      return true
    if (policy.errorSignals.challengeCodes?.includes(code))
      return true
  }
  return false
}

function isNonFailureError(error: unknown): boolean {
  return isScraperError(error, 'not_found') || isScraperError(error, 'ambiguous')
}

function legacyOverrideToFlowOverride(override: Partial<SourceRateLimitPolicy>): MemberFlowPolicyOverride {
  return {
    circuitBreaker: {
      ...(override.cooldownMs !== undefined ? { baseCooldownMs: override.cooldownMs } : {}),
      ...(override.maxCooldownMs !== undefined ? { maxCooldownMs: override.maxCooldownMs } : {}),
      ...(override.failureThreshold !== undefined ? { failureThreshold: override.failureThreshold } : {}),
    },
  }
}

/**
 * 隔离域级半开熔断器（Circuit Breaker）：
 * - 按 `MemberFlowPolicy.isolationGroup` 隔离冷却态（如 `drive115:playback` 与 `drive115:background` 绝不互扰）
 * - `queue_timeout` 本地排队超时严禁计入源失败或触发熔断
 * - `explicitRetryAt` 按声明的 `retryAfterClampMs` 夹紧并叠加正向抖动
 */
export function createSourceCircuitBreaker(
  options: SourceCircuitBreakerOptions = {},
): SourceCircuitBreaker {
  const now = options.now ?? (() => Date.now())
  const random = options.random ?? (() => Math.random())
  const registry = options.policyRegistry ?? createFlowPolicyRegistry(options.flowPolicies)
  const entries = new Map<FlowIsolationGroup, BreakerEntry>()

  function getFlowPolicy(memberId: FlowMemberId): MemberFlowPolicy {
    let policy = registry.get(memberId)
    if (options.policyRegistry && options.flowPolicies?.[memberId])
      policy = mergeMemberFlowPolicy(policy, options.flowPolicies[memberId])
    const legacyOverride = options.policies?.[memberId as MovieSourceId]
    if (legacyOverride)
      policy = mergeMemberFlowPolicy(policy, legacyOverrideToFlowOverride(legacyOverride))
    return policy
  }

  function getIsolationGroup(memberId: FlowMemberId): FlowIsolationGroup {
    return getFlowPolicy(memberId).isolationGroup
  }

  function getEntry(group: FlowIsolationGroup): BreakerEntry {
    let entry = entries.get(group)
    if (!entry) {
      entry = { state: 'closed', consecutiveFailures: 0, openCount: 0, probeInFlight: false }
      entries.set(group, entry)
    }
    return entry
  }

  function refreshState(entry: BreakerEntry, current: number) {
    if (entry.state === 'open' && entry.cooldownUntil !== undefined && current >= entry.cooldownUntil) {
      entry.state = 'half_open'
      entry.probeInFlight = false
    }
  }

  function canAttempt(sourceId: FlowMemberId): boolean {
    const entry = entries.get(getIsolationGroup(sourceId))
    if (!entry)
      return true
    refreshState(entry, now())
    if (entry.state === 'closed')
      return true
    if (entry.state === 'half_open')
      return !entry.probeInFlight
    return false
  }

  function getCooldownUntil(sourceId: FlowMemberId): number | undefined {
    const entry = entries.get(getIsolationGroup(sourceId))
    if (!entry)
      return undefined
    const current = now()
    refreshState(entry, current)
    return entry.state === 'open' ? entry.cooldownUntil : undefined
  }

  function getLastError(sourceId: FlowMemberId): unknown {
    return entries.get(getIsolationGroup(sourceId))?.lastError
  }

  function beginAttempt(sourceId: FlowMemberId) {
    const entry = getEntry(getIsolationGroup(sourceId))
    refreshState(entry, now())
    if (entry.state === 'half_open')
      entry.probeInFlight = true
  }

  function recordSuccess(sourceId: FlowMemberId, elapsedMs?: number) {
    const entry = getEntry(getIsolationGroup(sourceId))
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

  function clampRetryAfterMs(policy: MemberFlowPolicy, rawDelayMs: number): number {
    const [minClamp, maxClamp] = policy.circuitBreaker.retryAfterClampMs
    const clamped = Math.min(maxClamp, Math.max(minClamp, Math.round(rawDelayMs)))
    const ratio = Math.max(0, policy.circuitBreaker.jitterRatio)
    if (ratio <= 0)
      return clamped
    const jitter = Math.round(clamped * ratio * Math.min(1, Math.max(0, random())))
    return Math.min(maxClamp, clamped + jitter)
  }

  function tripOpen(policy: MemberFlowPolicy, entry: BreakerEntry, error: unknown, current: number) {
    entry.state = 'open'
    entry.openCount = Math.min(entry.openCount + 1, 6)
    entry.probeInFlight = false
    entry.lastError = error
    const backoff = Math.min(
      policy.circuitBreaker.maxCooldownMs,
      policy.circuitBreaker.baseCooldownMs * (2 ** (entry.openCount - 1)),
    )
    const explicitRetryAt = getRetryAt(error, current)
    if (explicitRetryAt !== undefined && explicitRetryAt > current) {
      entry.cooldownUntil = current + clampRetryAfterMs(policy, explicitRetryAt - current)
    }
    else {
      entry.cooldownUntil = current + backoff
    }
  }

  function recordFailure(sourceId: FlowMemberId, error: unknown) {
    if (isScraperError(error, 'queue_timeout')) {
      const entry = entries.get(getIsolationGroup(sourceId))
      if (entry)
        entry.probeInFlight = false
      return
    }

    const policy = getFlowPolicy(sourceId)
    const group = policy.isolationGroup

    if (isNonFailureError(error)) {
      const entry = entries.get(group)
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
    const entry = getEntry(group)
    entry.probeInFlight = false
    entry.consecutiveFailures++
    entry.lastError = error

    if (
      entry.state === 'half_open'
      || isImmediateTripError(policy, error)
      || entry.consecutiveFailures >= policy.circuitBreaker.failureThreshold
    ) {
      tripOpen(policy, entry, error, current)
    }
  }

  function getHealth(sourceId: MovieSourceId): SourceHealthSnapshot {
    const policy = getFlowPolicy(sourceId)
    const entry = entries.get(policy.isolationGroup)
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
    const degradedLatencyMs = options.degradedLatencyMs ?? policy.circuitBreaker.degradedLatencyMs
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

  function reset(sourceId?: FlowMemberId) {
    if (sourceId)
      entries.delete(getIsolationGroup(sourceId))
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
