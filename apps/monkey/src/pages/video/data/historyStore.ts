import type { HistoryAccount } from './historyAccount'
import { Core } from '@115master/drive115'
import { z } from 'zod'
import { randomUUID } from '@/utils/randomUUID'

export const PENDING_STORAGE_KEY = '115_master_video_history_pending_v2:'
export const SYNC_STATE_STORAGE_KEY = '115_master_video_history_sync_state_v2:'
export const PENDING_MAX_ENTRIES = 50
export const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000

const RATE_LIMIT_BACKOFF_MS = [60_000, 300_000, 900_000] as const
const DEFAULT_BACKOFF_MS = [15_000, 60_000, 300_000] as const
const AUTH_COOLDOWN_MS = 300_000

export interface RemoteHistory {
  readonly time: number
  readonly done: boolean
  readonly addTimeSec?: number
}

const pendingSchema = z.object({
  id: z.string().min(1),
  pickCode: z.string().min(1),
  time: z.int().nonnegative(),
  updatedAt: z.int().positive(),
  confirmedPredecessor: z.literal(true).optional(),
  base: z.object({
    time: z.int().nonnegative(),
    done: z.boolean(),
    addTimeSec: z.int().positive().optional(),
  }),
})

export type PendingHistoryEntry = z.infer<typeof pendingSchema>

export type CooldownKind = 'rate' | 'auth' | 'transient'

export interface SharedSyncState {
  readonly lastWriteAt: number
  readonly cooldownUntil: number
  readonly consecutiveFailures: number
  readonly cooldownKind: CooldownKind | null
}

const DEFAULT_SYNC_STATE: SharedSyncState = {
  lastWriteAt: 0,
  cooldownUntil: 0,
  consecutiveFailures: 0,
  cooldownKind: null,
}

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  }
  catch {
    return null
  }
}

function readJson(key: string): unknown {
  const storage = getStorage()
  if (!storage)
    return null
  try {
    const raw = storage.getItem(key)
    if (!raw)
      return null
    return JSON.parse(raw)
  }
  catch {
    return null
  }
}

