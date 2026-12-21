import type { MovieSourceId } from '../model/types.ts'
import { ScraperError } from '../model/errors.ts'

export const VERIFICATION_COOLDOWN_MS = 30_000
export const VERIFICATION_REASON = '站点要求完成验证，长廊匿名请求无法通过。仅跳转验证页不会生效，可在「影片外部源」启用其他来源'
const JAVBUS_VERIFY_PATH = /^\/(?:[a-z]{2}\/)?doc\/driver-verify\/?$/i

export interface OriginVerificationState {
  blocked: Map<string, number>
  allowed: Set<string>
  pending: Map<string, Promise<void>>
}

export function createOriginVerificationState(): OriginVerificationState {
  return {
    blocked: new Map(),
    allowed: new Set(),
    pending: new Map(),
  }
}

export function untilAbort<T>(value: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal)
    return value
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted)
      abort()
    value.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export interface OriginChallengeGuard {
  readonly state: OriginVerificationState
  isVerificationRedirect: (source: MovieSourceId, origin: string, requestUrl: string, location?: string) => boolean
  checkBlocked: (origin: string, retry?: boolean) => void
  markBlocked: (origin: string) => ScraperError
  markAllowed: (origin: string) => void
  run: <T>(source: MovieSourceId, origin: string, options: { signal?: AbortSignal, retry?: boolean }, task: () => Promise<T>) => Promise<T>
  reset: () => void
}

export function createOriginChallengeGuard(
  state: OriginVerificationState = createOriginVerificationState(),
  cooldownMs = VERIFICATION_COOLDOWN_MS,
): OriginChallengeGuard {
  function isVerificationRedirect(source: MovieSourceId, origin: string, requestUrl: string, location?: string): boolean {
    if (source !== 'JavBus' || !location)
      return false
    try {
      const target = new URL(location, requestUrl)
      return target.origin === origin && JAVBUS_VERIFY_PATH.test(target.pathname)
    }
    catch {
      return false
    }
  }

  function checkBlocked(origin: string, retry = false) {
    const blockedAt = state.blocked.get(origin)
    if (blockedAt !== undefined && (!retry || blockedAt > Date.now())) {
      throw new ScraperError('challenge', VERIFICATION_REASON, {
        retryAt: blockedAt > Date.now() ? blockedAt : undefined,
        reason: VERIFICATION_REASON,
        kind: 'verification',
      })
    }
  }

  function markBlocked(origin: string): ScraperError {
    const until = Date.now() + cooldownMs
    state.allowed.delete(origin)
    state.blocked.set(origin, until)
    return new ScraperError('challenge', VERIFICATION_REASON, {
      retryAt: until,
      reason: VERIFICATION_REASON,
      kind: 'verification',
    })
  }

  function markAllowed(origin: string) {
    state.blocked.delete(origin)
    state.allowed.add(origin)
  }

  async function run<T>(
    source: MovieSourceId,
    origin: string,
    options: { signal?: AbortSignal, retry?: boolean },
    task: () => Promise<T>,
  ): Promise<T> {
    checkBlocked(origin, options.retry)
    let release: (() => void) | undefined
    if (source === 'JavBus' && !state.allowed.has(origin)) {
      while (state.pending.has(origin)) {
        await untilAbort(state.pending.get(origin)!, options.signal)
        options.signal?.throwIfAborted()
        checkBlocked(origin, options.retry)
      }
      if (!state.allowed.has(origin)) {
        let done!: () => void
        const gate = new Promise<void>((resolve) => {
          done = resolve
        })
        state.pending.set(origin, gate)
        release = () => {
          if (state.pending.get(origin) === gate)
            state.pending.delete(origin)
          done()
        }
      }
    }
    try {
      return await task()
    }
    finally {
      release?.()
    }
  }

  function reset() {
    state.blocked.clear()
    state.allowed.clear()
    state.pending.clear()
  }

  return {
    state,
    isVerificationRedirect,
    checkBlocked,
    markBlocked,
    markAllowed,
    run,
    reset,
  }
}
