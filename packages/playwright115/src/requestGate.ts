import type { Buffer } from 'node:buffer'
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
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

export interface PlaywrightGateClock {
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

export interface PlaywrightGateOptions {
  env?: NodeJS.ProcessEnv
  clock?: PlaywrightGateClock
  ratePerSecond?: number
  dailyBudget?: number
  filePath?: string
}

export interface GateOutcome {
  kind: 'success' | 'failure' | 'rate' | 'waf' | 'verify' | 'relogin'
  statusCode?: number
  retryAfterMs?: number
}

export interface GatePermit {
  complete: (outcome?: GateOutcome) => Promise<void>
}

export class GateBlockedError extends Error {
  readonly kind: 'rate' | 'waf' | 'verify' | 'relogin' | 'recovery' | 'budget' | 'timeout' | 'unavailable'
  readonly retryAfterMs?: number
  readonly statusCode: number

  constructor(kind: GateBlockedError['kind'], message: string, options: { retryAfterMs?: number, statusCode?: number } = {}) {
    super(message)
    this.name = 'GateBlockedError'
    this.kind = kind
    this.retryAfterMs = options.retryAfterMs
    this.statusCode = options.statusCode ?? (kind === 'recovery' || kind === 'budget' ? 503 : kind === 'verify' || kind === 'relogin' ? 403 : 429)
  }
}

interface GateState {
  version: 1
  lastStart?: number
  cooldown?: { kind: 'rate' | 'waf', until: number, duration: number }
  recoveredAt?: number
  authentication?: 'verify' | 'relogin'
  budgetDay?: string
  dailyUsed: number
  active?: boolean
}

const realClock: PlaywrightGateClock = {
  now: Date.now,
  sleep: (ms, signal) => setTimeout(ms, undefined, { signal }),
}

const gateRegex = /^https:\/\/(?:(?:[a-z0-9-]+\.)*115\.com|(?:[a-z0-9-]+\.)*115cdn\.net|(?:[a-z0-9-]+\.)*115vod\.com|(?:[a-z0-9-]+\.)*anxia\.com|[a-z0-9][a-z0-9-]{1,61}\.oss-[a-z0-9-]+\.aliyuncs\.com)(?:\/|$)/i
const STREAM_PATH = /\/(?:files\/download|api\/video\/m3u8\/)/i
const MEDIA_HOST = /\.(?:115cdn\.net|115vod\.com|anxia\.com)$/i

export function defaultPlaywrightGateFile(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.MASTER_115_PLAYWRIGHT_GATE_FILE?.trim()
  if (explicit)
    return resolve(explicit)
  const base = env.XDG_CONFIG_HOME?.trim()
    ? resolve(env.XDG_CONFIG_HOME)
    : join(env.HOME || env.USERPROFILE || '.', '.config')
  return join(base, '115master', 'playwright-request-gate.json')
}

function normalizeState(state: GateState, now: number): void {
  delete state.active
  if (state.recoveredAt !== undefined && now - state.recoveredAt >= REQUEST_LIMITS.recoveryTotalMs)
    delete state.recoveredAt
  const day = budgetDayKey(now)
  if (state.budgetDay !== day) {
    state.budgetDay = day
    state.dailyUsed = 0
  }
}

function retryDeadline(now: number, delay?: number): number {
  return delay !== undefined && Number.isFinite(delay) ? Math.max(now, Math.ceil(now + delay)) : now
}

function parseState(raw: string): GateState | undefined {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (!value || value.version !== 1 || typeof value.dailyUsed !== 'number' || !Number.isFinite(value.dailyUsed) || value.dailyUsed < 0)
      return undefined
    if (value.cooldown !== undefined) {
      const cooldown = value.cooldown as Record<string, unknown>
      if ((cooldown.kind !== 'rate' && cooldown.kind !== 'waf') || typeof cooldown.until !== 'number' || typeof cooldown.duration !== 'number')
        return undefined
    }
    if (value.authentication !== undefined && value.authentication !== 'verify' && value.authentication !== 'relogin')
      return undefined
    return value as unknown as GateState
  }
  catch {
    return undefined
  }
}

async function readState(path: string): Promise<GateState> {
  try {
    const raw = await readFile(path, 'utf8')
    const state = parseState(raw)
    if (!state)
      throw new GateBlockedError('unavailable', 'Playwright 115 请求闸门状态损坏；拒绝绕过保护')
    return state
  }
  catch (error) {
    if (error instanceof GateBlockedError)
      throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return { version: 1, dailyUsed: 0 }
    throw new GateBlockedError('unavailable', '无法读取 Playwright 115 请求闸门状态；拒绝绕过保护')
  }
}

