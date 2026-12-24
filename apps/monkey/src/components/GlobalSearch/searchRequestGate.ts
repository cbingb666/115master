import { getMemberFlowPolicy } from '@115master/movie-source'
import { classifyDrive115Error, Drive115SourceError } from '@/mediaLibrary/driveAdapter'

export const GLOBAL_SEARCH_MIN_INTERVAL_MS = 500
/** 单次 115 请求间的保守间隔：同时仅 1 个在途，并遵守仓库 200ms 硬下限与 2 req/s 上限。 */
export const GLOBAL_SEARCH_REQUEST_INTERVAL_MS = Math.max(
  GLOBAL_SEARCH_MIN_INTERVAL_MS,
  getMemberFlowPolicy('drive115:list').pacing.backgroundMinIntervalMs,
  getMemberFlowPolicy('drive115:meta').pacing.backgroundMinIntervalMs,
)

export interface SearchRequestGate {
  run: <T>(signal: AbortSignal | undefined, fn: () => Promise<T>) => Promise<T>
  /** 账号/来源切换时清空冷却与队列，并取消仍在途的旧请求（调用方同时 Abort 其信号）。 */
  reset: () => void
  dispose: () => void
}

interface QueuedTask {
  signal?: AbortSignal
  cancelled: boolean
  start: () => void
  fail: (reason: unknown) => void
}

interface SearchRequestGateOptions {
  minIntervalMs?: number
  now?: () => number
}

function abortReason(signal?: AbortSignal): unknown {
  if (signal?.reason !== undefined)
    return signal.reason
  return new DOMException('请求已取消', 'AbortError')
}

function createRateLimitError(retryAfterMs: number): Drive115SourceError {
  return new Drive115SourceError(
    'network',
    '网盘请求过于频繁，请稍后重试。',
    undefined,
    retryAfterMs,
    { rateLimited: true, retryable: true },
  )
}

/**
 * 全局搜索远端请求闸门：
 * - 搜索与目录信息共用同一队列，同时仅 1 个在途；
 * - 两次请求开始时间至少间隔 `minIntervalMs`（默认 500ms，不低于仓库 drive115 通道 200ms 间隔）；
 * - 查询变化或关闭时通过 AbortSignal 立即取消尚未发送的排队请求；
 * - 限流错误记录冷却窗口，冷却期内不再发送并返回限流提示。
 */
export function createSearchRequestGate(options: SearchRequestGateOptions = {}): SearchRequestGate {
  const minIntervalMs = Math.max(0, options.minIntervalMs ?? GLOBAL_SEARCH_REQUEST_INTERVAL_MS)
  const now = options.now ?? (() => Date.now())
  const queue: QueuedTask[] = []
  let activeTask: QueuedTask | undefined
  let inFlight = false
  let lastStartedAt = 0
  let cooldownUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function schedule(delayMs: number) {
    if (disposed || timer !== undefined)
      return
    timer = setTimeout(() => {
      timer = undefined
      drain()
    }, Math.max(0, delayMs))
  }

  function releaseSlot(task: QueuedTask) {
    if (activeTask !== task)
      return
    activeTask = undefined
    inFlight = false
    drain()
  }

  function recordCooldown(error: Drive115SourceError) {
    if (!error.rateLimited)
      return
    const waitMs = error.retryAfterMs ?? getMemberFlowPolicy('drive115:list').circuitBreaker.baseCooldownMs
    if (waitMs > 0)
      cooldownUntil = Math.max(cooldownUntil, now() + waitMs)
  }

  function drain() {
    if (disposed || inFlight || timer !== undefined)
      return
    while (queue.length && queue[0]!.cancelled)
      queue.shift()
    const next = queue[0]
    if (!next)
      return
    const current = now()
    if (cooldownUntil > current) {
      const queued = queue.splice(0)
      const error = createRateLimitError(cooldownUntil - current)
      for (const task of queued) {
        task.cancelled = true
        task.fail(error)
      }
      return
    }
    const delayMs = lastStartedAt > 0 ? Math.max(0, lastStartedAt + minIntervalMs - current) : 0
    if (delayMs > 0) {
      schedule(delayMs)
      return
    }
    queue.shift()
    if (next.cancelled)
      return drain()
    inFlight = true
    activeTask = next
    lastStartedAt = current
    next.start()
  }

  return {
    run<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        if (disposed) {
          reject(abortReason(signal))
          return
        }
        if (signal?.aborted) {
          reject(abortReason(signal))
          return
        }
        if (cooldownUntil > now()) {
          reject(createRateLimitError(cooldownUntil - now()))
          return
        }
        let settled = false
        let onAbort: () => void = () => {}
        const cleanupAbort = () => signal?.removeEventListener('abort', onAbort)
        const settleResolve = (value: T) => {
          if (settled)
            return
          settled = true
          cleanupAbort()
          resolve(value)
        }
        const settleReject = (reason: unknown) => {
          if (settled)
            return
          settled = true
          cleanupAbort()
          reject(reason)
        }
        const task: QueuedTask = {
          signal,
          cancelled: false,
          fail: settleReject,
          start: () => {
            if (settled) {
              releaseSlot(task)
              return
            }
            const fnPromise = Promise.resolve().then(fn)
            fnPromise.then(
              (value) => {
                if (!task.cancelled)
                  settleResolve(value)
              },
              (error) => {
                if (!task.cancelled) {
                  const classified = classifyDrive115Error(error)
                  recordCooldown(classified)
                  settleReject(classified)
                }
              },
            ).finally(() => {
              releaseSlot(task)
            })
          },
        }
        onAbort = () => {
          task.cancelled = true
          const index = queue.indexOf(task)
          if (index >= 0)
            queue.splice(index, 1)
          settleReject(abortReason(signal))
          if (activeTask === task) {
            activeTask = undefined
            inFlight = false
            drain()
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        queue.push(task)
        drain()
      })
    },
    reset() {
      if (disposed)
        return
      cooldownUntil = 0
      lastStartedAt = 0
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      const abortError = () => new DOMException('请求已取消', 'AbortError')
      const queued = queue.splice(0)
      for (const task of queued) {
        if (task.cancelled)
          continue
        task.cancelled = true
        task.fail(abortError())
      }
      if (activeTask) {
        const task = activeTask
        activeTask = undefined
        inFlight = false
        if (!task.cancelled) {
          task.cancelled = true
          task.fail(abortError())
        }
      }
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      const queued = queue.splice(0)
      for (const task of queued) {
        task.cancelled = true
        task.fail(new DOMException('请求已取消', 'AbortError'))
      }
      activeTask = undefined
      inFlight = false
    },
  }
}
