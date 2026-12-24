import type { RequestLimitLane, RequestLimitOutcome } from '@115master/shared'
import { Core } from '@115master/drive115'
import {
  budgetDayKey,
  classify115Payload,
  classifyRequestLane,
  is115RequestUrl,
  isWafPageText,
  minIntervalMsForRate,
  nextBudgetResetAt,
  normalizeDailyBudget,
  normalizeRatePerSecond,
  recoveryMultiplier,
  REQUEST_LIMITS,
} from '@115master/shared'

const STORAGE_KEY = '115master.account.requestGate.v1'
const LOCK_KEY = '115master.account.requestGate.lock.v1'
const DEFAULT_LOCK_TTL_MS = 2_000
const DEFAULT_LEASE_MS = 5 * 60_000
const SLEEP_STEP_MS = 25

export interface AccountGateStorage {
  get: <T>(key: string) => T | undefined
  set: (key: string, value: unknown) => void
  remove?: (key: string) => void
}

export interface AccountGateConfig {
  storage: AccountGateStorage
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  ratePerSecond?: number
  dailyBudget?: number
  queueWaitMs?: number
  lockTtlMs?: number
  leaseMs?: number
}

interface GateCooldown {
  kind: 'rate' | 'waf'
  until: number
  duration: number
}

interface GateActive {
  id: string
  expiresAt: number
  probe: boolean
  lane: RequestLimitLane
}

interface GateState {
  version: 1
  day: string
  dailyUsed: number
  lastStart?: number
  cooldown?: GateCooldown
  recoveredAt?: number
  authentication?: 'verify' | 'relogin'
  authRevision: number
  active?: GateActive
}

interface LockRecord {
  token: string
  expiresAt: number
}

interface ResolvedConfig {
  storage: AccountGateStorage
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  ratePerSecond: number
  minIntervalMs: number
  dailyBudget: number
  queueWaitMs: number
  lockTtlMs: number
  leaseMs: number
}

let config: ResolvedConfig | undefined
let serialChain: Promise<unknown> = Promise.resolve()
let fetchInstalled = false
let originalFetch: typeof fetch | undefined

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      if (timer !== undefined)
        clearTimeout(timer)
      reject(signal?.reason)
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function resolveConfig(input: AccountGateConfig): ResolvedConfig {
  const ratePerSecond = normalizeRatePerSecond(input.ratePerSecond)
  return {
    storage: input.storage,
    now: input.now ?? Date.now,
    sleep: input.sleep ?? defaultSleep,
    ratePerSecond,
    minIntervalMs: minIntervalMsForRate(ratePerSecond),
    dailyBudget: normalizeDailyBudget(input.dailyBudget),
    queueWaitMs: input.queueWaitMs ?? REQUEST_LIMITS.queueWaitMs,
    lockTtlMs: input.lockTtlMs ?? DEFAULT_LOCK_TTL_MS,
    leaseMs: input.leaseMs ?? DEFAULT_LEASE_MS,
  }
}

/** Install the account-wide browser gate. All Monkey 115 transports call the installed instance. */
export function installAccountGate(input: AccountGateConfig): void {
  config = resolveConfig(input)
}

export function isAccountGateInstalled(): boolean {
  return config !== undefined
}

export function uninstallAccountGateForTests(): void {
  config = undefined
}

function requireConfig(): ResolvedConfig {
  if (!config)
    throw new Error('Account gate is not installed')
  return config
}

function loadState(c: ResolvedConfig): GateState {
  const raw = c.storage.get<GateState>(STORAGE_KEY)
  if (!raw || typeof raw !== 'object')
    return { version: 1, day: budgetDayKey(c.now()), dailyUsed: 0, authRevision: 0 }
  return {
    version: 1,
    day: typeof raw.day === 'string' ? raw.day : budgetDayKey(c.now()),
    dailyUsed: Number.isFinite(raw.dailyUsed) && raw.dailyUsed >= 0 ? Math.floor(raw.dailyUsed) : 0,
    ...(Number.isFinite(raw.lastStart) ? { lastStart: raw.lastStart } : {}),
    ...(raw.cooldown && (raw.cooldown.kind === 'rate' || raw.cooldown.kind === 'waf') && Number.isFinite(raw.cooldown.until) && Number.isFinite(raw.cooldown.duration)
      ? { cooldown: { kind: raw.cooldown.kind, until: raw.cooldown.until, duration: raw.cooldown.duration } }
      : {}),
    ...(Number.isFinite(raw.recoveredAt) ? { recoveredAt: raw.recoveredAt } : {}),
    ...(raw.authentication === 'verify' || raw.authentication === 'relogin' ? { authentication: raw.authentication } : {}),
    authRevision: Number.isFinite(raw.authRevision) ? Math.max(0, Math.floor(raw.authRevision)) : 0,
    ...(raw.active && typeof raw.active.id === 'string' && Number.isFinite(raw.active.expiresAt)
      ? { active: { id: raw.active.id, expiresAt: raw.active.expiresAt, probe: Boolean(raw.active.probe), lane: raw.active.lane } }
      : {}),
  }
}

