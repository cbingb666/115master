import { Core } from '@115master/drive115'

export const PENDING_STORAGE_KEY = '115_master_video_history_pending_v1'
export const SYNC_STATE_STORAGE_KEY = '115_master_video_history_sync_state_v1'
export const PENDING_MAX_ENTRIES = 50
export const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000

const RATE_LIMIT_BACKOFF_MS = [60_000, 300_000, 900_000] as const
const DEFAULT_BACKOFF_MS = [15_000, 60_000, 300_000] as const
const AUTH_COOLDOWN_MS = 300_000

export interface PendingHistoryEntry {
  readonly pickCode: string
  readonly time: number
  readonly updatedAt: number
}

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

function writeJson(key: string, value: unknown): void {
  const storage = getStorage()
  if (!storage)
    return
  try {
    storage.setItem(key, JSON.stringify(value))
  }
  catch {
    // 忽略 QuotaExceededError / SecurityError，避免阻塞播放
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function parsePendingEntry(raw: unknown): PendingHistoryEntry | null {
  if (!isRecord(raw))
    return null
  const pickCode = typeof raw.pickCode === 'string' ? raw.pickCode.trim() : ''
  const time = parseNonNegativeNumber(raw.time)
  const updatedAt = parseNonNegativeNumber(raw.updatedAt)
  if (!pickCode || time === null || updatedAt === null || updatedAt <= 0)
    return null
  return {
    pickCode,
    time: Math.floor(time),
    updatedAt,
  }
}

function normalizePendingEntries(raw: unknown, now: number): PendingHistoryEntry[] {
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : isRecord(raw)
      ? Object.values(raw)
      : []

  const latestByPickCode = new Map<string, PendingHistoryEntry>()
  for (const item of items) {
    const entry = parsePendingEntry(item)
    if (!entry)
      continue
    if (now - entry.updatedAt > PENDING_TTL_MS)
      continue
    const existing = latestByPickCode.get(entry.pickCode)
    if (!existing || entry.updatedAt >= existing.updatedAt)
      latestByPickCode.set(entry.pickCode, entry)
  }

  return [...latestByPickCode.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, PENDING_MAX_ENTRIES)
}

export function listPendingHistories(now = Date.now()): PendingHistoryEntry[] {
  return normalizePendingEntries(readJson(PENDING_STORAGE_KEY), now)
}

export function getPendingHistory(pickCode: string, now = Date.now()): PendingHistoryEntry | undefined {
  if (!pickCode)
    return undefined
  return listPendingHistories(now).find(entry => entry.pickCode === pickCode)
}

export function upsertPendingHistory(entry: PendingHistoryEntry, now = Date.now()): void {
  const normalized = parsePendingEntry(entry)
  if (!normalized)
    return
  const existing = listPendingHistories(now)
  const next = normalizePendingEntries([...existing, normalized], now)
  writeJson(PENDING_STORAGE_KEY, next)
}

export function removePendingHistory(pickCode: string, now = Date.now(), maxUpdatedAt?: number): void {
  if (!pickCode)
    return
  const entries = listPendingHistories(now)
  const next = entries.filter((entry) => {
    if (entry.pickCode !== pickCode)
      return true
    if (maxUpdatedAt !== undefined && entry.updatedAt > maxUpdatedAt)
      return true
    return false
  })
  if (next.length === entries.length)
    return
  writeJson(PENDING_STORAGE_KEY, next)
}

function parseCooldownKind(value: unknown): CooldownKind | null {
  return value === 'rate' || value === 'auth' || value === 'transient' ? value : null
}

function pickBackoffMs(steps: readonly [number, ...number[]], consecutiveFailures: number): number {
  const index = Math.min(Math.max(Math.floor(consecutiveFailures) - 1, 0), steps.length - 1)
  return steps[index] ?? steps[0]
}

export function readSyncState(): SharedSyncState {
  const raw = readJson(SYNC_STATE_STORAGE_KEY)
  if (!isRecord(raw))
    return DEFAULT_SYNC_STATE

  return {
    lastWriteAt: parseNonNegativeNumber(raw.lastWriteAt) ?? 0,
    cooldownUntil: parseNonNegativeNumber(raw.cooldownUntil) ?? 0,
    consecutiveFailures: Math.floor(parseNonNegativeNumber(raw.consecutiveFailures) ?? 0),
    cooldownKind: parseCooldownKind(raw.cooldownKind),
  }
}

function writeSyncState(state: SharedSyncState): SharedSyncState {
  writeJson(SYNC_STATE_STORAGE_KEY, state)
  return state
}

export function recordWriteStarted(now = Date.now()): SharedSyncState {
  const prev = readSyncState()
  return writeSyncState({
    ...prev,
    lastWriteAt: now,
  })
}

export function recordWriteSucceeded(now = Date.now()): SharedSyncState {
  const prev = readSyncState()
  return writeSyncState({
    lastWriteAt: Math.max(prev.lastWriteAt, now),
    cooldownUntil: 0,
    consecutiveFailures: 0,
    cooldownKind: null,
  })
}

export function clearAuthCooldown(): SharedSyncState {
  const prev = readSyncState()
  if (prev.cooldownKind !== 'auth')
    return prev
  return writeSyncState({
    lastWriteAt: prev.lastWriteAt,
    cooldownUntil: 0,
    consecutiveFailures: 0,
    cooldownKind: null,
  })
}

function classifyFailure(error: unknown, consecutiveFailures: number): { cooldownMs: number, cooldownKind: CooldownKind } {
  if (error instanceof Core.Drive115Error) {
    switch (error.code) {
      case Core.Drive115ErrorCode.RateLimited: {
        const retryAfterMs = typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0
          ? error.retryAfterMs
          : 0
        return {
          cooldownMs: Math.max(retryAfterMs, pickBackoffMs(RATE_LIMIT_BACKOFF_MS, consecutiveFailures)),
          cooldownKind: 'rate',
        }
      }
      case Core.Drive115ErrorCode.CaptchaRequired:
      case Core.Drive115ErrorCode.SessionExpired:
        return {
          cooldownMs: AUTH_COOLDOWN_MS,
          cooldownKind: 'auth',
        }
      default:
        return {
          cooldownMs: pickBackoffMs(DEFAULT_BACKOFF_MS, consecutiveFailures),
          cooldownKind: 'transient',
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
  error: unknown,
  now = Date.now(),
): { state: SharedSyncState, cooldownMs: number } {
  const prev = readSyncState()
  const consecutiveFailures = prev.consecutiveFailures + 1
  const { cooldownMs, cooldownKind } = classifyFailure(error, consecutiveFailures)
  const nextCooldownUntil = now + cooldownMs
  const keepPrevRate = prev.cooldownKind === 'rate' && prev.cooldownUntil > nextCooldownUntil
  const state = writeSyncState({
    lastWriteAt: prev.lastWriteAt,
    cooldownUntil: Math.max(prev.cooldownUntil, nextCooldownUntil),
    consecutiveFailures,
    cooldownKind: keepPrevRate ? 'rate' : cooldownKind,
  })
  return { state, cooldownMs }
}

export function resolveInitialHistory(
  remote: { time: number, addTimeSec: number },
  pending: PendingHistoryEntry | undefined,
): { lastTime: number, shouldSyncPending: boolean } {
  const remoteTime = Number.isFinite(remote.time) && remote.time >= 0 ? Math.floor(remote.time) : 0
  const remoteAddTimeSec = Number.isFinite(remote.addTimeSec) && remote.addTimeSec > 0 ? remote.addTimeSec : 0
  if (pending && (remoteAddTimeSec <= 0 || pending.updatedAt > remoteAddTimeSec * 1000)) {
    return {
      lastTime: Math.max(0, Math.floor(pending.time)),
      shouldSyncPending: true,
    }
  }
  return {
    lastTime: remoteTime,
    shouldSyncPending: false,
  }
}
