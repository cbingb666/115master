import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { hasCode, isLockConflict, isProcessAlive, removeEmptyLock } from '@115master/node-runtime/fileLock'
import {
  budgetDayKey,
  minIntervalMsForRate,
  nextBudgetResetAt,
  normalizeDailyBudget,
  normalizeRatePerSecond,
  recoveryMultiplier,
  REQUEST_LIMITS,
} from '@115master/shared'
import { z } from 'zod'

export type RequestLane = 'business' | 'auth' | 'oss' | 'media'

export interface RequestPolicy {
  lane: RequestLane
  write: boolean
}

export interface RequestOutcome {
  kind: 'success' | 'failure' | 'rate' | 'waf' | 'verify' | 'relogin'
  retryAfterMs?: number
  statusCode?: number
}

export interface RequestPermit {
  complete: (outcome?: RequestOutcome) => Promise<void>
}

export interface RequestControlOptions {
  /** Requests per second; default 1, configurable up to 2, never above the hard cap of 5. */
  ratePerSecond?: number
  /** Daily requests; default 10,000, configurable up to 15,000. */
  dailyBudget?: number
}

const businessRevisionContext = new AsyncLocalStorage<number>()

export function runWithBusinessRevision<T>(revision: number, fn: () => T): T {
  return businessRevisionContext.run(revision, fn)
}

export interface RequestClock {
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

const realClock: RequestClock = {
  now: Date.now,
  sleep: (ms, signal) => setTimeout(ms, undefined, { signal }),
}
const queueWaitMs = REQUEST_LIMITS.queueWaitMs
const breakerMs = REQUEST_LIMITS.breakerMs
const recoveryTotalMs = REQUEST_LIMITS.recoveryTotalMs
const lanes = ['business', 'auth', 'oss', 'media'] as const
type RequestAction = 'wait' | 'verify' | 'relogin' | 'retry' | 'none'

const codes = {
  rate: ['RATE_LIMITED', '115 request rate is limited', 'wait', true],
  waf: ['WAF_BLOCKED', '115 request was blocked', 'wait', true],
  verify: ['VERIFICATION_REQUIRED', '115 requires browser verification', 'verify', false],
  relogin: ['RELOGIN_REQUIRED', '115 requires a new login', 'relogin', false],
  recovery: ['RECOVERY_PENDING', '115 is waiting for a read-only recovery request', 'wait', true],
  budget: ['DAILY_BUDGET_EXCEEDED', '115 daily request budget exhausted', 'wait', false],
  interrupted: ['REQUEST_INTERRUPTED', '115 request was interrupted while waiting', 'retry', true],
  timeout: ['REQUEST_QUEUE_TIMEOUT', '115 request queue timed out', 'retry', true],
  unavailable: ['REQUEST_CONTROL_UNAVAILABLE', 'Cannot access local 115 request control state', 'none', false],
} as const

export class RequestControlError extends Error {
  readonly code: string
  readonly action: RequestAction
  readonly retryable: boolean
  readonly retryAfterSeconds?: number
  readonly resumeAt?: string
  readonly requestSent: boolean
  readonly statusCode?: number