function normalizeState(state: GateState, now: number): void {
  const day = budgetDayKey(now)
  if (state.day !== day) {
    state.day = day
    state.dailyUsed = 0
  }
  if (state.recoveredAt !== undefined && now - state.recoveredAt >= REQUEST_LIMITS.recoveryTotalMs)
    delete state.recoveredAt
  if (state.active && state.active.expiresAt <= now)
    delete state.active
}

function saveState(c: ResolvedConfig, state: GateState): void {
  c.storage.set(STORAGE_KEY, state)
}

async function withStorageLock<T>(c: ResolvedConfig, fn: () => T | Promise<T>): Promise<T> {
  const deadline = c.now() + c.queueWaitMs
  while (true) {
    const current = c.storage.get<LockRecord>(LOCK_KEY)
    if (!current || !Number.isFinite(current.expiresAt) || current.expiresAt <= c.now()) {
      const token = randomId()
      c.storage.set(LOCK_KEY, { token, expiresAt: c.now() + c.lockTtlMs } satisfies LockRecord)
      const confirmed = c.storage.get<LockRecord>(LOCK_KEY)
      if (confirmed?.token === token) {
        try {
          return await fn()
        }
        finally {
          const latest = c.storage.get<LockRecord>(LOCK_KEY)
          if (latest?.token === token) {
            if (c.storage.remove)
              c.storage.remove(LOCK_KEY)
            else
              c.storage.set(LOCK_KEY, undefined)
          }
        }
      }
    }
    if (c.now() >= deadline)
      throw rateLimited('115 请求队列等待超时，请稍后再试。')
    await c.sleep(Math.min(SLEEP_STEP_MS, Math.max(1, deadline - c.now())))
  }
}

async function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = serialChain.then(fn, fn)
  serialChain = next.then(() => undefined, () => undefined)
  return next
}

async function withState<T>(c: ResolvedConfig, fn: (state: GateState, now: number) => T): Promise<T> {
  return withStorageLock(c, async () => {
    const state = loadState(c)
    const now = c.now()
    normalizeState(state, now)
    const result = await fn(state, now)
    saveState(c, state)
    return result
  })
}

function rateLimited(message: string, retryAfterMs?: number): Core.Drive115Error {
  return new Core.Drive115Error(message, Core.Drive115ErrorCode.RateLimited, {
    retryable: true,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  })
}

function authBlocked(kind: 'verify' | 'relogin'): Core.Drive115Error {
  if (kind === 'verify')
    return new Core.Drive115Error('115 要求完成人机验证，验证完成前已暂停所有任务。', 911 as Core.Drive115ErrorCode, { retryable: false })
  return new Core.Drive115Error('115 登录已失效，请重新登录后再继续。', 990001 as Core.Drive115ErrorCode, { retryable: false })
}

function gateCheck(state: GateState, now: number, policy: { lane: RequestLimitLane, write: boolean }, c: ResolvedConfig): { wait?: number } {
  if (state.authentication && policy.lane !== 'auth')
    throw authBlocked(state.authentication)
  if (state.cooldown) {
    if (now < state.cooldown.until)
      throw rateLimited(state.cooldown.kind === 'waf' ? '115 疑似风控拦截，账号已全局暂停，请等待冷却结束。' : '115 请求过于频繁，账号已全局暂停，请等待冷却结束。', state.cooldown.until - now)
    if (policy.write)
      throw rateLimited('115 正在等待只读请求确认恢复，写操作暂不执行。', Math.max(1, state.cooldown.until - now))
  }
  if (state.dailyUsed >= c.dailyBudget) {
    throw new Core.Drive115Error('今日 115 请求预算已用尽，请在 UTC 次日重置后再试。', Core.Drive115ErrorCode.RateLimited, {
      retryable: false,
      retryAfterMs: Math.max(1, nextBudgetResetAt(now) - now),
    })
  }
  if (state.active)
    return { wait: 50 }
  const nextAt = state.lastStart === undefined ? 0 : state.lastStart + c.minIntervalMs * recoveryMultiplier(now, state.recoveredAt)
  if (now < nextAt)
    return { wait: nextAt - now }
  return {}
}

