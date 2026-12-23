import type { MovieSourceId } from '../model/types.ts'
import type { SourceCircuitBreaker } from './circuitBreaker.ts'
import type { MemberFlowPolicy } from './flowPolicy.ts'
import type { AdaptivePacingSignal, ScheduledTaskContext, ScrapePriority, SourceRateLimiterPool } from './sourcePool.ts'
import { isScraperError, ScraperError } from '../model/errors.ts'
import { createSourceCircuitBreaker } from './circuitBreaker.ts'
import { createSourceRateLimiterPool } from './sourcePool.ts'

export const DEFAULT_HARD_DEADLINE_MS = 5_000
export const DEFAULT_HEDGE_DELAY_MS = 1_000
export const MIN_HEDGE_REMAINING_MS = 1_500

export interface HedgedCandidateRunMeta {
  readonly requestBudgetMs: number
  /** 当成员声明 `pacing.scope === 'http'` 时，对内部每次 HTTP 请求施加串行与节拍 */
  readonly paceHttp?: ScheduledTaskContext['paceHttp']
}

export interface HedgedCandidateCacheResult<T> {
  readonly hit: boolean
  readonly value?: T
}

export interface HedgedCandidate<T> {
  readonly id: MovieSourceId
  readonly readCache?: () => Promise<HedgedCandidateCacheResult<T>>
  readonly run: (signal: AbortSignal, meta?: HedgedCandidateRunMeta) => Promise<T | undefined>
}

export interface HedgedRunOptions<T> {
  candidates: readonly HedgedCandidate<T>[]
  signal: AbortSignal
  /** 单条硬超时上限（毫秒），默认 5000ms */
  hardDeadlineMs?: number
  /** 阶梯对冲延迟（毫秒），默认 1000ms（800–1200ms 区间） */
  hedgeDelayMs?: number
  /** 任务优先级（P0=0 最高） */
  priority?: ScrapePriority
  /** 判定结果是否有效（满足即可胜出并取消对冲备路） */
  isAccepted?: (value: T | undefined, sourceId: MovieSourceId) => boolean
  /** 源级独立限流桶 */
  rateLimiter?: SourceRateLimiterPool
  /** 源级半开熔断器 */
  circuitBreaker?: SourceCircuitBreaker
  /** 当某源发生异常时的回调（用于记录首个失败原因） */
  onCandidateError?: (sourceId: MovieSourceId, error: unknown) => void
  /** 暂停感知时钟（传入时用于暂停期间冻结超时计时） */
  clock?: { now: () => number, within: <R>(deadline: number, signal: AbortSignal, run: (signal: AbortSignal) => Promise<R>) => Promise<R> }
  /** 时间函数（便于虚拟时钟测试） */
  now?: () => number
}

export interface HedgedRunResult<T> {
  value?: T
  sourceId?: MovieSourceId
  /** 所有候选源中未达到 accepted 但已有基础结果的降级值 */
  fallback?: { value: T, sourceId: MovieSourceId }
  /** 首个候选失败记录 */
  firstError?: { sourceId: MovieSourceId, error: unknown }
  /** 是否因全部候选处于冷却态被跳过 */
  allSkippedCooldown: boolean
  /** 是否触达单条硬超时 */
  timedOut: boolean
  /** 是否存在本地排队超时（不触发源级熔断） */
  queueTimedOut: boolean
  /** 全源进入冷却时首个被跳过的候选源信息（用于区分陈旧超时与当前冷却原因） */
  cooldown?: { sourceId: MovieSourceId, error?: unknown }
  /** 端到端耗时（毫秒） */
  elapsedMs: number
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted)
    return true
  return error instanceof DOMException && error.name === 'AbortError'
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

