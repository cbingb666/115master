import type {
  ContentHash,
  FileChangeEvent,
  IndexedEntry,
  ScopeState,
  StoreChangeLogPolicy,
} from './types.ts'

let incarnationCounter = 0

export const DEFAULT_CHANGE_LOG_MAX_EVENTS = 50_000
export const DEFAULT_LIST_ALL_VIDEOS_LIMIT = 1_000

export function generateIncarnation(previous?: string): string {
  incarnationCounter += 1
  const candidate = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${incarnationCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  if (previous && candidate === previous)
    return `${candidate}-${incarnationCounter}`
  return candidate
}

export function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error)
    return reason
  const message = typeof reason === 'string' && reason.trim()
    ? reason
    : 'The operation was aborted.'
  if (typeof DOMException === 'function')
    return new DOMException(message, 'AbortError')
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

export function normalizePosixPath(rawPath: string): string {
  const replaced = rawPath.replaceAll('\\', '/').trim()
  if (!replaced)
    return ''
  const collapsed = replaced.replace(/\/{2,}/g, '/')
  if (collapsed === '/' || collapsed === '.')
    return collapsed
  const withoutTrailing = collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed
  if (withoutTrailing.startsWith('./') && withoutTrailing.length > 2)
    return withoutTrailing.slice(2)
  return withoutTrailing
}

export function getDirPath(rawPath: string): string {
  const normalized = normalizePosixPath(rawPath)
  if (!normalized || normalized === '/' || normalized === '.')
    return normalized
  const idx = normalized.lastIndexOf('/')
  if (idx < 0)
    return '.'
  if (idx === 0)
    return '/'
  return normalized.slice(0, idx)
}

export function isPathWithin(targetPath: string, rootPath: string): boolean {
  const normTarget = normalizePosixPath(targetPath)
  const normRoot = normalizePosixPath(rootPath)
  if (!normTarget || !normRoot)
    return false
  if (normRoot === '/' || normRoot === '.')
    return true
  if (normTarget === normRoot)
    return true
  return normTarget.startsWith(`${normRoot}/`)
}

export function cloneContentHash(hash: ContentHash | undefined): ContentHash | undefined {
  if (!hash)
    return undefined
  return {
    algo: hash.algo,
    value: hash.value,
  }
}

export function cloneExt(ext: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> | undefined {
  if (!ext)
    return undefined
  try {
    return structuredClone(ext)
  }
  catch {
    return { ...ext }
  }
}

export function cloneEntry(entry: IndexedEntry): IndexedEntry {
  const copy: IndexedEntry = {
    uid: entry.uid,
    sourceId: entry.sourceId,
    nativeId: entry.nativeId,
    parentNativeId: entry.parentNativeId,
    name: entry.name,
    kind: entry.kind,
    sizeBytes: entry.sizeBytes,
    modifiedAtMs: entry.modifiedAtMs,
    scanEpoch: entry.scanEpoch,
  }
  if (entry.path !== undefined)
    copy.path = entry.path
  if (entry.contentHash !== undefined)
    copy.contentHash = cloneContentHash(entry.contentHash)
  if (entry.ext !== undefined)
    copy.ext = cloneExt(entry.ext)
  return copy
}

export function cloneScopeState(state: ScopeState): ScopeState {
  const copy: ScopeState = {
    scopeId: state.scopeId,
    sourceId: state.sourceId,
    rootNativeId: state.rootNativeId,
    committedEpoch: state.committedEpoch,
    updatedAtMs: state.updatedAtMs,
  }
  if (state.rootPath !== undefined)
    copy.rootPath = state.rootPath
  if (state.label !== undefined)
    copy.label = state.label
  if (state.deltaCursor !== undefined)
    copy.deltaCursor = state.deltaCursor
  if (state.lastFullSyncAtMs !== undefined)
    copy.lastFullSyncAtMs = state.lastFullSyncAtMs
  if (state.lastDeltaSyncAtMs !== undefined)
    copy.lastDeltaSyncAtMs = state.lastDeltaSyncAtMs
  return copy
}

export function cloneChangeEvent(event: FileChangeEvent): FileChangeEvent {
  const copy: FileChangeEvent = {
    seq: event.seq,
    sourceId: event.sourceId,
    uid: event.uid,
    kind: event.kind,
    occurredAtMs: event.occurredAtMs,
  }
  if (event.previousUid !== undefined)
    copy.previousUid = event.previousUid
  if (event.entry !== undefined)
    copy.entry = cloneEntry(event.entry)
  if (event.previousEntry !== undefined)
    copy.previousEntry = cloneEntry(event.previousEntry)
  return copy
}

export function resolveChangeLogPolicy(policy?: StoreChangeLogPolicy): {
  maxEvents: number | undefined
  maxAgeMs: number | undefined
} {
  const maxEvents = policy?.maxEvents === undefined
    ? DEFAULT_CHANGE_LOG_MAX_EVENTS
    : policy.maxEvents >= 0
      ? Math.floor(policy.maxEvents)
      : DEFAULT_CHANGE_LOG_MAX_EVENTS
  const maxAgeMs = policy?.maxAgeMs !== undefined && policy.maxAgeMs >= 0
    ? policy.maxAgeMs
    : undefined
  return { maxEvents, maxAgeMs }
}

export function normalizePositiveLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined || !Number.isFinite(limit) || limit <= 0)
    return fallback
  return Math.floor(limit)
}

export function normalizeNonNegativeOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset) || offset < 0)
    return 0
  return Math.floor(offset)
}

export function compareUidAsc(a: IndexedEntry, b: IndexedEntry): number {
  if (a.uid < b.uid)
    return -1
  if (a.uid > b.uid)
    return 1
  return 0
}
