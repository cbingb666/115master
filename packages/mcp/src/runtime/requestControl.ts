import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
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

const businessRevisionContext = new AsyncLocalStorage<number>()

export function runWithBusinessRevision<T>(revision: number, fn: () => T): T {
  return businessRevisionContext.run(revision, fn)
}

interface RequestClock {
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

const realClock: RequestClock = {
  now: Date.now,
  sleep: (ms, signal) => setTimeout(ms, undefined, { signal }),
}
const queueWaitMs = 30_000
const recoveryMs = 600_000
const cleanMs = 1_800_000
const windows = { rate: [60, 300, 900, 1800], waf: [300, 900, 1800] }
const lanes = ['business', 'auth', 'oss', 'media'] as const
const laneConfig = {
  business: { maxConcurrent: 1, intervalMs: 1500 },
  auth: { maxConcurrent: 1, intervalMs: 2000 },
  oss: { maxConcurrent: 2, intervalMs: 0 },
  media: { maxConcurrent: 4, intervalMs: 0 },
}
const writeIntervalMs = 3000
type RequestAction = 'wait' | 'verify' | 'relogin' | 'retry' | 'none'

const codes = {
  rate: ['RATE_LIMITED', '115 request rate is limited', 'wait', true],
  waf: ['WAF_BLOCKED', '115 request was blocked', 'wait', true],
  verify: ['VERIFICATION_REQUIRED', '115 requires browser verification', 'verify', false],
  relogin: ['RELOGIN_REQUIRED', '115 requires a new login', 'relogin', false],
  recovery: ['RECOVERY_PENDING', '115 is waiting for a read-only recovery request', 'wait', true],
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
    ? Math.max(now + windows[kind][0] * 1000, retryDeadline(now, retryAfterMs))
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
const laneStateSchema = z.strictObject({
  strikes: z.strictObject({ rate: z.number().int().min(0).max(4), waf: z.number().int().min(0).max(3) }),
  cooldown: z.strictObject({
    kind: z.enum(['rate', 'waf']),
    until: timestamp,
    duration: timestamp.positive(),
  }).optional(),
  recoveredAt: timestamp.optional(),
})
const stateSchema = z.strictObject({
  version: z.literal(1),
  active: z.array(permitSchema).max(8),
  lastBusiness: timestamp.optional(),
  lastWrite: timestamp.optional(),
  lastAuth: timestamp.optional(),
  lanes: z.record(z.enum(lanes), laneStateSchema),
  authentication: z.enum(['verify', 'relogin']).optional(),
  authenticationRevision: z.number().int().nonnegative().default(0),
  businessRevision: z.number().int().nonnegative().default(0),
}).refine((state) => {
  return new Set(state.active.map(permit => permit.id)).size === state.active.length
    && state.active.every(permit => !permit.probe || state.lanes[permit.lane].cooldown)
    && lanes.every((lane) => {
      const permits = state.active.filter(permit => permit.lane === lane)
      return permits.length <= laneConfig[lane].maxConcurrent && permits.filter(permit => permit.probe).length <= 1
    })
})

type LaneState = z.infer<typeof laneStateSchema>

type State = z.infer<typeof stateSchema>

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    return !hasCode(error, 'ESRCH')
  }
}

function retryDeadline(now: number, delay?: number): number {
  return delay !== undefined && Number.isFinite(delay)
    ? Math.min(8.64e15, Math.max(now, Math.ceil(now + delay)))
    : now
}

function normalize(state: State, now: number): void {
  state.active = state.active.filter((permit) => {
    if (isAlive(permit.pid))
      return true
    const cooldown = state.lanes[permit.lane].cooldown
    if (permit.probe && cooldown)
      cooldown.until = Math.max(cooldown.until, retryDeadline(now, cooldown.duration))
    return false
  })
  for (const lane of lanes) {
    const laneState = state.lanes[lane]
    if (laneState.recoveredAt !== undefined && now - laneState.recoveredAt >= cleanMs) {
      laneState.strikes = { rate: 0, waf: 0 }
      delete laneState.recoveredAt
    }
  }
}

function activeCount(state: State, lane: RequestLane): number {
  return state.active.filter(permit => permit.lane === lane).length
}

function recovering(lane: LaneState, now: number): boolean {
  return lane.recoveredAt !== undefined && now - lane.recoveredAt < recoveryMs
}

function admissionTime(state: State, policy: RequestPolicy, now: number): number {
  if (policy.lane === 'auth')
    return state.lastAuth === undefined ? now : state.lastAuth + laneConfig.auth.intervalMs
  if (policy.lane !== 'business')
    return now
  const slowdown = recovering(state.lanes.business, now) ? 2 : 1
  const businessAt = state.lastBusiness === undefined ? now : state.lastBusiness + laneConfig.business.intervalMs * slowdown
  const writeAt = !policy.write || state.lastWrite === undefined ? now : state.lastWrite + writeIntervalMs * slowdown
  return Math.max(businessAt, writeAt)
}

function checkLane(state: State, policy: RequestPolicy, now: number, expectedRevision?: number): void {
  const business = policy.lane === 'business'
  if (business && state.authentication)
    throw controlError(state.authentication)
  const { cooldown } = state.lanes[policy.lane]
  if (cooldown) {
    if (now < cooldown.until)
      throw controlError(cooldown.kind, { now, until: cooldown.until })
    if ((business && policy.write) || activeCount(state, policy.lane) > 0)
      throw controlError('recovery')
  }
  if (business && expectedRevision !== undefined && expectedRevision !== state.businessRevision)
    throw controlError('interrupted')
}

