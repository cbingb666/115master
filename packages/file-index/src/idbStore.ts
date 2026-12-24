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

export interface IdbKeyRangeFactory {
  only: (value: unknown) => IDBKeyRange
  bound: (lower: unknown, upper: unknown, lowerOpen?: boolean, upperOpen?: boolean) => IDBKeyRange
}

export interface IdbFileIndexStoreOptions {
  /** IndexedDB 数据库名；未指定时按 namespace 生成 `115master_file_index_${namespace}`。 */
  dbName?: string
  /** 账号或环境隔离命名空间，仅在未显式传入 dbName 时生效。 */
  namespace?: string
  /** 自定义 IndexedDB 工厂，默认读取 `globalThis.indexedDB`。 */
  idbFactory?: IDBFactory
  /** 自定义 IDBKeyRange 构造器，默认读取 `globalThis.IDBKeyRange`。 */
  keyRange?: IdbKeyRangeFactory
  changeLogPolicy?: StoreChangeLogPolicy
  now?: () => number
}

const DB_VERSION = 2
const DEFAULT_DB_PREFIX = '115master_file_index'

const STORE_META = 'meta'
const STORE_ENTRIES = 'entries'
const STORE_SCOPES = 'scopes'
const STORE_CHANGE_LOG = 'change_log'

const META_INCARNATION_KEY = 'storeIncarnation'
const INDEX_SOURCE_ID = 'sourceId'
const INDEX_SOURCE_PARENT = 'source_parent'
const INDEX_SOURCE_PARENT_KIND = 'source_parent_kind'
const INDEX_SOURCE_KIND = 'source_kind'
const INDEX_SOURCE_KIND_UID = 'source_kind_uid'

interface MetaIncarnationRecord {
  key: typeof META_INCARNATION_KEY
  value: string
}

interface MetaSeqRecord {
  key: string
  headSeq: number
  minAvailableSeq: number
}

interface IdbEntryRow extends IndexedEntry {
  parentKey: string
}

function toParentKey(parentNativeId: string | null): string {
  return parentNativeId === null ? 'r' : `p:${parentNativeId}`
}

function toIdbEntryRow(entry: IndexedEntry): IdbEntryRow {
  return {
    ...cloneEntry(entry),
    parentKey: toParentKey(entry.parentNativeId),
  }
}

function fromIdbEntryRow(row: IdbEntryRow): IndexedEntry {
  const { parentKey: _ignored, ...rest } = row
  return cloneEntry(rest)
}

function makeSeqMetaKey(sourceId: SourceId): string {
  return `seq:${sourceId}`
}

function toError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error)
    return error
  return new Error(fallbackMessage)
}

function requestToPromise<T>(request: IDBRequest<T>, fallbackMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(toError(request.error, fallbackMessage))
  })
}

function waitTransactionComplete(tx: IDBTransaction, fallbackMessage: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(toError(tx.error, fallbackMessage))
    tx.onabort = () => reject(toError(tx.error, `${fallbackMessage} (aborted)`))
  })
}

export class IdbFileIndexStore implements FileIndexStore {
  private readonly dbName: string
  private readonly idbFactory: IDBFactory | undefined
  private readonly keyRangeFactory: IdbKeyRangeFactory | undefined
  private readonly policy: { maxEvents: number | undefined, maxAgeMs: number | undefined }
  private readonly now: () => number
  private readonly listeners = new Set<(sourceId: SourceId, headSeq: number) => void>()
  private dbPromise: Promise<IDBDatabase> | undefined
  private openDb: IDBDatabase | undefined
  private cachedIncarnation: string | undefined
  private closed = false
  private openGeneration = 0

  constructor(options?: IdbFileIndexStoreOptions) {
    this.dbName = options?.dbName?.trim()
      || (options?.namespace?.trim() ? `${DEFAULT_DB_PREFIX}_${options.namespace.trim()}` : DEFAULT_DB_PREFIX)
    this.idbFactory = options?.idbFactory ?? globalThis.indexedDB
    this.keyRangeFactory = options?.keyRange ?? globalThis.IDBKeyRange
    this.policy = resolveChangeLogPolicy(options?.changeLogPolicy)
    this.now = options?.now ?? (() => Date.now())
  }

