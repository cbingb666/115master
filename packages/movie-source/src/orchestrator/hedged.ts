import type { MovieSourceId } from '../model/types.ts'
import type { SourceCircuitBreaker } from './circuitBreaker.ts'
import type { ScrapePriority, SourceRateLimiterPool } from './sourcePool.ts'
import { createSourceCircuitBreaker } from './circuitBreaker.ts'
import { createSourceRateLimiterPool } from './sourcePool.ts'

export const DEFAULT_HARD_DEADLINE_MS = 5_000
export const DEFAULT_HEDGE_DELAY_MS = 1_000
export const MIN_HEDGE_REMAINING_MS = 1_500

export interface HedgedCandidate<T> {
  readonly id: MovieSourceId
  readonly run: (signal: AbortSignal) => Promise<T | undefined>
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
  /** 端到端耗时（毫秒） */
  elapsedMs: number
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted)
    return true
  return error instanceof DOMException && error.name === 'AbortError'
}

/**
 * 阶梯对冲 + 分源独立限流 + 源级半开熔断 + 5 秒硬超时编排器：
 * - 熔断 Open 源 0ms 跳过
 * - 首源快速失败/空结果时 0ms 立即推进次源
 * - 首源长尾超过 hedgeDelayMs（默认 1000ms）且剩余预算充裕、次源桶空闲时并行补发次源，谁先返回有效结果即胜出并 abort 另一路
 * - 触达 hardDeadlineMs（默认 5000ms）立即中止全部在途请求，杜绝 10–20s 挂起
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
  const deadlineAt = startedAt + hardDeadlineMs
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
  let firstCooldownError: { sourceId: MovieSourceId, error: unknown } | undefined
  let fallback: { value: T, sourceId: MovieSourceId } | undefined
  let attemptedCount = 0
  let skippedCooldownCount = 0

  interface AttemptOutcome {
    sourceId: MovieSourceId
    status: 'accepted' | 'fallback' | 'empty' | 'error'
    value?: T
    error?: unknown
  }

  function launchCandidate(candidate: HedgedCandidate<T>): {
    controller: AbortController
    promise: Promise<AttemptOutcome>
  } {
    const remainingMs = Math.max(0, deadlineAt - now())
    const sourceBudgetMs = Math.min(rateLimiter.getPolicy(candidate.id).sourceBudgetMs, remainingMs)
    const attemptController = new AbortController()
    const attemptSignal = AbortSignal.any([combinedSignal, attemptController.signal])
    let sourceTimedOut = false
    const sourceTimer = !clock && sourceBudgetMs > 0
      ? setTimeout(() => {
          sourceTimedOut = true
          attemptController.abort(new DOMException('单源请求超时', 'TimeoutError'))
        }, sourceBudgetMs)
      : undefined

    if (sourceBudgetMs <= 0)
      attemptController.abort(new DOMException('单条刮削超时', 'TimeoutError'))

    attemptedCount++
    circuitBreaker.beginAttempt(candidate.id)
    const attemptStartedAt = now()

    const executeRun = (activeSignal?: AbortSignal) => {
      const effectiveSignal = activeSignal ?? attemptSignal
      if (clock) {
        return clock.within(clock.now() + sourceBudgetMs, effectiveSignal, budgetedSignal => candidate.run(budgetedSignal))
      }
      return candidate.run(effectiveSignal)
    }

    const promise = rateLimiter.schedule(
      candidate.id,
      executeRun,
      { signal: attemptSignal, priority },
    ).then((value): AttemptOutcome => {
      const elapsed = Math.max(0, now() - attemptStartedAt)
      circuitBreaker.recordSuccess(candidate.id, elapsed)
      if (isAccepted(value, candidate.id))
        return { sourceId: candidate.id, status: 'accepted', value }
      if (value !== undefined)
        return { sourceId: candidate.id, status: 'fallback', value }
      return { sourceId: candidate.id, status: 'empty' }
    }, (error): AttemptOutcome => {
      // 若是被外部调用方主动 abort，直接向上抛出取消
      if (signal.aborted)
        throw signal.reason
      // 若是因为胜出方取消了另一路对冲，不计为源失败
      if (attemptController.signal.aborted && !sourceTimedOut && !deadlineController.signal.aborted)
        return { sourceId: candidate.id, status: 'empty' }

      const normalizedError = sourceTimedOut
        ? new DOMException('请求超时', 'TimeoutError')
        : error
      circuitBreaker.recordFailure(candidate.id, normalizedError)
      onCandidateError?.(candidate.id, normalizedError)
      return { sourceId: candidate.id, status: 'error', error: normalizedError }
    }).finally(() => {
      if (sourceTimer !== undefined)
        clearTimeout(sourceTimer)
    })

    return { controller: attemptController, promise }
  }

  try {
    /** 过滤熔断冷却中的候选源（0ms 跳过），同时保留首个冷却错误仅作全源冷却兜底 */
    const eligible: HedgedCandidate<T>[] = []
    for (const candidate of candidates) {
      if (!circuitBreaker.canAttempt(candidate.id)) {
        skippedCooldownCount++
        const lastError = circuitBreaker.getLastError(candidate.id)
        if (!firstCooldownError && lastError)
          firstCooldownError = { sourceId: candidate.id, error: lastError }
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
            firstError,
            allSkippedCooldown: false,
            timedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        if (outcome.status === 'fallback' && !fallback && outcome.value !== undefined)
          fallback = { value: outcome.value, sourceId: outcome.sourceId }
        if (outcome.status === 'error' && !firstError)
          firstError = { sourceId: outcome.sourceId, error: outcome.error }
        continue
      }

      // 等待首源在 hedgeDelayMs 内完成，或到期检查次源是否空闲以发起对冲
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
            firstError,
            allSkippedCooldown: false,
            timedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        if (outcome.status === 'fallback' && !fallback && outcome.value !== undefined)
          fallback = { value: outcome.value, sourceId: outcome.sourceId }
        if (outcome.status === 'error' && !firstError)
          firstError = { sourceId: outcome.sourceId, error: outcome.error }
        // 首源快速失败/空结果 → 立即进入下一轮执行 nextCandidate（0ms 无等待）
        continue
      }

      /** 到达阶梯对冲点：检查剩余预算与次源空闲态，满足则并行补发次源 */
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
            firstError,
            allSkippedCooldown: false,
            timedOut,
            elapsedMs: Math.max(0, now() - startedAt),
          }
        }
        if (outcome.status === 'fallback' && !fallback && outcome.value !== undefined)
          fallback = { value: outcome.value, sourceId: outcome.sourceId }
        if (outcome.status === 'error' && !firstError)
          firstError = { sourceId: outcome.sourceId, error: outcome.error }
        continue
      }

      // 消费 nextCandidate 并与 primary 并行竞速
      index++
      const secondaryAttempt = launchCandidate(nextCandidate)

      interface DualTag { which: 'primary' | 'secondary', outcome: AttemptOutcome }
      const firstFinished = await Promise.race<DualTag>([
        primaryAttempt.promise.then(outcome => ({ which: 'primary', outcome })),
        secondaryAttempt.promise.then(outcome => ({ which: 'secondary', outcome })),
      ])

      if (firstFinished.outcome.status === 'accepted') {
        // 胜出方立即取消另一路在途请求
        if (firstFinished.which === 'primary')
          secondaryAttempt.controller.abort()
        else
          primaryAttempt.controller.abort()
        // 静默吸收被取消路的 promise 避免 unhandledRejection
        void (firstFinished.which === 'primary' ? secondaryAttempt.promise : primaryAttempt.promise).catch(() => {})
        return {
          value: firstFinished.outcome.value,
          sourceId: firstFinished.outcome.sourceId,
          firstError,
          allSkippedCooldown: false,
          timedOut,
          elapsedMs: Math.max(0, now() - startedAt),
        }
      }

      if (firstFinished.outcome.status === 'fallback' && !fallback && firstFinished.outcome.value !== undefined)
        fallback = { value: firstFinished.outcome.value, sourceId: firstFinished.outcome.sourceId }
      if (firstFinished.outcome.status === 'error' && !firstError)
        firstError = { sourceId: firstFinished.outcome.sourceId, error: firstFinished.outcome.error }

      /** 等待另一路完成 */
      const secondOutcome = await (firstFinished.which === 'primary' ? secondaryAttempt.promise : primaryAttempt.promise)
      if (secondOutcome.status === 'accepted') {
        return {
          value: secondOutcome.value,
          sourceId: secondOutcome.sourceId,
          firstError,
          allSkippedCooldown: false,
          timedOut,
          elapsedMs: Math.max(0, now() - startedAt),
        }
      }
      if (secondOutcome.status === 'fallback' && !fallback && secondOutcome.value !== undefined)
        fallback = { value: secondOutcome.value, sourceId: secondOutcome.sourceId }
      if (secondOutcome.status === 'error' && !firstError)
        firstError = { sourceId: secondOutcome.sourceId, error: secondOutcome.error }
    }

    if (signal.aborted)
      throw signal.reason

    return {
      value: fallback?.value,
      sourceId: fallback?.sourceId,
      fallback,
      firstError: firstError ?? firstCooldownError,
      allSkippedCooldown: attemptedCount === 0 && skippedCooldownCount > 0,
      timedOut,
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
