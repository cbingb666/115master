import type {
  ChangeBatch,
  ChangeLogPruneResult,
  EntryKind,
  FileChangeEvent,
  FileIndexBatchMutation,
  FileIndexBatchResult,
  FileIndexQuery,
  FileIndexQueryResult,
  FileIndexStore,
  FileUid,
  IndexedEntry,
  ScopeState,
  SourceId,
  StoreChangeLogPolicy,
} from './types.ts'
import {
  cloneChangeEvent,
  cloneEntry,
  cloneScopeState,
  compareUidAsc,
  DEFAULT_LIST_ALL_VIDEOS_LIMIT,
  generateIncarnation,
  normalizeNonNegativeOffset,
  normalizePositiveLimit,
  resolveChangeLogPolicy,
} from './utils.ts'

export interface MemoryFileIndexStoreOptions {
  changeLogPolicy?: StoreChangeLogPolicy
  now?: () => number
}

interface SourceLogBucket {
  headSeq: number
  minAvailableSeq: number
  events: FileChangeEvent[]
}

export class MemoryFileIndexStore implements FileIndexStore {
  private storeIncarnation: string
  private readonly entries = new Map<FileUid, IndexedEntry>()
  private readonly scopes = new Map<string, ScopeState>()
  private readonly changeLogs = new Map<SourceId, SourceLogBucket>()
  private readonly listeners = new Set<(sourceId: SourceId, headSeq: number) => void>()
  private readonly policy: { maxEvents: number | undefined, maxAgeMs: number | undefined }
  private readonly now: () => number

  constructor(options?: MemoryFileIndexStoreOptions) {
    this.storeIncarnation = generateIncarnation()
    this.policy = resolveChangeLogPolicy(options?.changeLogPolicy)
    this.now = options?.now ?? (() => Date.now())
  }

  async getStoreIncarnation(): Promise<string> {
    return this.storeIncarnation
  }

  async getEntry(uid: FileUid): Promise<IndexedEntry | undefined> {
    const entry = this.entries.get(uid)
    return entry ? cloneEntry(entry) : undefined
  }

  async getEntries(uids: readonly FileUid[]): Promise<IndexedEntry[]> {
    const result: IndexedEntry[] = []
    for (const uid of uids) {
      const entry = this.entries.get(uid)
      if (entry)
        result.push(cloneEntry(entry))
    }
    return result
  }

  async listEntriesBySource(sourceId: SourceId): Promise<IndexedEntry[]> {
    const result: IndexedEntry[] = []
    for (const entry of this.entries.values()) {
      if (entry.sourceId === sourceId)
        result.push(cloneEntry(entry))
    }
    result.sort(compareUidAsc)
    return result
  }

  async listSiblings(
    target: Pick<IndexedEntry, 'sourceId' | 'parentNativeId'>,
    kinds?: readonly EntryKind[],
  ): Promise<IndexedEntry[]> {
    const kindSet = kinds && kinds.length > 0 ? new Set(kinds) : undefined
    const result: IndexedEntry[] = []
    for (const entry of this.entries.values()) {
      if (entry.sourceId !== target.sourceId)
        continue
      if (entry.parentNativeId !== target.parentNativeId)
        continue
      if (kindSet && !kindSet.has(entry.kind))
        continue
      result.push(cloneEntry(entry))
    }
    result.sort(compareUidAsc)
    return result
  }