function writeJson(key: string, value: unknown): boolean {
  const storage = getStorage()
  if (!storage)
    return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  }
  catch {
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function tryAcquireStorageLease(key: string) {
  const existing = readJson(key)
  if (isRecord(existing) && typeof existing.until === 'number' && existing.until > Date.now())
    return
  const id = randomUUID()
  function renew() {
    writeJson(key, { id, until: Date.now() + 90_000 })
  }
  function held() {
    const lock = readJson(key)
    return isRecord(lock) && lock.id === id && typeof lock.until === 'number' && lock.until > Date.now()
  }
  renew()
  if (!held())
    return
  const timer = setInterval(() => {
    if (held())
      renew()
    else
      clearInterval(timer)
  }, 30_000)
  return {
    held,
    release() {
      clearInterval(timer)
      if (held()) {
        try {
          getStorage()?.removeItem(key)
        }
        catch {}
      }
    },
  }
}

function pendingKey(uid: string, pickCode: string) {
  return `${PENDING_STORAGE_KEY}${uid}:${pickCode}`
}

function storageKeys(prefix: string) {
  try {
    return Object.keys(getStorage() ?? {}).filter(key => key.startsWith(prefix))
  }
  catch {
    return []
  }
}

export function hasPendingHistories() {
  return storageKeys(PENDING_STORAGE_KEY).length > 0
}

function readEntry(key: string) {
  return pendingSchema.safeParse(readJson(key)).data
}

export function listPendingHistories(uid: string, now = Date.now()): PendingHistoryEntry[] {
  const entries: PendingHistoryEntry[] = []
  for (const key of storageKeys(pendingKey(uid, ''))) {
    const entry = readEntry(key)
    if (!entry || key !== pendingKey(uid, entry.pickCode))
      continue
    if (now - entry.updatedAt > PENDING_TTL_MS)
      removePendingIfIdMatches(uid, entry)
    else
      entries.push(entry)
  }
  entries.sort((a, b) => b.updatedAt - a.updatedAt)
  for (const excess of entries.splice(PENDING_MAX_ENTRIES))
    removePendingIfIdMatches(uid, excess)
  return entries
}

export function getPendingHistory(uid: string, pickCode: string, now = Date.now()) {
  const entry = readEntry(pendingKey(uid, pickCode))
  return entry?.pickCode === pickCode && now - entry.updatedAt <= PENDING_TTL_MS ? entry : undefined
}

export function upsertPendingHistory(uid: string, entry: PendingHistoryEntry, now = Date.now()) {
  if (!pendingSchema.safeParse(entry).success || now - entry.updatedAt > PENDING_TTL_MS)
    return
  const existing = getPendingHistory(uid, entry.pickCode, now)
  if (existing && existing.updatedAt > entry.updatedAt)
    return
  if (!writeJson(pendingKey(uid, entry.pickCode), entry)) {
    if (existing)
      removePendingIfIdMatches(uid, existing)
    return 'memory'
  }
  if (!existing)
    listPendingHistories(uid, now)
  return 'stored'
}

export function removePendingIfIdMatches(uid: string, entry: PendingHistoryEntry): void {
  const key = pendingKey(uid, entry.pickCode)
  if (readEntry(key)?.id !== entry.id)
    return
  try {
    getStorage()?.removeItem(key)
  }
  catch {}
}

function parseCooldownKind(value: unknown): CooldownKind | null {
  return value === 'rate' || value === 'auth' || value === 'transient' ? value : null
}

function pickBackoffMs(steps: readonly [number, ...number[]], consecutiveFailures: number): number {
  const index = Math.min(Math.max(Math.floor(consecutiveFailures) - 1, 0), steps.length - 1)
  return steps[index] ?? steps[0]
}

const volatileSyncState = new WeakMap<HistoryAccount, SharedSyncState>()

export function readSyncState(owner: string | HistoryAccount): SharedSyncState {
  const uid = typeof owner === 'string' ? owner : owner.uid
  const fallback = typeof owner === 'string' ? undefined : volatileSyncState.get(owner)
  const raw = readJson(SYNC_STATE_STORAGE_KEY + uid)
  if (!isRecord(raw))
    return fallback ?? DEFAULT_SYNC_STATE

  const stored = {
    lastWriteAt: parseNonNegativeNumber(raw.lastWriteAt) ?? 0,
    cooldownUntil: parseNonNegativeNumber(raw.cooldownUntil) ?? 0,
    consecutiveFailures: Math.floor(parseNonNegativeNumber(raw.consecutiveFailures) ?? 0),
    cooldownKind: parseCooldownKind(raw.cooldownKind),
  }
  if (!fallback)
    return stored
  return {
    ...(stored.cooldownUntil > fallback.cooldownUntil ? stored : fallback),
    lastWriteAt: Math.max(stored.lastWriteAt, fallback.lastWriteAt),
  }
}

function writeSyncState(account: HistoryAccount, state: SharedSyncState): SharedSyncState {
  if (writeJson(SYNC_STATE_STORAGE_KEY + account.uid, state))
    volatileSyncState.delete(account)
  else
    volatileSyncState.set(account, state)
  return state
}

export function recordWriteStarted(account: HistoryAccount, now = Date.now()): SharedSyncState {
  const prev = readSyncState(account)
  return writeSyncState(account, {
    ...prev,
    lastWriteAt: now,
  })
}

export function recordWriteSucceeded(account: HistoryAccount, now = Date.now()): SharedSyncState {
  const prev = readSyncState(account)
  if (prev.cooldownUntil > now)
    return prev
  return writeSyncState(account, {
    lastWriteAt: Math.max(prev.lastWriteAt, now),
    cooldownUntil: 0,
    consecutiveFailures: 0,
    cooldownKind: null,
  })
}

export function clearAuthCooldown(account: HistoryAccount): SharedSyncState {
  const prev = readSyncState(account)
  if (prev.cooldownKind !== 'auth')
    return prev
  return writeSyncState(account, {
    lastWriteAt: prev.lastWriteAt,
    cooldownUntil: 0,
    consecutiveFailures: 0,
    cooldownKind: null,
  })
}

function classifyFailure(error: unknown, consecutiveFailures: number): { cooldownMs: number, cooldownKind: CooldownKind } {
  if (error instanceof Core.Drive115Error) {
    if (error.action === 'verify' || error.action === 'relogin') {
      return {
        cooldownMs: AUTH_COOLDOWN_MS,
        cooldownKind: 'auth',
      }
    }
    if (error.code === Core.Drive115ErrorCode.RateLimited) {
      const retryAfterMs = typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0
        ? error.retryAfterMs
        : 0
      return {
        cooldownMs: Math.max(retryAfterMs, pickBackoffMs(RATE_LIMIT_BACKOFF_MS, consecutiveFailures)),
        cooldownKind: 'rate',
      }
    }
  }
  return {
    cooldownMs: pickBackoffMs(DEFAULT_BACKOFF_MS, consecutiveFailures),
    cooldownKind: 'transient',
  }
}

export function computeCooldownMs(error: unknown, consecutiveFailures: number): number {
  return classifyFailure(error, consecutiveFailures).cooldownMs
}

export function recordWriteFailed(
  account: HistoryAccount,
  error: unknown,
  now = Date.now(),
): { state: SharedSyncState, cooldownMs: number } {
  const prev = readSyncState(account)
  const consecutiveFailures = prev.consecutiveFailures + 1
  const { cooldownMs, cooldownKind } = classifyFailure(error, consecutiveFailures)
  const nextCooldownUntil = now + cooldownMs
  const keepPrevRate = prev.cooldownKind === 'rate' && prev.cooldownUntil > nextCooldownUntil
  const state = writeSyncState(account, {
    lastWriteAt: prev.lastWriteAt,
    cooldownUntil: Math.max(prev.cooldownUntil, nextCooldownUntil),
    consecutiveFailures,
    cooldownKind: keepPrevRate ? 'rate' : cooldownKind,
  })
  return { state, cooldownMs }
}

export function comparePending(remote: RemoteHistory, pending: PendingHistoryEntry): 'sync' | 'discard' | 'hold' {
  if (remote.time === pending.time)
    return 'discard'
  const { base, updatedAt } = pending
  const watchedAt = Math.floor(updatedAt / 1000)
  if (!remote.addTimeSec || !base.addTimeSec || updatedAt > Date.now())
    return 'hold'
  if (pending.confirmedPredecessor && remote.addTimeSec === base.addTimeSec)
    return remote.time === base.time && remote.done === base.done ? 'sync' : 'hold'
  if (remote.addTimeSec > base.addTimeSec || remote.addTimeSec > watchedAt)
    return 'discard'
  if (remote.addTimeSec !== base.addTimeSec || remote.addTimeSec >= watchedAt
    || remote.time !== base.time || remote.done !== base.done) {
    return 'hold'
  }
  return 'sync'
}