  async getStoreIncarnation(): Promise<string> {
    if (this.cachedIncarnation)
      return this.cachedIncarnation
    const db = await this.getDb()
    const existing = await this.readIncarnation(db)
    if (existing) {
      this.cachedIncarnation = existing
      return existing
    }
    return await this.ensureIncarnation(db)
  }

  async getEntry(uid: FileUid): Promise<IndexedEntry | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([STORE_ENTRIES], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(STORE_ENTRIES).get(uid) as IDBRequest<IdbEntryRow | undefined>,
      `Failed to read entry "${uid}" from IndexedDB.`,
    )
    return row ? fromIdbEntryRow(row) : undefined
  }

  async getEntries(uids: readonly FileUid[]): Promise<IndexedEntry[]> {
    if (uids.length === 0)
      return []
    const db = await this.getDb()
    const tx = db.transaction([STORE_ENTRIES], 'readonly')
    const store = tx.objectStore(STORE_ENTRIES)
    const rows = await Promise.all(
      uids.map(uid =>
        requestToPromise(
          store.get(uid) as IDBRequest<IdbEntryRow | undefined>,
          `Failed to read entry "${uid}" from IndexedDB.`,
        ),
      ),
    )
    const result: IndexedEntry[] = []
    for (const row of rows) {
      if (row)
        result.push(fromIdbEntryRow(row))
    }
    return result
  }

  async listEntriesBySource(sourceId: SourceId): Promise<IndexedEntry[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([STORE_ENTRIES], 'readonly')
    const index = tx.objectStore(STORE_ENTRIES).index(INDEX_SOURCE_ID)
    const rows = await requestToPromise(
      index.getAll(keyRange.only(sourceId)) as IDBRequest<IdbEntryRow[]>,
      `Failed to list entries for source "${sourceId}" from IndexedDB.`,
    )
    const result = rows.map(fromIdbEntryRow)
    result.sort(compareUidAsc)
    return result
  }

  async listSiblings(
    target: Pick<IndexedEntry, 'sourceId' | 'parentNativeId'>,
    kinds?: readonly EntryKind[],
  ): Promise<IndexedEntry[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([STORE_ENTRIES], 'readonly')
    const store = tx.objectStore(STORE_ENTRIES)
    const parentKey = toParentKey(target.parentNativeId)
    const kindSet = kinds && kinds.length > 0 ? [...new Set(kinds)] : undefined
    let rows: IdbEntryRow[]
    if (kindSet) {
      const index = store.index(INDEX_SOURCE_PARENT_KIND)
      const pages = await Promise.all(kindSet.map(kind =>
        requestToPromise(
          index.getAll(keyRange.only([target.sourceId, parentKey, kind])) as IDBRequest<IdbEntryRow[]>,
          `Failed to list siblings for source "${target.sourceId}" from IndexedDB.`,
        ),
      ))
      rows = pages.flat()
    }
    else {
      const index = store.index(INDEX_SOURCE_PARENT)
      rows = await requestToPromise(
        index.getAll(keyRange.only([target.sourceId, parentKey])) as IDBRequest<IdbEntryRow[]>,
        `Failed to list siblings for source "${target.sourceId}" from IndexedDB.`,
      )
    }
    const result = rows.map(fromIdbEntryRow)
    result.sort(compareUidAsc)
    return result
  }

  async listAllVideos(
    sourceId: SourceId,
    cursor?: string,
    limit?: number,
  ): Promise<{ items: IndexedEntry[], nextCursor?: string }> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const pageLimit = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)

    return await new Promise<{ items: IndexedEntry[], nextCursor?: string }>((resolve, reject) => {
      const tx = db.transaction([STORE_ENTRIES], 'readonly')
      const index = tx.objectStore(STORE_ENTRIES).index(INDEX_SOURCE_KIND_UID)
      const range = cursor !== undefined
        ? keyRange.bound([sourceId, 'video', cursor], [sourceId, 'video', '\uFFFF'], true, false)
        : keyRange.bound([sourceId, 'video', ''], [sourceId, 'video', '\uFFFF'], false, false)

      const collected: IndexedEntry[] = []
      const req = index.openCursor(range)
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) {
          resolve({ items: collected })
          return
        }
        if (collected.length < pageLimit) {
          collected.push(fromIdbEntryRow(cur.value as IdbEntryRow))
          cur.continue()
          return
        }
        const nextCursor = collected[collected.length - 1]?.uid
        resolve(nextCursor !== undefined ? { items: collected, nextCursor } : { items: collected })
      }
      req.onerror = () => reject(toError(req.error, `Failed to paginate videos for "${sourceId}" in IndexedDB.`))
    })
  }

  async queryEntries(query: FileIndexQuery): Promise<FileIndexQueryResult> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([STORE_ENTRIES], 'readonly')
    const store = tx.objectStore(STORE_ENTRIES)

    let rows: IdbEntryRow[]
    if (query.parentNativeId !== undefined) {
      rows = await requestToPromise(
        store.index(INDEX_SOURCE_PARENT).getAll(keyRange.only([query.sourceId, toParentKey(query.parentNativeId)])) as IDBRequest<IdbEntryRow[]>,
        'Failed to query entries by parent from IndexedDB.',
      )
    }
    else if (query.kinds && query.kinds.length === 1) {
      rows = await requestToPromise(
        store.index(INDEX_SOURCE_KIND).getAll(keyRange.only([query.sourceId, query.kinds[0]])) as IDBRequest<IdbEntryRow[]>,
        'Failed to query entries by kind from IndexedDB.',
      )
    }
    else {
      rows = await requestToPromise(
        store.index(INDEX_SOURCE_ID).getAll(keyRange.only(query.sourceId)) as IDBRequest<IdbEntryRow[]>,
        'Failed to query entries by source from IndexedDB.',
      )
    }

    const kindSet = query.kinds && query.kinds.length > 0 ? new Set(query.kinds) : undefined
    const nameNeedle = query.nameContains?.trim().toLowerCase()
    const matched: IndexedEntry[] = []

    for (const row of rows) {
      if (query.parentNativeId !== undefined && row.parentNativeId !== query.parentNativeId)
        continue
      if (kindSet && !kindSet.has(row.kind))
        continue
      if (nameNeedle && !row.name.toLowerCase().includes(nameNeedle))
        continue
      matched.push(fromIdbEntryRow(row))
    }

    matched.sort(compareUidAsc)
    const total = matched.length
    const offset = normalizeNonNegativeOffset(query.offset)
    const items = query.limit === undefined
      ? matched.slice(offset)
      : matched.slice(offset, offset + Math.max(0, Math.floor(query.limit)))
    return { items, total }
  }

  async getScopeState(sourceId: SourceId, scopeId: string): Promise<ScopeState | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([STORE_SCOPES], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(STORE_SCOPES).get([sourceId, scopeId]) as IDBRequest<ScopeState | undefined>,
      `Failed to get scope state "${scopeId}" from IndexedDB.`,
    )
    return row ? cloneScopeState(row) : undefined
  }

  async listScopeStates(sourceId: SourceId): Promise<ScopeState[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([STORE_SCOPES], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(STORE_SCOPES).index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId)) as IDBRequest<ScopeState[]>,
      `Failed to list scope states for "${sourceId}" from IndexedDB.`,
    )
    const result = rows.map(cloneScopeState)
    result.sort((a, b) => a.scopeId.localeCompare(b.scopeId))
    return result
  }

  async saveScopeState(state: ScopeState): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([STORE_SCOPES], 'readwrite')
    tx.objectStore(STORE_SCOPES).put(cloneScopeState(state))
    await waitTransactionComplete(tx, `Failed to save scope state "${state.scopeId}" to IndexedDB.`)
  }

  async applyBatch(mutation: FileIndexBatchMutation): Promise<FileIndexBatchResult> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const nowMs = mutation.nowMs ?? this.now()
    const seqMetaKey = makeSeqMetaKey(mutation.sourceId)

    const result = await new Promise<FileIndexBatchResult>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_ENTRIES, STORE_SCOPES, STORE_CHANGE_LOG], 'readwrite')
      const metaStore = tx.objectStore(STORE_META)
      const entriesStore = tx.objectStore(STORE_ENTRIES)
      const scopesStore = tx.objectStore(STORE_SCOPES)
      const changeLogStore = tx.objectStore(STORE_CHANGE_LOG)

      let storeIncarnation = this.cachedIncarnation ?? ''
      let headSeq = 0
      let minAvailableSeq = 0
      const emittedEvents: FileChangeEvent[] = []

      tx.oncomplete = () => {
        this.cachedIncarnation = storeIncarnation
        resolve({
          storeIncarnation,
          minAvailableSeq,
          headSeq,
          emittedEvents,
        })
      }
      tx.onerror = () => reject(toError(tx.error, 'IndexedDB applyBatch transaction failed.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB applyBatch transaction aborted.'))

      let pendingReads = 2
      let incRow: MetaIncarnationRecord | undefined
      let seqRow: MetaSeqRecord | undefined

      const onInitialReadsReady = () => {
        if (incRow?.value) {
          storeIncarnation = incRow.value
        }
        else if (!storeIncarnation) {
          storeIncarnation = generateIncarnation()
          metaStore.put({ key: META_INCARNATION_KEY, value: storeIncarnation } satisfies MetaIncarnationRecord)
        }
        else {
          metaStore.put({ key: META_INCARNATION_KEY, value: storeIncarnation } satisfies MetaIncarnationRecord)
        }

        headSeq = seqRow?.headSeq ?? 0
        minAvailableSeq = seqRow?.minAvailableSeq ?? 0

        if (mutation.deleteUids) {
          for (const uid of mutation.deleteUids)
            entriesStore.delete(uid)
        }

        if (mutation.upserts) {
          for (const entry of mutation.upserts)
            entriesStore.put(toIdbEntryRow(entry))
        }

        if (mutation.scopeStates) {
          for (const state of mutation.scopeStates)
            scopesStore.put(cloneScopeState(state))
        }

        if (mutation.events && mutation.events.length > 0) {
          for (const raw of mutation.events) {
            headSeq += 1
            const event: FileChangeEvent = {
              ...raw,
              seq: headSeq,
              entry: raw.entry ? cloneEntry(raw.entry) : undefined,
              previousEntry: raw.previousEntry ? cloneEntry(raw.previousEntry) : undefined,
            }
            if (event.previousUid === undefined)
              delete event.previousUid
            if (event.entry === undefined)
              delete event.entry
            if (event.previousEntry === undefined)
              delete event.previousEntry
            changeLogStore.put(event)
            emittedEvents.push(cloneChangeEvent(event))
          }
          if (minAvailableSeq === 0 && emittedEvents.length > 0)
            minAvailableSeq = emittedEvents[0]!.seq
        }

        this.pruneInTransaction(
          changeLogStore,
          metaStore,
          keyRange,
          mutation.sourceId,
          seqMetaKey,
          headSeq,
          minAvailableSeq,
          this.policy.maxEvents,
          this.policy.maxAgeMs,
          nowMs,
          (nextMinSeq) => {
            minAvailableSeq = nextMinSeq
          },
        )
      }

      const incReq = metaStore.get(META_INCARNATION_KEY) as IDBRequest<MetaIncarnationRecord | undefined>
      incReq.onsuccess = () => {
        incRow = incReq.result
        pendingReads -= 1
        if (pendingReads === 0)
          onInitialReadsReady()
      }

      const seqReq = metaStore.get(seqMetaKey) as IDBRequest<MetaSeqRecord | undefined>
      seqReq.onsuccess = () => {
        seqRow = seqReq.result
        pendingReads -= 1
        if (pendingReads === 0)
          onInitialReadsReady()
      }
    })

    if (result.emittedEvents.length > 0)
      this.notifyListeners(mutation.sourceId, result.headSeq)

    return result
  }

  async readChangesSince(sourceId: SourceId, afterSeq: number, limit: number): Promise<ChangeBatch> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const maxCount = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)
    const seqMetaKey = makeSeqMetaKey(sourceId)

    const snapshot = await new Promise<{ missingIncarnation?: boolean, batch: ChangeBatch }>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_CHANGE_LOG], 'readonly')
      const metaStore = tx.objectStore(STORE_META)
      const changeLogStore = tx.objectStore(STORE_CHANGE_LOG)

      let pendingReads = 2
      let incRow: MetaIncarnationRecord | undefined
      let seqRow: MetaSeqRecord | undefined

      const onMetaReady = () => {
        const headSeq = seqRow?.headSeq ?? 0
        const minAvailableSeq = seqRow?.minAvailableSeq ?? 0
        const storeIncarnation = incRow?.value

        if (!storeIncarnation && headSeq === 0) {
          resolve({
            missingIncarnation: true,
            batch: {
              storeIncarnation: '',
              minAvailableSeq: 0,
              headSeq: 0,
              events: [],
            },
          })
          return
        }

        const resolvedIncarnation = storeIncarnation ?? this.cachedIncarnation ?? ''
        if (storeIncarnation)
          this.cachedIncarnation = storeIncarnation

        if (headSeq === 0 || afterSeq >= headSeq) {
          resolve({
            batch: {
              storeIncarnation: resolvedIncarnation,
              minAvailableSeq,
              headSeq,
              events: [],
            },
          })
          return
        }

        const startSeq = Math.max(afterSeq + 1, minAvailableSeq)
        if (startSeq > headSeq) {
          resolve({
            batch: {
              storeIncarnation: resolvedIncarnation,
              minAvailableSeq,
              headSeq,
              events: [],
            },
          })
          return
        }

        const range = keyRange.bound([sourceId, startSeq], [sourceId, headSeq])
        const events: FileChangeEvent[] = []
        const cursorReq = changeLogStore.openCursor(range)
        cursorReq.onerror = () => reject(toError(cursorReq.error, `Failed to read change log for "${sourceId}".`))
        cursorReq.onsuccess = () => {
          const cur = cursorReq.result
          if (!cur || events.length >= maxCount) {
            resolve({
              batch: {
                storeIncarnation: resolvedIncarnation,
                minAvailableSeq,
                headSeq,
                events,
              },
            })
            return
          }
          events.push(cloneChangeEvent(cur.value as FileChangeEvent))
          if (events.length >= maxCount) {
            resolve({
              batch: {
                storeIncarnation: resolvedIncarnation,
                minAvailableSeq,
                headSeq,
                events,
              },
            })
            return
          }
          cur.continue()
        }
      }

      const incReq = metaStore.get(META_INCARNATION_KEY) as IDBRequest<MetaIncarnationRecord | undefined>
      incReq.onerror = () => reject(toError(incReq.error, 'Failed to read storeIncarnation from IndexedDB.'))
      incReq.onsuccess = () => {
        incRow = incReq.result
        pendingReads -= 1
        if (pendingReads === 0)
          onMetaReady()
      }

      const seqReq = metaStore.get(seqMetaKey) as IDBRequest<MetaSeqRecord | undefined>
      seqReq.onerror = () => reject(toError(seqReq.error, `Failed to read sequence metadata for "${sourceId}".`))
      seqReq.onsuccess = () => {
        seqRow = seqReq.result
        pendingReads -= 1
        if (pendingReads === 0)
          onMetaReady()
      }
    })

    if (snapshot.missingIncarnation) {
      const storeIncarnation = await this.ensureIncarnation(db)
      return {
        ...snapshot.batch,
        storeIncarnation,
      }
    }

    return snapshot.batch
  }

  async pruneChangeLog(
    sourceId: SourceId,
    options?: { maxEvents?: number, maxAgeMs?: number, nowMs?: number },
  ): Promise<ChangeLogPruneResult> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const seqMetaKey = makeSeqMetaKey(sourceId)
    const maxEvents = options?.maxEvents !== undefined ? Math.max(0, Math.floor(options.maxEvents)) : this.policy.maxEvents
    const maxAgeMs = options?.maxAgeMs !== undefined ? Math.max(0, options.maxAgeMs) : this.policy.maxAgeMs
    const nowMs = options?.nowMs ?? this.now()

    return await new Promise<ChangeLogPruneResult>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_CHANGE_LOG], 'readwrite')
      const metaStore = tx.objectStore(STORE_META)
      const changeLogStore = tx.objectStore(STORE_CHANGE_LOG)

      let headSeq = 0
      let minAvailableSeq = 0
      let prunedCount = 0

      tx.oncomplete = () => resolve({ minAvailableSeq, headSeq, prunedCount })
      tx.onerror = () => reject(toError(tx.error, `Failed to prune change log for "${sourceId}" in IndexedDB.`))
      tx.onabort = () => reject(toError(tx.error, `IndexedDB pruneChangeLog aborted for "${sourceId}".`))

      const seqReq = metaStore.get(seqMetaKey) as IDBRequest<MetaSeqRecord | undefined>
      seqReq.onsuccess = () => {
        const seqRow = seqReq.result
        if (!seqRow || seqRow.headSeq === 0)
          return
        headSeq = seqRow.headSeq
        minAvailableSeq = seqRow.minAvailableSeq
        this.pruneInTransaction(
          changeLogStore,
          metaStore,
          keyRange,
          sourceId,
          seqMetaKey,
          headSeq,
          minAvailableSeq,
          maxEvents,
          maxAgeMs,
          nowMs,
          (nextMinSeq, removed) => {
            minAvailableSeq = nextMinSeq
            prunedCount = removed
          },
        )
      }
    })
  }

  onChanges(listener: (sourceId: SourceId, headSeq: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async clearSource(sourceId: SourceId): Promise<{ storeIncarnation: string }> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const prevIncarnation = await this.getStoreIncarnation()
    const nextIncarnation = generateIncarnation(prevIncarnation)

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_ENTRIES, STORE_SCOPES, STORE_CHANGE_LOG], 'readwrite')
      const metaStore = tx.objectStore(STORE_META)
      const entriesStore = tx.objectStore(STORE_ENTRIES)
      const scopesStore = tx.objectStore(STORE_SCOPES)
      const changeLogStore = tx.objectStore(STORE_CHANGE_LOG)

      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(toError(tx.error, `Failed to clear source "${sourceId}" in IndexedDB.`))
      tx.onabort = () => reject(toError(tx.error, `IndexedDB clearSource aborted for "${sourceId}".`))

      const deleteBySourceCursor = (store: IDBObjectStore) => {
        const req = store.index(INDEX_SOURCE_ID).openCursor(keyRange.only(sourceId))
        req.onsuccess = () => {
          const cur = req.result
          if (!cur)
            return
          cur.delete()
          cur.continue()
        }
      }

      deleteBySourceCursor(entriesStore)
      deleteBySourceCursor(scopesStore)
      changeLogStore.delete(keyRange.bound([sourceId, 0], [sourceId, Number.MAX_SAFE_INTEGER]))
      metaStore.delete(makeSeqMetaKey(sourceId))
      metaStore.put({ key: META_INCARNATION_KEY, value: nextIncarnation } satisfies MetaIncarnationRecord)
    })

    this.cachedIncarnation = nextIncarnation
    return { storeIncarnation: nextIncarnation }
  }

  async clearAll(): Promise<{ storeIncarnation: string }> {
    const db = await this.getDb()
    const prevIncarnation = await this.getStoreIncarnation()
    const nextIncarnation = generateIncarnation(prevIncarnation)

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_ENTRIES, STORE_SCOPES, STORE_CHANGE_LOG], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(toError(tx.error, 'Failed to clear IndexedDB file index store.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB clearAll aborted.'))

      tx.objectStore(STORE_ENTRIES).clear()
      tx.objectStore(STORE_SCOPES).clear()
      tx.objectStore(STORE_CHANGE_LOG).clear()
      tx.objectStore(STORE_META).clear()
      tx.objectStore(STORE_META).put({ key: META_INCARNATION_KEY, value: nextIncarnation } satisfies MetaIncarnationRecord)
    })

    this.cachedIncarnation = nextIncarnation
    return { storeIncarnation: nextIncarnation }
  }

  close(): void {
    this.closed = true
    this.openGeneration += 1
    this.listeners.clear()
    if (this.openDb) {
      this.openDb.close()
      this.openDb = undefined
    }
    this.dbPromise = undefined
    this.cachedIncarnation = undefined
  }

  private requireKeyRange(): IdbKeyRangeFactory {
    if (!this.keyRangeFactory)
      throw new Error('IDBKeyRange is unavailable in current environment; provide options.keyRange.')
    return this.keyRangeFactory
  }

  private getDb(): Promise<IDBDatabase> {
    if (this.dbPromise)
      return this.dbPromise
    if (!this.idbFactory)
      return Promise.reject(new Error('IndexedDB is unavailable in current environment; provide options.idbFactory.'))

    this.closed = false
    const generation = this.openGeneration
    const factory = this.idbFactory
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const openReq = factory.open(this.dbName, DB_VERSION)
      openReq.onupgradeneeded = () => {
        const db = openReq.result
        const upgradeTx = openReq.transaction
        if (!db.objectStoreNames.contains(STORE_META))
          db.createObjectStore(STORE_META, { keyPath: 'key' })

        let entriesStore: IDBObjectStore | undefined
        if (!db.objectStoreNames.contains(STORE_ENTRIES))
          entriesStore = db.createObjectStore(STORE_ENTRIES, { keyPath: 'uid' })
        else if (upgradeTx)
          entriesStore = upgradeTx.objectStore(STORE_ENTRIES)
        if (entriesStore) {
          const ensureIndex = (name: string, keyPath: string | string[], unique = false) => {
            if (entriesStore!.indexNames?.contains?.(name))
              return
            try {
              entriesStore!.createIndex(name, keyPath, { unique })
            }
            catch {
              // Index already exists from an earlier schema version.
            }
          }
          ensureIndex(INDEX_SOURCE_ID, 'sourceId')
          ensureIndex(INDEX_SOURCE_PARENT, ['sourceId', 'parentKey'])
          ensureIndex(INDEX_SOURCE_PARENT_KIND, ['sourceId', 'parentKey', 'kind'])
          ensureIndex(INDEX_SOURCE_KIND, ['sourceId', 'kind'])
          ensureIndex(INDEX_SOURCE_KIND_UID, ['sourceId', 'kind', 'uid'], true)
        }

        if (!db.objectStoreNames.contains(STORE_SCOPES)) {
          const scopesStore = db.createObjectStore(STORE_SCOPES, { keyPath: ['sourceId', 'scopeId'] })
          scopesStore.createIndex(INDEX_SOURCE_ID, 'sourceId', { unique: false })
        }

        if (!db.objectStoreNames.contains(STORE_CHANGE_LOG)) {
          const changeLogStore = db.createObjectStore(STORE_CHANGE_LOG, { keyPath: ['sourceId', 'seq'] })
          changeLogStore.createIndex(INDEX_SOURCE_ID, 'sourceId', { unique: false })
        }
      }
      openReq.onsuccess = () => {
        const db = openReq.result
        if (this.closed || generation !== this.openGeneration) {
          db.close()
          reject(new Error(`IdbFileIndexStore "${this.dbName}" was closed before IndexedDB finished opening.`))
          return
        }
        this.openDb = db
        db.onversionchange = () => {
          db.close()
          if (this.openDb === db)
            this.openDb = undefined
          this.dbPromise = undefined
        }
        resolve(db)
      }
      openReq.onerror = () => {
        if (generation === this.openGeneration)
          this.dbPromise = undefined
        reject(toError(openReq.error, `Failed to open IndexedDB "${this.dbName}".`))
      }
    })
    return this.dbPromise
  }

  private async readIncarnation(db: IDBDatabase): Promise<string | undefined> {
    const tx = db.transaction([STORE_META], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(STORE_META).get(META_INCARNATION_KEY) as IDBRequest<MetaIncarnationRecord | undefined>,
      'Failed to read storeIncarnation from IndexedDB.',
    )
    return row?.value
  }

  private async ensureIncarnation(db: IDBDatabase): Promise<string> {
    const generated = generateIncarnation()
    const resolved = await new Promise<string>((resolve, reject) => {
      const tx = db.transaction([STORE_META], 'readwrite')
      const metaStore = tx.objectStore(STORE_META)
      let finalValue = generated
      tx.oncomplete = () => resolve(finalValue)
      tx.onerror = () => reject(toError(tx.error, 'Failed to initialize storeIncarnation in IndexedDB.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB storeIncarnation initialization aborted.'))

      const req = metaStore.get(META_INCARNATION_KEY) as IDBRequest<MetaIncarnationRecord | undefined>
      req.onsuccess = () => {
        if (req.result?.value) {
          finalValue = req.result.value
        }
        else {
          metaStore.put({ key: META_INCARNATION_KEY, value: generated } satisfies MetaIncarnationRecord)
        }
      }
    })
    this.cachedIncarnation = resolved
    return resolved
  }

  private pruneInTransaction(
    changeLogStore: IDBObjectStore,
    metaStore: IDBObjectStore,
    keyRange: IdbKeyRangeFactory,
    sourceId: SourceId,
    seqMetaKey: string,
    headSeq: number,
    currentMinSeq: number,
    maxEvents: number | undefined,
    maxAgeMs: number | undefined,
    nowMs: number,
    onDone: (nextMinSeq: number, prunedCount: number) => void,
  ): void {
    const availableCount = headSeq > 0 && currentMinSeq > 0 && currentMinSeq <= headSeq
      ? headSeq - currentMinSeq + 1
      : 0

    const writeSeqMeta = (nextMinSeq: number, removed: number) => {
      metaStore.put({
        key: seqMetaKey,
        headSeq,
        minAvailableSeq: nextMinSeq,
      } satisfies MetaSeqRecord)
      onDone(nextMinSeq, removed)
    }

    if (availableCount === 0) {
      writeSeqMeta(currentMinSeq, 0)
      return
    }

    if (maxAgeMs === undefined) {
      if (maxEvents === undefined || availableCount <= maxEvents) {
        writeSeqMeta(currentMinSeq, 0)
        return
      }
      const nextMinSeq = maxEvents === 0 ? headSeq + 1 : Math.max(currentMinSeq, headSeq - maxEvents + 1)
      const deleteUpper = nextMinSeq - 1
      if (deleteUpper >= currentMinSeq)
        changeLogStore.delete(keyRange.bound([sourceId, currentMinSeq], [sourceId, deleteUpper]))
      writeSeqMeta(nextMinSeq, Math.max(0, nextMinSeq - currentMinSeq))
      return
    }

    const cutoffMs = nowMs - maxAgeMs
    const countFloorSeq = maxEvents === undefined
      ? currentMinSeq
      : maxEvents === 0
        ? headSeq + 1
        : Math.max(currentMinSeq, headSeq - maxEvents + 1)

    let nextMinSeq = headSeq + 1
    let removed = 0
    const cursorReq = changeLogStore.openCursor(keyRange.bound([sourceId, currentMinSeq], [sourceId, headSeq]))
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result
      if (!cur) {
        writeSeqMeta(nextMinSeq, removed)
        return
      }
      const event = cur.value as FileChangeEvent
      if (event.seq < countFloorSeq || event.occurredAtMs < cutoffMs) {
        cur.delete()
        removed += 1
        cur.continue()
        return
      }
      nextMinSeq = event.seq
      writeSeqMeta(nextMinSeq, removed)
    }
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

export function createIdbFileIndexStore(options?: IdbFileIndexStoreOptions): IdbFileIndexStore {
  return new IdbFileIndexStore(options)
}