function recordGateOutcome(state: GateState, id: string, probe: boolean, outcome: RequestLimitOutcome, now: number, retryAfterMs?: number): void {
  if (state.active?.id === id)
    delete state.active
  if (outcome === 'verify' || outcome === 'relogin') {
    state.authentication = outcome
    state.authRevision++
    delete state.cooldown
    delete state.recoveredAt
    return
  }
  if (outcome === 'rate' || outcome === 'waf') {
    const duration = Math.max(REQUEST_LIMITS.breakerMs, outcome === 'waf' ? REQUEST_LIMITS.wafMinStopMs : 0, retryAfterMs ?? 0)
    state.cooldown = { kind: outcome, until: now + duration, duration }
    delete state.recoveredAt
    return
  }
  if (probe && state.cooldown) {
    if (outcome === 'success') {
      delete state.cooldown
      state.recoveredAt = now
    }
    else {
      state.cooldown = {
        kind: state.cooldown.kind,
        until: Math.max(state.cooldown.until, now + state.cooldown.duration),
        duration: state.cooldown.duration,
      }
    }
  }
}

interface GatePermit {
  id: string
  probe: boolean
  complete: (outcome: RequestLimitOutcome, retryAfterMs?: number) => Promise<void>
}

async function admit(c: ResolvedConfig, policy: { lane: RequestLimitLane, write: boolean }, signal?: AbortSignal, leaseMs?: number): Promise<GatePermit> {
  const deadline = c.now() + c.queueWaitMs
  const id = randomId()
  while (true) {
    signal?.throwIfAborted()
    const decision = await serialized(() => withState(c, (state, now) => {
      normalizeState(state, now)
      const check = gateCheck(state, now, policy, c)
      if (check.wait !== undefined)
        return { wait: check.wait }
      const probe = Boolean(state.cooldown)
      state.active = { id, expiresAt: now + (leaseMs ?? c.leaseMs), probe, lane: policy.lane }
      state.lastStart = now
      state.dailyUsed++
      return { probe }
    }))
    if (decision.probe !== undefined) {
      let completed = false
      return {
        id,
        probe: decision.probe,
        complete: async (outcome, retryAfterMs) => {
          if (completed)
            return
          completed = true
          await serialized(() => withState(c, (state, now) => {
            normalizeState(state, now)
            recordGateOutcome(state, id, decision.probe!, outcome, now, retryAfterMs)
          }))
        },
      }
    }
    const remaining = deadline - c.now()
    if (remaining <= 0)
      throw rateLimited('115 请求队列等待超时，请稍后再试。')
    const wait = Math.min(decision.wait ?? 1, remaining)
    await c.sleep(Math.max(1, wait), signal)
  }
}

function classifyStatus(status: number): RequestLimitOutcome | undefined {
  if (status === 429)
    return 'rate'
  if (status === 405)
    return 'waf'
  if (status === 401)
    return 'relogin'
  return undefined
}

function retryAfterMs(headers: Headers, now: number): number | undefined {
  const value = headers.get('retry-after')?.trim()
  if (!value)
    return undefined
  if (/^\d+$/.test(value))
    return Number(value) * 1000
  if (!/[a-z]{3}/i.test(value))
    return undefined
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined
}

function isLikelyMediaResponse(url: URL, response: Response): boolean {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (/^(?:video|audio|image)\//.test(contentType)
    || contentType.includes('octet-stream')
    || contentType.includes('mpegurl')
    || response.headers.has('content-range')) {
    return true
  }
  if (/(?:^|\.)115cdn\.net$|(?:^|\.)115vod\.com$|(?:^|\.)anxia\.com$/.test(url.hostname))
    return true
  return /\.(?:mp4|mkv|avi|mov|flv|webm|ts|m4s|mp3|flac|m4a|wav|jpg|jpeg|png|webp|gif|m3u8)(?:$|\?)/i.test(url.pathname + url.search)
}

function releaseOnClose(response: Response, onDone: () => void): Response {
  if (!response.body) {
    onDone()
    return response
  }
  const reader = response.body.getReader()
  let finished = false
  const finish = () => {
    if (finished)
      return
    finished = true
    onDone()
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          finish()
          controller.close()
        }
        else {
          controller.enqueue(value)
        }
      }
      catch (error) {
        finish()
        controller.error(error)
      }
    },
    async cancel(reason) {
      finish()
      try {
        await reader.cancel(reason)
      }
      catch {}
    },
  })
  const wrapped = new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
  Object.defineProperties(wrapped, {
    url: { value: response.url },
    redirected: { value: response.redirected },
    type: { value: response.type },
  })
  return wrapped
}