  constructor(code: string, message: string, options: {
    action?: RequestAction
    retryable?: boolean
    requestSent?: boolean
    statusCode?: number
    retryAfterSeconds?: number
    resumeAt?: string
  } = {}) {
    super(message)
    this.code = code
    this.action = options.action ?? 'none'
    this.retryable = options.retryable ?? false
    this.requestSent = options.requestSent ?? false
    this.statusCode = options.statusCode
    this.retryAfterSeconds = options.retryAfterSeconds
    this.resumeAt = options.resumeAt
  }
}

function controlError(kind: keyof typeof codes, options: {
  requestSent?: boolean
  statusCode?: number
  now?: number
  until?: number
} = {}): RequestControlError {
  const [code, message, action, retryable] = codes[kind]
  const timing = options.until === undefined
    ? {}
    : {
        retryAfterSeconds: Math.max(0, Math.ceil((options.until - (options.now ?? Date.now())) / 1000)),
        resumeAt: new Date(options.until).toISOString(),
      }
  return new RequestControlError(code, message, { action, retryable, ...timing, requestSent: options.requestSent, statusCode: options.statusCode })
}

export function requestOutcomeError(outcome: RequestOutcome): RequestControlError | undefined {
  const { kind, statusCode, retryAfterMs } = outcome
  if (kind === 'success' || kind === 'failure')
    return
  const now = Date.now()
  const until = kind === 'rate' || kind === 'waf'
    ? retryDeadline(now, Math.max(breakerMs, retryAfterMs ?? 0))
    : undefined
  return controlError(kind, { requestSent: true, statusCode, now, until })
}

const timestamp = z.number().int().min(0).max(8.64e15)
const permitSchema = z.strictObject({
  id: z.uuid(),
  pid: z.number().int().positive().max(2_147_483_647),
  lane: z.enum(lanes),
  probe: z.boolean(),
})
const cooldownSchema = z.strictObject({
  kind: z.enum(['rate', 'waf']),
  until: timestamp,
  duration: timestamp.positive(),
})
const stateSchema = z.strictObject({
  version: z.literal(2),
  active: z.array(permitSchema).max(REQUEST_LIMITS.maxConcurrent),
  lastStart: timestamp.optional(),
  cooldown: cooldownSchema.optional(),
  recoveredAt: timestamp.optional(),
  authentication: z.enum(['verify', 'relogin']).optional(),
  authenticationRevision: z.number().int().nonnegative().default(0),
  businessRevision: z.number().int().nonnegative().default(0),
  budgetDay: z.string().optional(),
  dailyUsed: z.number().int().nonnegative().default(0),
}).refine((state) => {
  return new Set(state.active.map(permit => permit.id)).size === state.active.length
    && state.active.length <= REQUEST_LIMITS.maxConcurrent
    && state.active.every(permit => !permit.probe || state.cooldown)
    && state.active.filter(permit => permit.probe).length <= 1
})

type State = z.infer<typeof stateSchema>

function retryDeadline(now: number, delay?: number): number {
  return delay !== undefined && Number.isFinite(delay)
    ? Math.min(8.64e15, Math.max(now, Math.ceil(now + delay)))
    : now
}

function normalize(state: State, now: number): void {
  state.active = state.active.filter(permit => isProcessAlive(permit.pid))
  if (state.recoveredAt !== undefined && now - state.recoveredAt >= recoveryTotalMs)
    delete state.recoveredAt
  const day = budgetDayKey(now)
  if (state.budgetDay !== day) {
    state.budgetDay = day
    state.dailyUsed = 0
  }
}

function checkBlock(
  state: State,
  policy: RequestPolicy,
  now: number,
  dailyBudget: number,
  expectedRevision?: number,
): void {
  if (state.authentication && policy.lane !== 'auth')
    throw controlError(state.authentication)
  if (state.cooldown) {
    if (now < state.cooldown.until)
      throw controlError(state.cooldown.kind, { now, until: state.cooldown.until })
    if (policy.write)
      throw controlError('recovery')
  }
  if (state.dailyUsed >= dailyBudget)
    throw controlError('budget', { now, until: nextBudgetResetAt(now) })
  if (expectedRevision !== undefined && expectedRevision !== state.businessRevision)
    throw controlError('interrupted')
}

function recordOutcome(state: State, permit: z.infer<typeof permitSchema>, outcome: RequestOutcome, now: number): void {
  const { kind, retryAfterMs } = outcome
  if (kind === 'verify' || kind === 'relogin') {
    state.authentication = kind
    state.authenticationRevision++
    state.businessRevision++
    delete state.cooldown
    delete state.recoveredAt
    return
  }
  if (kind === 'rate' || kind === 'waf') {
    state.businessRevision++
    const duration = Math.max(
      breakerMs,
      kind === 'waf' ? REQUEST_LIMITS.wafMinStopMs : 0,
      retryAfterMs !== undefined && Number.isFinite(retryAfterMs) ? retryAfterMs : 0,
    )
    const until = retryDeadline(now, duration)
    state.cooldown = { kind, until, duration: until - now }
    delete state.recoveredAt
    return
  }
  if (permit.probe && state.cooldown) {
    if (kind === 'success') {
      delete state.cooldown
      state.recoveredAt = now
    }
    else {
      const until = Math.max(state.cooldown.until, retryDeadline(now, state.cooldown.duration))
      state.cooldown = { kind: state.cooldown.kind, until, duration: state.cooldown.duration }
    }
  }
}

export class RequestControl {
  readonly ratePerSecond: number
  private readonly dir: string
  private readonly path: string
  private readonly lockPath: string
  private readonly clock: RequestClock
  private readonly minIntervalMs: number
  private readonly dailyBudget: number