  async listAllVideos(
    sourceId: SourceId,
    cursor?: string,
    limit?: number,
  ): Promise<{ items: IndexedEntry[], nextCursor?: string }> {
    const pageLimit = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)
    const matching: IndexedEntry[] = []
    for (const entry of this.entries.values()) {
      if (entry.sourceId !== sourceId || entry.kind !== 'video')
        continue
      if (cursor !== undefined && entry.uid <= cursor)
        continue
      matching.push(entry)
    }
    matching.sort(compareUidAsc)
    const slice = matching.slice(0, pageLimit).map(cloneEntry)
    const nextCursor = matching.length > pageLimit ? slice[slice.length - 1]?.uid : undefined
    return nextCursor !== undefined ? { items: slice, nextCursor } : { items: slice }
  }

  async queryEntries(query: FileIndexQuery): Promise<FileIndexQueryResult> {
    const kindSet = query.kinds && query.kinds.length > 0 ? new Set(query.kinds) : undefined
    const nameNeedle = query.nameContains?.trim().toLowerCase()
    const matched: IndexedEntry[] = []

    for (const entry of this.entries.values()) {
      if (entry.sourceId !== query.sourceId)
        continue
      if (query.parentNativeId !== undefined && entry.parentNativeId !== query.parentNativeId)
        continue
      if (kindSet && !kindSet.has(entry.kind))
        continue
      if (nameNeedle && !entry.name.toLowerCase().includes(nameNeedle))
        continue
      matched.push(entry)
    }

    matched.sort(compareUidAsc)
    const total = matched.length
    const offset = normalizeNonNegativeOffset(query.offset)
    const items = query.limit === undefined
      ? matched.slice(offset).map(cloneEntry)
      : matched.slice(offset, offset + Math.max(0, Math.floor(query.limit))).map(cloneEntry)

    return { items, total }
  }

  async getScopeState(sourceId: SourceId, scopeId: string): Promise<ScopeState | undefined> {
    const state = this.scopes.get(this.makeScopeKey(sourceId, scopeId))
    return state ? cloneScopeState(state) : undefined
  }

  async listScopeStates(sourceId: SourceId): Promise<ScopeState[]> {
    const result: ScopeState[] = []
    for (const state of this.scopes.values()) {
      if (state.sourceId === sourceId)
        result.push(cloneScopeState(state))
    }
    result.sort((a, b) => a.scopeId.localeCompare(b.scopeId))
    return result
  }

  async saveScopeState(state: ScopeState): Promise<void> {
    this.scopes.set(this.makeScopeKey(state.sourceId, state.scopeId), cloneScopeState(state))
  }

  async applyBatch(mutation: FileIndexBatchMutation): Promise<FileIndexBatchResult> {
    const nowMs = mutation.nowMs ?? this.now()
    if (mutation.deleteUids) {
      for (const uid of mutation.deleteUids)
        this.entries.delete(uid)
    }
    if (mutation.upserts) {
      for (const entry of mutation.upserts)
        this.entries.set(entry.uid, cloneEntry(entry))
    }
    if (mutation.scopeStates) {
      for (const state of mutation.scopeStates)
        this.scopes.set(this.makeScopeKey(state.sourceId, state.scopeId), cloneScopeState(state))
    }

    const bucket = this.getOrCreateLogBucket(mutation.sourceId)
    const emitted: FileChangeEvent[] = []
    if (mutation.events && mutation.events.length > 0) {
      for (const raw of mutation.events) {
        bucket.headSeq += 1
        const event: FileChangeEvent = {
          ...raw,
          seq: bucket.headSeq,
          entry: raw.entry ? cloneEntry(raw.entry) : undefined,
          previousEntry: raw.previousEntry ? cloneEntry(raw.previousEntry) : undefined,
        }
        if (event.previousUid === undefined)
          delete event.previousUid
        if (event.entry === undefined)
          delete event.entry
        if (event.previousEntry === undefined)
          delete event.previousEntry
        bucket.events.push(event)
        emitted.push(cloneChangeEvent(event))
      }
      if (bucket.minAvailableSeq === 0 && bucket.events.length > 0)
        bucket.minAvailableSeq = bucket.events[0]!.seq
    }

    this.pruneBucket(bucket, this.policy.maxEvents, this.policy.maxAgeMs, nowMs)

    if (emitted.length > 0)
      this.notifyListeners(mutation.sourceId, bucket.headSeq)

    return {
      storeIncarnation: this.storeIncarnation,
      minAvailableSeq: bucket.minAvailableSeq,
      headSeq: bucket.headSeq,
      emittedEvents: emitted,
    }
  }

  async readChangesSince(sourceId: SourceId, afterSeq: number, limit: number): Promise<ChangeBatch> {
    const bucket = this.changeLogs.get(sourceId)
    if (!bucket) {
      return {
        storeIncarnation: this.storeIncarnation,
        minAvailableSeq: 0,
        headSeq: 0,
        events: [],
      }
    }
    const maxCount = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)
    const events: FileChangeEvent[] = []
    for (const event of bucket.events) {
      if (event.seq <= afterSeq)
        continue
      events.push(cloneChangeEvent(event))
      if (events.length >= maxCount)
        break
    }
    return {
      storeIncarnation: this.storeIncarnation,
      minAvailableSeq: bucket.minAvailableSeq,
      headSeq: bucket.headSeq,
      events,
    }
  }

  async pruneChangeLog(
    sourceId: SourceId,
    options?: { maxEvents?: number, maxAgeMs?: number, nowMs?: number },
  ): Promise<ChangeLogPruneResult> {
    const bucket = this.changeLogs.get(sourceId)
    if (!bucket) {
      return {
        minAvailableSeq: 0,
        headSeq: 0,
        prunedCount: 0,
      }
    }
    const maxEvents = options?.maxEvents !== undefined ? Math.max(0, Math.floor(options.maxEvents)) : this.policy.maxEvents
    const maxAgeMs = options?.maxAgeMs !== undefined ? Math.max(0, options.maxAgeMs) : this.policy.maxAgeMs
    const nowMs = options?.nowMs ?? this.now()
    const prunedCount = this.pruneBucket(bucket, maxEvents, maxAgeMs, nowMs)
    return {
      minAvailableSeq: bucket.minAvailableSeq,
      headSeq: bucket.headSeq,
      prunedCount,
    }
  }

  onChanges(listener: (sourceId: SourceId, headSeq: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async clearSource(sourceId: SourceId): Promise<{ storeIncarnation: string }> {
    for (const [uid, entry] of this.entries) {
      if (entry.sourceId === sourceId)
        this.entries.delete(uid)
    }
    for (const [key, state] of this.scopes) {
      if (state.sourceId === sourceId)
        this.scopes.delete(key)
    }
    this.changeLogs.delete(sourceId)
    this.storeIncarnation = generateIncarnation(this.storeIncarnation)
    return { storeIncarnation: this.storeIncarnation }
  }

  async clearAll(): Promise<{ storeIncarnation: string }> {
    this.entries.clear()
    this.scopes.clear()
    this.changeLogs.clear()
    this.storeIncarnation = generateIncarnation(this.storeIncarnation)
    return { storeIncarnation: this.storeIncarnation }
  }

  close(): void {
    this.listeners.clear()
  }

  private makeScopeKey(sourceId: SourceId, scopeId: string): string {
    return `${sourceId}\0${scopeId}`
  }

  private getOrCreateLogBucket(sourceId: SourceId): SourceLogBucket {
    let bucket = this.changeLogs.get(sourceId)
    if (!bucket) {
      bucket = { headSeq: 0, minAvailableSeq: 0, events: [] }
      this.changeLogs.set(sourceId, bucket)
    }
    return bucket
  }

  private pruneBucket(
    bucket: SourceLogBucket,
    maxEvents: number | undefined,
    maxAgeMs: number | undefined,
    nowMs: number,
  ): number {
    if (bucket.events.length === 0)
      return 0
    const beforeCount = bucket.events.length
    let dropCount = 0

    if (maxAgeMs !== undefined) {
      const cutoffMs = nowMs - maxAgeMs
      while (dropCount < bucket.events.length && bucket.events[dropCount]!.occurredAtMs < cutoffMs)
        dropCount += 1
    }

    if (maxEvents !== undefined && bucket.events.length - dropCount > maxEvents)
      dropCount = bucket.events.length - maxEvents

    if (dropCount > 0)
      bucket.events.splice(0, dropCount)

    if (bucket.events.length > 0)
      bucket.minAvailableSeq = bucket.events[0]!.seq
    else if (bucket.headSeq > 0)
      bucket.minAvailableSeq = bucket.headSeq + 1
    else
      bucket.minAvailableSeq = 0

    return beforeCount - bucket.events.length
  }

  private notifyListeners(sourceId: SourceId, headSeq: number): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(sourceId, headSeq)
      }
      catch {
        // Isolate subscriber errors from store mutations.
      }
    }
  }
}

export function createMemoryFileIndexStore(options?: MemoryFileIndexStoreOptions): MemoryFileIndexStore {
  return new MemoryFileIndexStore(options)
}