async function classifyResponse(response: Response, url: URL, permit: GatePermit): Promise<RequestLimitOutcome> {
  const statusOutcome = classifyStatus(response.status)
  if (statusOutcome) {
    await permit.complete(statusOutcome, statusOutcome === 'rate' || statusOutcome === 'waf' ? retryAfterMs(response.headers, Date.now()) : undefined)
    return statusOutcome
  }
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  const length = Number(response.headers.get('content-length') ?? 0)
  const inspectBody = !isLikelyMediaResponse(url, response)
    && (!Number.isFinite(length) || length <= 2 * 1024 * 1024)
    && (contentType.includes('json') || contentType.includes('text') || contentType.includes('html') || contentType === '')
  if (!inspectBody) {
    if (!response.ok) {
      await permit.complete('failure')
      return 'failure'
    }
    return 'success'
  }
  let text = ''
  try {
    text = await response.clone().text()
  }
  catch {}
  let outcome: RequestLimitOutcome | undefined
  if (isWafPageText(text))
    outcome = 'waf'
  if (!outcome) {
    try {
      const payload: unknown = JSON.parse(text)
      outcome = classify115Payload(payload)
    }
    catch {}
  }
  outcome ??= response.ok ? 'success' : 'failure'
  await permit.complete(outcome)
  return outcome
}

/**
 * Run one 115 request through the account gate.
 * Responses that are not tiny API/text are streamed and hold the single in-flight
 * slot until the body is consumed or cancelled, mirroring MCP's burst = 1.
 */
export async function withAccountGate<T extends Response>(
  input: string | URL,
  options: { method?: string, signal?: AbortSignal, timeout?: number },
  execute: () => Promise<T>,
): Promise<T> {
  if (!config)
    return execute()
  let url: URL
  try {
    url = typeof input === 'string' ? new URL(input, globalThis.location?.href) : input
  }
  catch {
    return execute()
  }
  if (!is115RequestUrl(url))
    return execute()
  const c = config
  const policy = classifyRequestLane(url, options.method ?? 'GET')
  const leaseMs = options.timeout !== undefined && Number.isFinite(options.timeout)
    ? Math.max(options.timeout + 30_000, c.leaseMs)
    : c.leaseMs
  const permit = await admit(c, policy, options.signal, leaseMs)
  let response: T
  try {
    response = await execute()
  }
  catch (error) {
    const status = (error as { statusCode?: number, status?: number } | undefined)?.statusCode ?? (error as { status?: number } | undefined)?.status
    const outcome = typeof status === 'number' ? classifyStatus(status) ?? 'failure' : 'failure'
    await permit.complete(outcome).catch(() => {})
    throw error
  }
  const statusOutcome = classifyStatus(response.status)
  if (statusOutcome) {
    await permit.complete(statusOutcome, statusOutcome === 'rate' || statusOutcome === 'waf' ? retryAfterMs(response.headers, Date.now()) : undefined)
    return response
  }
  if (!isLikelyMediaResponse(url, response)) {
    await classifyResponse(response, url, permit)
    return response
  }
  if (!response.body) {
    await permit.complete(response.ok ? 'success' : 'failure')
    return response
  }
  let settled = false
  const done = () => {
    if (settled)
      return
    settled = true
    void permit.complete(response.ok ? 'success' : 'failure').catch(() => {})
  }
  return releaseOnClose(response, done) as T
}

export async function clearGateAuthentication(): Promise<void> {
  if (!config)
    return
  const c = config
  await serialized(() => withState(c, (state) => {
    if (!state.authentication)
      return
    delete state.authentication
    state.authRevision++
  }))
}

export async function accountGateStatus() {
  const c = requireConfig()
  return serialized(() => withState(c, (state, now) => ({
    ...state,
    minIntervalMs: c.minIntervalMs,
    effectiveIntervalMs: c.minIntervalMs * recoveryMultiplier(now, state.recoveredAt),
    ratePerSecond: c.ratePerSecond,
    dailyBudgetLimit: c.dailyBudget,
    queueWaitMs: c.queueWaitMs,
    cooldownRemainingMs: state.cooldown ? Math.max(0, state.cooldown.until - now) : 0,
  })))
}

/** Patch global fetch once so direct calls from subtitle/gallery/oshash/player helpers pass the gate too. */
export function installFetchAccountGate(): void {
  if (fetchInstalled || typeof globalThis.fetch !== 'function')
    return
  originalFetch = globalThis.fetch
  const nativeFetch = originalFetch.bind(globalThis)
  const wrapped: typeof fetch = (input, init) => {
    let url: string
    if (typeof input === 'string')
      url = input
    else if (input instanceof URL)
      url = input.href
    else
      url = input.url
    const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
    const signal = init?.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal ?? undefined : undefined)
    return withAccountGate(url, { method, signal }, () => nativeFetch(input, init))
  }
  try {
    Object.defineProperty(wrapped, '__115masterAccountGate', { value: true })
    globalThis.fetch = wrapped
    fetchInstalled = true
  }
  catch {}
}

/** Restore native fetch in unit tests. */
export function uninstallFetchAccountGateForTests(): void {
  if (fetchInstalled && originalFetch)
    globalThis.fetch = originalFetch
  fetchInstalled = false
  originalFetch = undefined
}