function classifyAdaptiveErrorSignal(
  policy: MemberFlowPolicy,
  error: unknown,
  elapsedMs: number,
  requestTimedOut: boolean,
): AdaptivePacingSignal | undefined {
  if (isScraperError(error, 'not_found') || isScraperError(error, 'ambiguous') || isScraperError(error, 'queue_timeout'))
    return undefined
  if (isScraperError(error, 'rate_limited'))
    return 'rate_limited'
  if (isScraperError(error, 'challenge'))
    return 'challenge'
  if (error && typeof error === 'object' && 'kind' in error && error.kind === 'verification')
    return 'challenge'

  const status = getHttpStatus(error)
  if (status !== undefined) {
    if (policy.errorSignals.rateLimitStatuses.includes(status))
      return 'rate_limited'
    if (policy.errorSignals.challengeStatuses?.includes(status))
      return 'challenge'
  }

  const code = getErrorCode(error)
  if (code !== undefined) {
    if (policy.errorSignals.rateLimitCodes?.includes(code))
      return 'rate_limited'
    if (policy.errorSignals.challengeCodes?.includes(code))
      return 'challenge'
  }

  if (requestTimedOut || (error instanceof DOMException && error.name === 'TimeoutError') || elapsedMs > policy.circuitBreaker.degradedLatencyMs)
    return 'latency_degraded'

  return undefined
}

/**
 * 阶梯对冲 + 缓存前置旁路 + 分源独立限流 + 源级半开熔断 + 硬超时编排器：
 * - 本地正/负缓存命中在进限流桶与熔断检查前 0ms 返回，不占槽、不改 lastStartedAt、不受 Open 态阻断
 * - 本地排队预算（queueBudgetMs）与真实发包预算（requestBudgetMs）严格分离；排队超时归类 queue_timeout，不触发熔断与延迟污染
 * - 熔断 Open 源 0ms 跳过
 * - 首源长尾超过 hedgeDelayMs 且剩余预算充裕、次源桶空闲时并行补发次源，胜出即取消另一路
 */