async function writeState(path: string, state: GateState): Promise<void> {
  const dir = dirname(path)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32')
    await chmod(dir, 0o700).catch(() => undefined)
  const temp = `${path}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    const handle = await open(temp, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(state), 'utf8')
      await handle.sync()
    }
    finally {
      await handle.close()
    }
    await rename(temp, path)
  }
  finally {
    await rm(temp, { force: true })
  }
}

/** Account-level gate persisted by Playwright debug/live contexts. */
export class PlaywrightRequestGate {
  readonly ratePerSecond: number
  readonly minIntervalMs: number
  readonly dailyBudget: number
  readonly filePath: string
  private readonly clock: PlaywrightGateClock
  private state: GateState = { version: 1, dailyUsed: 0 }
  private queue: Promise<void> = Promise.resolve()
  private loaded = false
  private writing: Promise<void> = Promise.resolve()

  constructor(options: PlaywrightGateOptions = {}) {
    this.clock = options.clock ?? realClock
    this.ratePerSecond = normalizeRatePerSecond(options.ratePerSecond)
    this.minIntervalMs = minIntervalMsForRate(this.ratePerSecond)
    this.dailyBudget = normalizeDailyBudget(options.dailyBudget)
    this.filePath = options.filePath ?? defaultPlaywrightGateFile(options.env)
  }

  async status() {
    await this.ensureLoaded()
    const now = this.clock.now()
    normalizeState(this.state, now)
    const intervalMs = this.minIntervalMs * recoveryMultiplier(now, this.state.recoveredAt)
    const cooldown = this.state.cooldown
    return {
      phase: this.state.authentication
        ?? (cooldown
          ? now < cooldown.until ? cooldown.kind : 'probe_required'
          : this.state.recoveredAt !== undefined ? 'recovering' : 'normal'),
      intervalMs,
      ratePerSecond: this.ratePerSecond,
      minIntervalMs: this.minIntervalMs,
      dailyBudget: {
        used: this.state.dailyUsed,
        limit: this.dailyBudget,
        remaining: Math.max(0, this.dailyBudget - this.state.dailyUsed),
        day: this.state.budgetDay,
        resetsAt: new Date(nextBudgetResetAt(now)).toISOString(),
      },
      ...(cooldown && now < cooldown.until ? { retryAfterSeconds: Math.ceil((cooldown.until - now) / 1000) } : {}),
    }
  }

  now(): number {
    return this.clock.now()
  }

  async clearAuthentication(): Promise<void> {
    await this.ensureLoaded()
    delete this.state.authentication
    await this.persist()
  }

  async acquire(url: string, method = 'GET'): Promise<GatePermit> {
    await this.ensureLoaded()
    const parsed = new URL(url)
    const policy = classifyRequestLane(parsed, method)
    const deadline = this.clock.now() + REQUEST_LIMITS.queueWaitMs
    const previous = this.queue
    let releaseQueue!: () => void
    this.queue = new Promise<void>((resolveQueue) => {
      releaseQueue = resolveQueue
    })
    try {
      await previous
      while (true) {
        const now = this.clock.now()
        normalizeState(this.state, now)
        this.checkBlock(policy, now)
        if (now > deadline)
          throw new GateBlockedError('timeout', '等待 Playwright 115 请求闸门超时；未发送请求')
        const next = this.nextAdmissionTime(now)
        if (next <= now)
          break
        const remaining = deadline - now
        if (remaining <= 0)
          throw new GateBlockedError('timeout', '等待 Playwright 115 请求闸门超时；未发送请求')
        await this.clock.sleep(Math.min(100, next - now, remaining))
      }
      const now = this.clock.now()
      const probe = Boolean(this.state.cooldown)
      this.state.lastStart = now
      this.state.dailyUsed++
      this.state.active = true
      await this.persist()
      let completed = false
      return {
        complete: async (outcome = { kind: 'failure' }) => {
          if (completed)
            return
          completed = true
          try {
            await this.recordOutcome(probe, outcome)
          }
          finally {
            delete this.state.active
            releaseQueue()
          }
        },
      }
    }
    catch (error) {
      delete this.state.active
      releaseQueue()
      throw error
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded)
      return
    this.state = await readState(this.filePath)
    normalizeState(this.state, this.clock.now())
    this.loaded = true
  }

  private async persist(): Promise<void> {
    const snapshot = { ...this.state }
    delete snapshot.active
    this.writing = this.writing.then(() => writeState(this.filePath, snapshot)).catch(() => undefined)
    await this.writing
  }

  private checkBlock(policy: { lane: string, write: boolean }, now: number): void {
    if (this.state.authentication && policy.lane !== 'auth')
      throw new GateBlockedError(this.state.authentication, this.state.authentication === 'verify' ? '115 需先完成人工安全验证' : '115 登录已失效，需人工重新登录')
    const cooldown = this.state.cooldown
    if (cooldown) {
      if (now < cooldown.until)
        throw new GateBlockedError(cooldown.kind, cooldown.kind === 'waf' ? '115 请求被拦截，暂停请求' : '115 限流冷却中', { retryAfterMs: cooldown.until - now })
      if (policy.write)
        throw new GateBlockedError('recovery', '115 冷却结束，写请求需等待只读探测恢复')
    }
    if (this.state.dailyUsed >= this.dailyBudget)
      throw new GateBlockedError('budget', '115 每日请求预算已用完', { retryAfterMs: nextBudgetResetAt(now) - now })
  }

  private nextAdmissionTime(now: number): number {
    if (this.state.lastStart === undefined)
      return now
    return this.state.lastStart + this.minIntervalMs * recoveryMultiplier(now, this.state.recoveredAt)
  }

  private async recordOutcome(probe: boolean, outcome: GateOutcome): Promise<void> {
    const now = this.clock.now()
    if (outcome.kind === 'verify' || outcome.kind === 'relogin') {
      this.state.authentication = outcome.kind
      delete this.state.cooldown
      delete this.state.recoveredAt
      await this.persist()
      return
    }
    if (outcome.kind === 'rate' || outcome.kind === 'waf') {
      const duration = Math.max(
        REQUEST_LIMITS.breakerMs,
        outcome.kind === 'waf' ? REQUEST_LIMITS.wafMinStopMs : 0,
        outcome.retryAfterMs ?? 0,
      )
      this.state.cooldown = { kind: outcome.kind, until: retryDeadline(now, duration), duration }
      delete this.state.recoveredAt
      await this.persist()
      return
    }
    if (probe && this.state.cooldown) {
      if (outcome.kind === 'success') {
        delete this.state.cooldown
        this.state.recoveredAt = now
      }
      else {
        const until = Math.max(this.state.cooldown.until, retryDeadline(now, this.state.cooldown.duration))
        this.state.cooldown = { ...this.state.cooldown, until }
      }
    }
    await this.persist()
  }
}

const sharedGates = new Map<string, PlaywrightRequestGate>()

export function sharedPlaywrightGate(options: PlaywrightGateOptions = {}): PlaywrightRequestGate {
  const key = options.filePath ?? defaultPlaywrightGateFile(options.env)
  const existing = sharedGates.get(key)
  if (existing)
    return existing
  const gate = new PlaywrightRequestGate({ ...options, filePath: key })
  sharedGates.set(key, gate)
  return gate
}

/** Reset singleton for tests. */
export function resetSharedPlaywrightGateForTests(): void {
  sharedGates.clear()
}

export interface GateRequestLike {
  url: () => string
  method: () => string
  resourceType?: () => string
  postData?: () => string | null
  headers?: () => Record<string, string>
}

export interface GateRouteLike {
  request: () => GateRequestLike
  continue: () => Promise<unknown>
}

interface FullGateRoute extends GateRouteLike {
  fetch?: () => Promise<GateResponseLike>
  fulfill: (response: Record<string, unknown>) => Promise<unknown>
  abort?: (errorCode?: string) => Promise<unknown>
}

export interface GateResponseLike {
  status: () => number
  headers: () => Record<string, string>
  body: () => Promise<Buffer>
  text?: () => Promise<string>
}

interface GateObserver {
  on?: (event: string, listener: (value: unknown) => void) => void
}

export interface GateContextLike {
  route: (url: RegExp, handler: (route: GateRouteLike) => Promise<void>) => Promise<unknown>
  on?: unknown
}

function retryAfterMs(headers: Record<string, string>, now: number): number | undefined {
  const value = headers['retry-after']?.trim()
  if (!value)
    return undefined
  if (/^\d+$/.test(value))
    return Number(value) * 1000
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined
}

export function classifyGateResponse(status: number, headers: Record<string, string>, text: string, now: number): GateOutcome {
  const retry = retryAfterMs(headers, now)
  if (status === 429)
    return { kind: 'rate', statusCode: status, retryAfterMs: retry }
  if (status === 405)
    return { kind: 'waf', statusCode: status, retryAfterMs: retry }
  if (status === 401)
    return { kind: 'relogin', statusCode: status }
  if (isWafPageText(text))
    return { kind: 'waf', statusCode: status, retryAfterMs: retry }
  let payload: unknown
  try {
    payload = JSON.parse(text)
  }
  catch {
    payload = undefined
  }
  const classified = classify115Payload(payload)
  if (classified === 'rate')
    return { kind: 'rate', statusCode: status, retryAfterMs: retry }
  if (classified === 'verify' || classified === 'relogin')
    return { kind: classified, statusCode: status }
  return { kind: status >= 200 && status < 400 ? 'success' : 'failure', statusCode: status }
}

export function shouldGatePlaywrightRequest(request: GateRequestLike): boolean {
  let url: URL
  try {
    url = new URL(request.url())
  }
  catch {
    return false
  }
  if (!is115RequestUrl(url))
    return false
  const type = request.resourceType?.() ?? 'other'
  if (['document', 'script', 'stylesheet', 'font', 'manifest', 'websocket', 'eventsource'].includes(type))
    return false
  if (type === 'image' && !MEDIA_HOST.test(url.hostname) && !STREAM_PATH.test(url.pathname))
    return false
  return true
}

function shouldBufferResponse(request: GateRequestLike, url: URL): boolean {
  const type = request.resourceType?.() ?? 'other'
  if (!['xhr', 'fetch'].includes(type))
    return false
  return !STREAM_PATH.test(url.pathname) && !MEDIA_HOST.test(url.hostname)
}

function blockResponse(route: FullGateRoute, error: GateBlockedError, origin?: string): Promise<unknown> {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-115master-gate': 'blocked',
    ...(origin
      ? {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
        }
      : {}),
  }
  if (error.retryAfterMs !== undefined)
    headers['retry-after'] = String(Math.max(0, Math.ceil(error.retryAfterMs / 1000)))
  const errno = error.kind === 'verify' ? 911 : error.kind === 'relogin' ? 990001 : 770004
  return route.fulfill({
    status: error.statusCode,
    contentType: 'application/json; charset=utf-8',
    headers,
    body: JSON.stringify({
      state: false,
      errno,
      error: `${error.message}（115Master Playwright 请求闸门）`,
      gate: error.kind,
      ...(error.retryAfterMs !== undefined ? { retryAfterSeconds: Math.ceil(error.retryAfterMs / 1000) } : {}),
    }),
  })
}

const installedContexts = new WeakSet<object>()

/** Install the account-level request gate on a Playwright BrowserContext (idempotent). */
export async function installPlaywrightRequestGate(context: GateContextLike, options: PlaywrightGateOptions = {}): Promise<PlaywrightRequestGate> {
  const gate = sharedPlaywrightGate(options)
  const gateContext = context as GateObserver
  if (installedContexts.has(context))
    return gate
  installedContexts.add(context)
  const pendingStreams = new Map<object, { permit: GatePermit, outcome?: GateOutcome }>()
  gateContext.on?.('response', (value) => {
    const response = value as { request?: () => object, status?: () => number, headers?: () => Record<string, string> }
    const request = response.request?.()
    const entry = request ? pendingStreams.get(request) : undefined
    if (!entry)
      return
    const status = response.status?.() ?? 0
    const headers = response.headers?.() ?? {}
    entry.outcome = classifyGateResponse(status, headers, '', gate.now())
  })
  const finishPending = (value: unknown) => {
    const request = (value as { request?: () => object }).request?.() ?? value
    const entry = pendingStreams.get(request as object)
    if (!entry)
      return
    pendingStreams.delete(request as object)
    void entry.permit.complete(entry.outcome ?? { kind: 'failure' })
  }
  gateContext.on?.('requestfinished', finishPending)
  gateContext.on?.('requestfailed', finishPending)
  try {
    await context.route(gateRegex, async (routeLike) => {
      const route = routeLike as FullGateRoute
      const request = route.request()
      if (!shouldGatePlaywrightRequest(request))
        return route.continue().then(() => undefined)
      const origin = request.headers?.().origin
      let permit: GatePermit
      try {
        permit = await gate.acquire(request.url(), request.method())
      }
      catch (error) {
        if (error instanceof GateBlockedError)
          return blockResponse(route, error, origin).then(() => undefined)
        return blockResponse(route, new GateBlockedError('unavailable', '115Master Playwright 请求闸门不可用；拒绝绕过'), origin).then(() => undefined)
      }
      const url = new URL(request.url())
      if (shouldBufferResponse(request, url) && route.fetch) {
        let outcome: GateOutcome = { kind: 'failure' }
        try {
          const response = await route.fetch()
          const body = await response.body()
          const text = body.toString('utf8').slice(0, 64 * 1024)
          outcome = classifyGateResponse(response.status(), response.headers(), text, gate.now())
          await route.fulfill({ response, body })
        }
        catch {
          outcome = { kind: 'failure' }
          await route.abort?.('failed').catch(() => undefined)
        }
        finally {
          await permit.complete(outcome)
        }
        return
      }
      pendingStreams.set(request, { permit })
      try {
        await route.continue()
      }
      catch {
        pendingStreams.delete(request)
        await permit.complete({ kind: 'failure' })
      }
    })
  }
  catch (error) {
    installedContexts.delete(context)
    throw error
  }
  return gate
}