function recordOutcome(state: State, permit: z.infer<typeof permitSchema>, outcome: RequestOutcome, now: number): void {
  const { kind, retryAfterMs } = outcome
  const lane = state.lanes[permit.lane]
  if (kind === 'verify' || kind === 'relogin') {
    state.authentication = kind
    state.authenticationRevision++
    state.businessRevision++
  }
  if (kind === 'rate' || kind === 'waf') {
    if (permit.lane === 'business')
      state.businessRevision++
    const strike = Math.min(lane.strikes[kind] + 1, windows[kind].length)
    lane.strikes[kind] = strike
    const until = Math.max(retryDeadline(now, windows[kind][strike - 1] * 1000), retryDeadline(now, retryAfterMs))
    if (!lane.cooldown || until >= lane.cooldown.until)
      lane.cooldown = { kind, until, duration: until - now }
    delete lane.recoveredAt
  }
  else if (permit.probe && lane.cooldown) {
    if (kind === 'success') {
      delete lane.cooldown
      lane.recoveredAt = now
    }
    else {
      lane.cooldown.until = Math.max(lane.cooldown.until, retryDeadline(now, lane.cooldown.duration))
    }
  }
}

function laneStatus(state: State, lane: RequestLane, now: number) {
  const laneState = state.lanes[lane]
  const { cooldown, recoveredAt } = laneState
  const authentication = lane === 'business' ? state.authentication : undefined
  const active = activeCount(state, lane)
  const inRecovery = recovering(laneState, now)
  const phase = authentication ?? (cooldown
    ? now < cooldown.until ? cooldown.kind : state.active.some(permit => permit.lane === lane && permit.probe) ? 'probing' : 'probe_required'
    : inRecovery ? 'recovering' : 'normal')
  const { maxConcurrent, intervalMs } = laneConfig[lane]
  return {
    phase,
    active,
    maxConcurrent,
    intervalMs: lane === 'business' && inRecovery ? intervalMs * 2 : intervalMs,
    ...(cooldown && now < cooldown.until
      ? {
          retryAfterSeconds: Math.ceil((cooldown.until - now) / 1000),
          resumeAt: new Date(cooldown.until).toISOString(),
        }
      : {}),
    ...(inRecovery && recoveredAt !== undefined
      ? { recoveryUntil: new Date(recoveredAt + recoveryMs).toISOString() }
      : {}),
    rateStrikes: laneState.strikes.rate,
    wafStrikes: laneState.strikes.waf,
  }
}

export class RequestControl {
  private readonly dir: string
  private readonly path: string
  private readonly lockPath: string
  private readonly clock: RequestClock

  constructor(dataDir: string, clock: RequestClock = realClock) {
    this.clock = clock
    this.dir = resolve(dataDir)
    this.path = join(this.dir, 'request-control-state.json')
    this.lockPath = join(this.dir, 'request-control.lock')
  }

  async acquire(policy: RequestPolicy, signal?: AbortSignal): Promise<RequestPermit> {
    const deadline = this.clock.now() + queueWaitMs
    const id = randomUUID()
    const revision = businessRevisionContext.getStore()
    while (true) {
      const result = await this.withState((state, now) => {
        checkLane(state, policy, now, revision)
        const nextAt = admissionTime(state, policy, now)
        if (activeCount(state, policy.lane) >= laneConfig[policy.lane].maxConcurrent || nextAt > now)
          return false
        if (policy.lane === 'business') {
          state.lastBusiness = now
          if (policy.write)
            state.lastWrite = now
        }
        if (policy.lane === 'auth')
          state.lastAuth = now
        state.active.push({ id, pid: process.pid, lane: policy.lane, probe: Boolean(state.lanes[policy.lane].cooldown) })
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
      checkLane(state, { lane: 'business', write }, now, expectedRevision)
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
    return this.withState((state, now) => ({
      business: {
        ...laneStatus(state, 'business', now),
        writeIntervalMs: recovering(state.lanes.business, now) ? writeIntervalMs * 2 : writeIntervalMs,
      },
      auth: laneStatus(state, 'auth', now),
      oss: laneStatus(state, 'oss', now),
      media: laneStatus(state, 'media', now),
    }))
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
          if (!hasCode(error, 'EEXIST') && !hasCode(error, 'ENOTEMPTY') && !hasCode(error, 'EPERM'))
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
        await this.removeEmptyLock()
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
        version: 1,
        authenticationRevision: 0,
        businessRevision: 0,
        active: [],
        lanes: {
          business: { strikes: { rate: 0, waf: 0 } },
          auth: { strikes: { rate: 0, waf: 0 } },
          oss: { strikes: { rate: 0, waf: 0 } },
          media: { strikes: { rate: 0, waf: 0 } },
        },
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
      if (isAlive(Number(pid)))
        return
      await rm(join(this.lockPath, owners[0]), { force: true })
    }
    await this.removeEmptyLock()
  }

  private async removeEmptyLock(): Promise<void> {
    try {
      await rmdir(this.lockPath)
    }
    catch (error) {
      if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTEMPTY') && !hasCode(error, 'EEXIST'))
        throw error
    }
  }
}

function privateMode(actual: number, expected: number): boolean {
  return process.platform === 'win32' || (actual & 0o777) === expected
}
