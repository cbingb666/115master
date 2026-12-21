import { untilAbort } from '../orchestrator/challengeGuard.ts'
import { MovieLookupError } from './failure.ts'

export interface PauseableClock {
  now: () => number
  isPaused: () => boolean
  pause: (paused: boolean) => void
  within: <T>(deadline: number, signal: AbortSignal, start: (signal: AbortSignal) => Promise<T>) => Promise<T>
}

export interface PauseableClockOptions {
  now?: () => number
  createTimeoutError?: () => Error
}

function defaultTimeoutError(): Error {
  return new MovieLookupError('unavailable', { reason: '请求超时' })
}

/**
 * 暂停感知时钟：页面失活、快览打开或手动暂停时冻结超时倒计时，恢复后从剩余时间继续计时。
 */
export function createPauseableClock(options: PauseableClockOptions = {}): PauseableClock {
  const wallNow = options.now ?? (() => Date.now())
  const createTimeoutError = options.createTimeoutError ?? defaultTimeoutError

  let pausedAt: number | undefined
  let elapsedPause = 0
  const isPaused = () => pausedAt !== undefined
  const now = () => (pausedAt ?? wallNow()) - elapsedPause
  const checks = new Set<() => void>()

  function pause(value: boolean) {
    if (value && pausedAt === undefined)
      pausedAt = wallNow()
    if (!value && pausedAt !== undefined) {
      elapsedPause += wallNow() - pausedAt
      pausedAt = undefined
    }
    checks.forEach(check => check())
  }

  async function within<T>(
    deadline: number,
    signal: AbortSignal,
    start: (activeSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const timeout = new AbortController()
    const active = AbortSignal.any([signal, timeout.signal])
    let timer: ReturnType<typeof setTimeout> | undefined

    function check() {
      clearTimeout(timer)
      if (pausedAt === undefined)
        timer = setTimeout(() => timeout.abort(createTimeoutError()), Math.max(0, deadline - now()))
    }

    while (isPaused()) {
      let resume!: () => void
      const pending = new Promise<void>((resolve) => {
        resume = resolve
        checks.add(resume)
      })
      try {
        await untilAbort(pending, active)
      }
      finally {
        checks.delete(resume)
      }
    }

    if (now() >= deadline)
      throw createTimeoutError()

    checks.add(check)
    check()
    try {
      active.throwIfAborted()
      const result = await untilAbort(start(active), active)
      active.throwIfAborted()
      if (now() > deadline)
        throw createTimeoutError()
      return result
    }
    finally {
      checks.delete(check)
      clearTimeout(timer)
    }
  }

  return { now, isPaused, pause, within }
}