export async function runHedgedCandidates<T>(
  options: HedgedRunOptions<T>,
): Promise<HedgedRunResult<T>> {
  const {
    candidates,
    signal,
    hardDeadlineMs = DEFAULT_HARD_DEADLINE_MS,
    hedgeDelayMs = DEFAULT_HEDGE_DELAY_MS,
    priority = 0,
    isAccepted = (value: T | undefined) => value !== undefined,
    rateLimiter = createSourceRateLimiterPool(),
    circuitBreaker = createSourceCircuitBreaker(),
    onCandidateError,
    clock,
    now = clock ? () => clock.now() : () => Date.now(),
  } = options

  const startedAt = now()
  let fallback: { value: T, sourceId: MovieSourceId } | undefined

  /** 阶段 0（R5）：缓存前置查询——在进限流桶与熔断检查之前直接旁路命中正/负缓存 */
  const uncachedCandidates: HedgedCandidate<T>[] = []
  for (const candidate of candidates) {
    if (signal.aborted)
      throw signal.reason
    const flowPolicy = rateLimiter.getFlowPolicy(candidate.id)
    if (candidate.readCache && flowPolicy.cache.bypassLimiterOnHit) {
      const cached = await candidate.readCache()
      if (signal.aborted)
        throw signal.reason
      if (cached.hit) {
        if (isAccepted(cached.value, candidate.id)) {
          return {
            value: cached.value,
            sourceId: candidate.id,
            allSkippedCooldown: false,
            timedOut: false,
            queueTimedOut: false,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        if (cached.value !== undefined && !fallback)
          fallback = { value: cached.value, sourceId: candidate.id }
        continue
      }
    }
    uncachedCandidates.push(candidate)
  }

  if (!uncachedCandidates.length) {
    return {
      value: fallback?.value,
      sourceId: fallback?.sourceId,
      fallback,
      allSkippedCooldown: false,
      timedOut: false,
      queueTimedOut: false,
      elapsedMs: Math.max(0, now() - startedAt),
    }
  }

  /** 在线阶段硬超时预算从缓存前置检查完成后开始计时，避免本地缓存抖动吞掉请求预算 */
  const onlineStartedAt = now()
  const deadlineAt = onlineStartedAt + hardDeadlineMs
  const deadlineController = new AbortController()
  let timedOut = false
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  if (!clock) {
    deadlineTimer = setTimeout(() => {
      timedOut = true
      deadlineController.abort(new DOMException('单条刮削超时', 'TimeoutError'))
    }, hardDeadlineMs)
  }

  const combinedSignal = AbortSignal.any([signal, deadlineController.signal])

  let firstError: { sourceId: MovieSourceId, error: unknown } | undefined
  let firstQueueError: { sourceId: MovieSourceId, error: unknown } | undefined
  let firstCooldown: { sourceId: MovieSourceId, error?: unknown } | undefined
  let attemptedCount = 0
  let skippedCooldownCount = 0
  let queueTimedOut = false

  function noteCooldownSkip(sourceId: MovieSourceId) {
    skippedCooldownCount++
    if (!firstCooldown) {
      const lastError = circuitBreaker.getLastError(sourceId)
      firstCooldown = { sourceId, ...(lastError !== undefined ? { error: lastError } : {}) }
    }
  }

  interface AttemptOutcome {
    sourceId: MovieSourceId
    status: 'accepted' | 'fallback' | 'empty' | 'error' | 'queue_timeout'
    value?: T
    error?: unknown
  }

  function recordOutcome(outcome: AttemptOutcome) {
    if (outcome.status === 'fallback' && !fallback && outcome.value !== undefined)
      fallback = { value: outcome.value, sourceId: outcome.sourceId }
    if (outcome.status === 'error' && !firstError)
      firstError = { sourceId: outcome.sourceId, error: outcome.error }
    if (outcome.status === 'queue_timeout') {
      queueTimedOut = true
      if (!firstQueueError)
        firstQueueError = { sourceId: outcome.sourceId, error: outcome.error }
    }
  }

  function launchCandidate(candidate: HedgedCandidate<T>): {
    controller: AbortController
    promise: Promise<AttemptOutcome>
  } {
    const flowPolicy = rateLimiter.getFlowPolicy(candidate.id)
    const remainingBeforeQueue = Math.max(0, deadlineAt - now())
    const queueBudgetMs = Math.min(flowPolicy.timeout.queueBudgetMs, remainingBeforeQueue)
    const attemptController = new AbortController()
    const attemptSignal = AbortSignal.any([combinedSignal, attemptController.signal])

    let executed = false
    let queueTimeoutFired = false
    let requestTimeoutFired = false
    let attemptStartedAt = 0
    let activeTaskContext: ScheduledTaskContext | undefined
    let requestTimer: ReturnType<typeof setTimeout> | undefined
    let queueTimer: ReturnType<typeof setTimeout> | undefined

    const clearQueueTimer = () => {
      if (queueTimer !== undefined) {
        clearTimeout(queueTimer)
        queueTimer = undefined
      }
    }

    if (queueBudgetMs <= 0) {
      queueTimeoutFired = true
      attemptController.abort(new ScraperError('queue_timeout', '本地排队超时', { reason: '本地排队超时' }))
    }
    else if (!clock) {
      queueTimer = setTimeout(() => {
        if (!executed) {
          queueTimeoutFired = true
          attemptController.abort(new ScraperError('queue_timeout', '本地排队超时', { reason: '本地排队超时' }))
        }
      }, queueBudgetMs)
    }

    const executeRun = async (activeSignal?: AbortSignal, taskContext?: ScheduledTaskContext): Promise<T | undefined> => {
      clearQueueTimer()
      activeTaskContext = taskContext
      const effectiveSignal = activeSignal ?? attemptSignal
      if (effectiveSignal.aborted)
        throw effectiveSignal.reason

      if (!circuitBreaker.canAttempt(candidate.id)) {
        noteCooldownSkip(candidate.id)
        return undefined
      }

      const remainingAtExecution = Math.max(0, deadlineAt - now())
      if (remainingAtExecution <= 0) {
        queueTimeoutFired = true
        throw new ScraperError('queue_timeout', '本地排队超时', { reason: '本地排队超时' })
      }

      const effectiveRequestBudgetMs = Math.min(flowPolicy.timeout.requestBudgetMs, remainingAtExecution)
      const requestController = new AbortController()
      const requestSignal = AbortSignal.any([effectiveSignal, requestController.signal])

      executed = true
      attemptedCount++
      attemptStartedAt = now()
      circuitBreaker.beginAttempt(candidate.id)

      if (!clock && effectiveRequestBudgetMs > 0) {
        requestTimer = setTimeout(() => {
          requestTimeoutFired = true
          requestController.abort(new DOMException('单源请求超时', 'TimeoutError'))
        }, effectiveRequestBudgetMs)
      }

      const runMeta: HedgedCandidateRunMeta = {
        requestBudgetMs: effectiveRequestBudgetMs,
        ...(taskContext ? { paceHttp: taskContext.paceHttp } : {}),
      }

      try {
        if (clock) {
          return await clock.within(
            clock.now() + effectiveRequestBudgetMs,
            requestSignal,
            budgetedSignal => candidate.run(budgetedSignal, runMeta),
          )
        }
        return await candidate.run(requestSignal, runMeta)
      }
      finally {
        if (requestTimer !== undefined) {
          clearTimeout(requestTimer)
          requestTimer = undefined
        }
      }
    }

    const promise = rateLimiter.schedule(
      candidate.id,
      executeRun,
      { signal: attemptSignal, priority },
    ).then((value): AttemptOutcome => {
      if (!executed)
        return { sourceId: candidate.id, status: 'empty' }
      const rawElapsed = Math.max(0, now() - attemptStartedAt)
      const networkElapsed = Math.max(0, rawElapsed - (activeTaskContext?.getLocalPacingDelayMs() ?? 0))
      circuitBreaker.recordSuccess(candidate.id, networkElapsed)
      const adaptiveSignal: AdaptivePacingSignal = networkElapsed > flowPolicy.circuitBreaker.degradedLatencyMs
        ? 'latency_degraded'
        : 'success'
      rateLimiter.recordOutcome(candidate.id, adaptiveSignal, { elapsedMs: networkElapsed, priority })
      if (isAccepted(value, candidate.id))
        return { sourceId: candidate.id, status: 'accepted', value }
      if (value !== undefined)
        return { sourceId: candidate.id, status: 'fallback', value }
      return { sourceId: candidate.id, status: 'empty' }
    }, (error): AttemptOutcome => {
      if (signal.aborted)
        throw signal.reason

      if (attemptController.signal.aborted && !queueTimeoutFired && !requestTimeoutFired && !deadlineController.signal.aborted)
        return { sourceId: candidate.id, status: 'empty' }

      /** 未拿到执行槽即超时或被硬超时截断 -> 归类 queue_timeout，严禁计入源熔断 */
      if (!executed || queueTimeoutFired || isScraperError(error, 'queue_timeout')) {
        const qtError = isScraperError(error, 'queue_timeout')
          ? error
          : new ScraperError('queue_timeout', '本地排队超时', { reason: '本地排队超时' })
        onCandidateError?.(candidate.id, qtError)
        return { sourceId: candidate.id, status: 'queue_timeout', error: qtError }
      }

      const normalizedError = deadlineController.signal.aborted
        ? new DOMException('单条刮削超时', 'TimeoutError')
        : requestTimeoutFired
          ? new DOMException('单源请求超时', 'TimeoutError')
          : error
      if (!isAbortError(normalizedError, signal)) {
        circuitBreaker.recordFailure(candidate.id, normalizedError)
        const rawElapsed = Math.max(0, now() - attemptStartedAt)
        const networkElapsed = Math.max(0, rawElapsed - (activeTaskContext?.getLocalPacingDelayMs() ?? 0))
        const adaptiveSignal = classifyAdaptiveErrorSignal(
          flowPolicy,
          normalizedError,
          networkElapsed,
          requestTimeoutFired || deadlineController.signal.aborted,
        )
        if (adaptiveSignal)
          rateLimiter.recordOutcome(candidate.id, adaptiveSignal, { elapsedMs: networkElapsed, priority })
      }
      onCandidateError?.(candidate.id, normalizedError)
      return { sourceId: candidate.id, status: 'error', error: normalizedError }
    }).finally(() => {
      clearQueueTimer()
      if (requestTimer !== undefined) {
        clearTimeout(requestTimer)
        requestTimer = undefined
      }
    })

    return { controller: attemptController, promise }
  }

  try {
    const eligible: HedgedCandidate<T>[] = []
    for (const candidate of uncachedCandidates) {
      if (!circuitBreaker.canAttempt(candidate.id)) {
        noteCooldownSkip(candidate.id)
        continue
      }
      eligible.push(candidate)
    }

    let index = 0
    while (index < eligible.length && !combinedSignal.aborted) {
      const primary = eligible[index++]!
      const primaryAttempt = launchCandidate(primary)

      const remainingBeforeHedge = deadlineAt - now()
      const nextCandidate = eligible[index]
      const canHedge = Boolean(
        nextCandidate
        && hedgeDelayMs > 0
        && remainingBeforeHedge >= hedgeDelayMs + MIN_HEDGE_REMAINING_MS,
      )

      if (!canHedge) {
        const outcome = await primaryAttempt.promise
        if (outcome.status === 'accepted') {
          return {
            value: outcome.value,
            sourceId: outcome.sourceId,
            firstError: firstError ?? firstQueueError,
            allSkippedCooldown: false,
            timedOut,
            queueTimedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        recordOutcome(outcome)
        continue
      }

      type RaceTag = { tag: 'primary', outcome: AttemptOutcome } | { tag: 'hedge' }
      let hedgeTimer: ReturnType<typeof setTimeout> | undefined
      const hedgeWait = new Promise<RaceTag>((resolve) => {
        hedgeTimer = setTimeout(() => resolve({ tag: 'hedge' }), hedgeDelayMs)
      })
      const firstRace = await Promise.race<RaceTag>([
        primaryAttempt.promise.then(outcome => ({ tag: 'primary', outcome })),
        hedgeWait,
      ])
      if (hedgeTimer !== undefined)
        clearTimeout(hedgeTimer)

      if (firstRace.tag === 'primary') {
        const { outcome } = firstRace
        if (outcome.status === 'accepted') {
          return {
            value: outcome.value,
            sourceId: outcome.sourceId,
            firstError: firstError ?? firstQueueError,
            allSkippedCooldown: false,
            timedOut,
            queueTimedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        recordOutcome(outcome)
        continue
      }

      const remainingAtHedge = deadlineAt - now()
      const shouldLaunchHedge = !combinedSignal.aborted
        && remainingAtHedge >= MIN_HEDGE_REMAINING_MS
        && nextCandidate !== undefined
        && circuitBreaker.canAttempt(nextCandidate.id)
        && rateLimiter.isIdle(nextCandidate.id)

      if (!shouldLaunchHedge) {
        const outcome = await primaryAttempt.promise
        if (outcome.status === 'accepted') {
          return {
            value: outcome.value,
            sourceId: outcome.sourceId,
            firstError: firstError ?? firstQueueError,
            allSkippedCooldown: false,
            timedOut,
            queueTimedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        recordOutcome(outcome)
        continue
      }

      index++
      const secondaryAttempt = launchCandidate(nextCandidate)

      interface DualTag { which: 'primary' | 'secondary', outcome: AttemptOutcome }
      const firstFinished = await Promise.race<DualTag>([
        primaryAttempt.promise.then(outcome => ({ which: 'primary', outcome })),
        secondaryAttempt.promise.then(outcome => ({ which: 'secondary', outcome })),
      ])

      if (firstFinished.outcome.status === 'accepted') {
        if (firstFinished.which === 'primary')
          secondaryAttempt.controller.abort()
        else
          primaryAttempt.controller.abort()
        void (firstFinished.which === 'primary' ? secondaryAttempt.promise : primaryAttempt.promise).catch(() => {})
        return {
          value: firstFinished.outcome.value,
          sourceId: firstFinished.outcome.sourceId,
          firstError: firstError ?? firstQueueError,
          allSkippedCooldown: false,
          timedOut,
          queueTimedOut,
          elapsedMs: Math.max(0, now() - startedAt),
        }
      }

      recordOutcome(firstFinished.outcome)

      const secondOutcome = await (firstFinished.which === 'primary' ? secondaryAttempt.promise : primaryAttempt.promise)
      if (secondOutcome.status === 'accepted') {
        return {
          value: secondOutcome.value,
          sourceId: secondOutcome.sourceId,
          firstError: firstError ?? firstQueueError,
          allSkippedCooldown: false,
          timedOut,
          queueTimedOut,
          elapsedMs: Math.max(0, now() - startedAt),
        }
      }
      recordOutcome(secondOutcome)
    }

    if (signal.aborted)
      throw signal.reason

    return {
      value: fallback?.value,
      sourceId: fallback?.sourceId,
      fallback,
      firstError: firstError ?? firstQueueError,
      ...(firstCooldown !== undefined ? { cooldown: firstCooldown } : {}),
      allSkippedCooldown: attemptedCount === 0 && !queueTimedOut && skippedCooldownCount > 0,
      timedOut,
      queueTimedOut,
      elapsedMs: Math.max(0, now() - startedAt),
    }
  }
  catch (error) {
    if (isAbortError(error, signal))
      throw signal.reason
    throw error
  }
  finally {
    if (deadlineTimer !== undefined)
      clearTimeout(deadlineTimer)
  }
}