  constructor(dataDir: string, clock: RequestClock = realClock, options: RequestControlOptions = {}) {
    this.clock = clock
    this.dir = resolve(dataDir)
    this.path = join(this.dir, 'request-control-state.json')
    this.lockPath = join(this.dir, 'request-control.lock')
    this.ratePerSecond = normalizeRatePerSecond(options.ratePerSecond)
    this.minIntervalMs = minIntervalMsForRate(this.ratePerSecond)
    this.dailyBudget = normalizeDailyBudget(options.dailyBudget)
  }

  async acquire(policy: RequestPolicy, signal?: AbortSignal): Promise<RequestPermit> {
    const deadline = this.clock.now() + queueWaitMs
    const id = randomUUID()
    const revision = businessRevisionContext.getStore()
    while (true) {
      const result = await this.withState((state, now) => {
        checkBlock(state, policy, now, this.dailyBudget, revision)
        if (state.active.length >= REQUEST_LIMITS.maxConcurrent)
          return false
        if (this.nextAdmissionTime(state, now) > now)
          return false
        const probe = Boolean(state.cooldown)
        state.active.push({ id, pid: process.pid, lane: policy.lane, probe })
        state.lastStart = now
        state.dailyUsed++
        return true
      }, deadline, signal)
      if (result)
        break
      const remaining = deadline - this.clock.now()
      if (remaining <= 0)
        throw controlError('timeout')
      await this.clock.sleep(Math.min(100, remaining), signal)
    }

    const release = (outcome?: RequestOutcome) => this.withState((state, now) => {
      const index = state.active.findIndex(permit => permit.id === id)
      if (index < 0)
        return
      const [permit] = state.active.splice(index, 1)
      if (outcome)
        recordOutcome(state, permit, outcome, now)
    })
    if (signal?.aborted) {
      await release()
      signal.throwIfAborted()
    }

    let completing: Promise<void> | undefined
    return {
      complete: (outcome = { kind: 'failure' }) => {
        completing ??= release(outcome).catch((error: unknown) => {
          completing = undefined
          throw error
        })
        return completing
      },
    }
  }

  async checkBusiness(write: boolean, expectedRevision?: number): Promise<number> {
    return this.withState((state, now) => {
      checkBlock(state, { lane: 'business', write }, now, this.dailyBudget, expectedRevision)
      return state.businessRevision
    })
  }

  async authenticationRevision(): Promise<number> {
    return this.withState(state => state.authenticationRevision)
  }

  async clearAuthentication(expectedRevision?: number): Promise<void> {
    await this.withState((state) => {
      if (expectedRevision !== undefined && expectedRevision !== state.authenticationRevision)
        return
      delete state.authentication
      state.authenticationRevision++
    })
  }

  async status() {
    return this.withState((state, now) => {
      const intervalMs = this.minIntervalMs * recoveryMultiplier(now, state.recoveredAt)
      const laneStatus = (lane: RequestLane) => {
        const authentication = lane === 'auth' ? undefined : state.authentication
        const cooldown = state.cooldown
        const recoveringNow = state.recoveredAt !== undefined && now - state.recoveredAt < recoveryTotalMs
        const phase = authentication ?? (cooldown
          ? now < cooldown.until
            ? cooldown.kind
            : state.active.some(permit => permit.probe) ? 'probing' : 'probe_required'
          : recoveringNow ? 'recovering' : 'normal')
        const active = state.active.filter(permit => permit.lane === lane).length
        return {
          phase,
          active,
          maxConcurrent: REQUEST_LIMITS.maxConcurrent,
          intervalMs,
          writeIntervalMs: intervalMs,
          ...(cooldown && now < cooldown.until
            ? {
                retryAfterSeconds: Math.ceil((cooldown.until - now) / 1000),
                resumeAt: new Date(cooldown.until).toISOString(),
              }
            : {}),
          ...(recoveringNow && state.recoveredAt !== undefined
            ? { recoveryUntil: new Date(state.recoveredAt + recoveryTotalMs).toISOString() }
            : {}),
        }
      }
      return {
        business: laneStatus('business'),
        auth: laneStatus('auth'),
        oss: laneStatus('oss'),
        media: laneStatus('media'),
        globalActive: state.active.length,
        authentication: state.authentication ?? null,
        ratePerSecond: this.ratePerSecond,
        minIntervalMs: this.minIntervalMs,
        dailyBudget: {
          used: state.dailyUsed,
          limit: this.dailyBudget,
          remaining: Math.max(0, this.dailyBudget - state.dailyUsed),
          day: state.budgetDay,
          resetsAt: new Date(nextBudgetResetAt(now)).toISOString(),
        },
      }
    })
  }

