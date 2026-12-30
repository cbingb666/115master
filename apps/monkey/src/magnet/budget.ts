import { GM_getValue, GM_setValue } from '$'
import { Drive115Error, Drive115ErrorCode } from '@115master/drive115/offline-web'
import GM_VALUE_KEY from '@/constants/gm.value.key'

const minute = 60000
const key = GM_VALUE_KEY.MAGNET_BUDGET
interface Budget {
  day: number
  count: number
  next: number
  resume: number
  lease: number
  owner?: string
  generation: number
  halt?: 'login' | 'verify'
}

function read(): Budget {
  const day = Math.floor(Date.now() / 86400000)
  const stored = GM_getValue<Budget | undefined>(key, undefined)
  return {
    day,
    count: stored?.day === day ? stored.count : 0,
    next: stored?.next ?? 0,
    resume: stored?.resume ?? 0,
    lease: stored?.lease ?? 0,
    owner: stored?.owner,
    generation: stored?.generation ?? 0,
    halt: stored?.halt,
  }
}

function limited() {
  return new Drive115Error('稍后再试', Drive115ErrorCode.RateLimited)
}

export class ManualAction extends Error {
  constructor(readonly kind: 'login' | 'verify') {
    super('请先在 115 完成人工处理，稍后重试')
  }
}

export class MagnetBudget {
  private tail: Promise<void> = Promise.resolve()

  resumeAfterConfirmation(reason: Budget['halt']) {
    const state = read()
    if (reason && reason === state.halt)
      GM_setValue(key, { ...state, halt: undefined, generation: state.generation + 1 })
  }

  run<T>(request: () => Promise<T>, signal?: AbortSignal) {
    const generation = read().generation
    const pending = this.tail.then(async () => {
      signal?.throwIfAborted()
      const wait = this.check(generation).next - Date.now()
      if (wait > 0 && wait <= 4000)
        await new Promise(resolve => setTimeout(resolve, wait))
      signal?.throwIfAborted()
      const state = this.check(generation)
      const now = Date.now()
      if (state.lease > now || state.next > now)
        throw limited()

      /** GM 存储没有 CAS。先声明短租约，再等待跨标签广播并复核所有者，冲突时放弃本批。 */
      const owner = crypto.getRandomValues(new Uint32Array(4)).join('-')
      GM_setValue(key, { ...state, owner, lease: now + 15000 })
      try {
        await new Promise(resolve => setTimeout(resolve, 50))
        signal?.throwIfAborted()
        const latest = this.check(generation)
        const start = Date.now()
        if (latest.owner !== owner || latest.lease <= start || latest.next > start)
          throw limited()
        const elapsed = start - latest.resume
        const gap = elapsed < 30 * minute ? 4000 : elapsed < 60 * minute ? 2000 : 1000
        GM_setValue(key, { ...latest, count: latest.count + 1, next: start + gap })
        return await request()
      }
      finally {
        const latest = read()
        if (latest.owner === owner)
          GM_setValue(key, { ...latest, lease: 0, owner: undefined })
      }
    })
    this.tail = pending.then(() => {}, () => {})
    return pending
  }

  stop(code: number, retryAfter?: string) {
    if ([99, 401, 911, 990001].includes(code)) {
      const state = read()
      GM_setValue(key, { ...state, generation: state.generation + 1, halt: code === 911 ? 'verify' : 'login' })
      return
    }
    if (![405, 418, 429, 590075, 770004].includes(code))
      return
    const state = read()
    state.generation++
    const now = Date.now()
    const retry = retryAfter && !Number.isFinite(Number(retryAfter)) ? Date.parse(retryAfter) : now + Number(retryAfter) * 1000
    state.resume = Math.max(state.resume, now + 45 * minute, retry || 0)
    GM_setValue(key, state)
  }

  private check(generation: number) {
    const state = read()
    if (state.halt)
      throw new ManualAction(state.halt)
    if (generation !== state.generation || state.resume > Date.now() || state.count >= 10000)
      throw limited()
    return state
  }
}