  private nextAdmissionTime(state: State, now: number): number {
    if (state.lastStart === undefined)
      return now
    return state.lastStart + this.minIntervalMs * recoveryMultiplier(now, state.recoveredAt)
  }

  private async withState<T>(
    action: (state: State, now: number) => T,
    deadline = this.clock.now() + queueWaitMs,
    signal?: AbortSignal,
  ): Promise<T> {
    let pendingLock: string | undefined
    try {
      signal?.throwIfAborted()
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      const directory = await lstat(this.dir)
      if (!directory.isDirectory() || !privateMode(directory.mode, 0o700))
        throw controlError('unavailable')
      const owner = `${process.pid}-${randomUUID()}`
      const candidate = await mkdtemp(join(this.dir, '.request-control-'))
      pendingLock = candidate
      await writeFile(join(candidate, owner), '', { mode: 0o600 })
      while (true) {
        signal?.throwIfAborted()
        if (this.clock.now() > deadline)
          throw controlError('timeout')
        try {
          // Publish a populated directory atomically. A live owner keeps it non-empty.
          await rename(candidate, this.lockPath)
          pendingLock = undefined
          break
        }
        catch (error) {
          if (!isLockConflict(error))
            throw error
          await this.removeAbandonedLock()
          const remaining = deadline - this.clock.now()
          if (remaining <= 0)
            throw controlError('timeout')
          await this.clock.sleep(Math.min(25, remaining), signal)
        }
      }
      try {
        const state = await this.readState()
        const previous = JSON.stringify(state)
        const now = this.clock.now()
        normalize(state, now)
        signal?.throwIfAborted()
        if (now > deadline)
          throw controlError('timeout')
        try {
          return action(state, now)
        }
        finally {
          if (JSON.stringify(state) !== previous)
            await this.writeState(state)
        }
      }
      finally {
        await unlink(join(this.lockPath, owner))
        await removeEmptyLock(this.lockPath)
      }
    }
    catch (error) {
      if (signal?.aborted)
        signal.throwIfAborted()
      if (error instanceof RequestControlError)
        throw error
      throw controlError('unavailable')
    }
    finally {
      if (pendingLock)
        await rm(pendingLock, { recursive: true, force: true }).catch(() => {})
    }
  }

  private async readState(): Promise<State> {
    const handle = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch((error: unknown) => {
        if (!hasCode(error, 'ENOENT'))
          throw error
      })
    if (!handle) {
      return {
        version: 2,
        authenticationRevision: 0,
        businessRevision: 0,
        active: [],
        dailyUsed: 0,
      }
    }
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !privateMode(stat.mode, 0o600))
        throw controlError('unavailable')
      return stateSchema.parse(JSON.parse(await handle.readFile('utf8')))
    }
    finally {
      await handle.close()
    }
  }

  private async writeState(state: State): Promise<void> {
    const temporary = join(this.dir, `request-control-${randomUUID()}.tmp`)
    try {
      const handle = await open(temporary, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify(state), 'utf8')
        await handle.sync()
      }
      finally {
        await handle.close()
      }
      await rename(temporary, this.path)
    }
    finally {
      await rm(temporary, { force: true })
    }
  }

  private async removeAbandonedLock(): Promise<void> {
    let owners: string[]
    try {
      const stat = await lstat(this.lockPath)
      if (!stat.isDirectory() || !privateMode(stat.mode, 0o700))
        throw controlError('unavailable')
      owners = await readdir(this.lockPath)
    }
    catch (error) {
      if (hasCode(error, 'ENOENT'))
        return
      throw error
    }
    if (owners.length > 1)
      throw controlError('unavailable')
    if (owners.length === 1) {
      const pid = /^([1-9]\d*)-[\da-f-]+$/.exec(owners[0])?.[1]
      if (!pid || Number(pid) > 2_147_483_647)
        throw controlError('unavailable')
      if (isProcessAlive(Number(pid)))
        return
      await rm(join(this.lockPath, owners[0]), { force: true })
    }
    await removeEmptyLock(this.lockPath)
  }
}

function privateMode(mode: number, expected: number): boolean {
  return process.platform === 'win32' || (mode & 0o777) === expected
}
