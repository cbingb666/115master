import type {
  ContentHash,
  EntryKind,
  FileChangeType,
  FileIndexQuery,
  FileIndexQueryResult,
  FileIndexReader,
  FileIndexStore,
  FileSourceDeltaEvent,
  FileSourcePort,
  FileUid,
  IndexedEntry,
  LeaderGuardPort,
  MassDeleteGuardOptions,
  NewFileChangeEvent,
  ScopeState,
  SourceEntryInput,
  SourceId,
  SyncOptions,
  SyncScope,
  SyncSummary,
} from './types.ts'
import { createFileUid, MassDeleteGuardError } from './types.ts'
import { createAbortError, getDirPath, isPathWithin, normalizePosixPath } from './utils.ts'

export interface CreateFileIndexEngineOptions {
  source: FileSourcePort
  store: FileIndexStore
  leaderGuard?: LeaderGuardPort
  leaderLockKey?: string
  massDeleteGuard?: MassDeleteGuardOptions
  now?: () => number
}

export interface FileIndexEngine {
  readonly sourceId: SourceId
  syncFull: (scope: SyncScope, options?: SyncOptions) => Promise<SyncSummary>
  syncScopes: (scopes: readonly SyncScope[], options?: SyncOptions) => Promise<SyncSummary>
  syncDelta: (scope: SyncScope, options?: SyncOptions) => Promise<SyncSummary>
  queryEntries: (query: Omit<FileIndexQuery, 'sourceId'> & { sourceId?: SourceId }) => Promise<FileIndexQueryResult>
  clearSource: () => Promise<{ storeIncarnation: string }>
  asReader: () => FileIndexReader
  dispose: () => void
}

const DEFAULT_MASS_DELETE_MIN_ENTRIES = 100
const DEFAULT_MASS_DELETE_MAX_RATIO = 0.5

const WEAK_ETAG_RE = /^w\//i
const RELIABLE_HASH_ALGOS = new Set(['sha1', 'md5', 'quickxor', 'oshash'])

interface CombinedSignalHandle {
  signal: AbortSignal
  cleanup: () => void
}

function combineSignals(primary: AbortSignal, secondary?: AbortSignal): CombinedSignalHandle {
  if (!secondary)
    return { signal: primary, cleanup: () => {} }
  const controller = new AbortController()
  const onAbort = (source: AbortSignal) => {
    if (!controller.signal.aborted)
      controller.abort(source.reason)
  }
  if (primary.aborted) {
    controller.abort(primary.reason)
    return { signal: controller.signal, cleanup: () => {} }
  }
  if (secondary.aborted) {
    controller.abort(secondary.reason)
    return { signal: controller.signal, cleanup: () => {} }
  }
  const onPrimary = () => onAbort(primary)
  const onSecondary = () => onAbort(secondary)
  primary.addEventListener('abort', onPrimary, { once: true })
  secondary.addEventListener('abort', onSecondary, { once: true })
  return {
    signal: controller.signal,
    cleanup: () => {
      primary.removeEventListener('abort', onPrimary)
      secondary.removeEventListener('abort', onSecondary)
    },
  }
}

async function runWithLeaderGuard<T>(
  leaderGuard: LeaderGuardPort | undefined,
  lockKey: string,
  signal: AbortSignal,
  task: (leaderSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (signal.aborted)
    throw createAbortError(signal.reason)
  if (!leaderGuard)
    return await task(signal)

  return await new Promise<T>((resolve, reject) => {
    let settled = false
    let release: (() => void) | undefined
    let released = false

    function invokeRelease() {
      if (released || !release)
        return
      released = true
      try {
        release()
      }
      catch {
        // Ignore release errors after settlement.
      }
    }

    function onOuterAbort() {
      finish(() => reject(createAbortError(signal.reason)))
    }

    function finish(cb: () => void) {
      if (settled)
        return
      settled = true
      signal.removeEventListener('abort', onOuterAbort)
      invokeRelease()
      cb()
    }

    signal.addEventListener('abort', onOuterAbort, { once: true })

    try {
      const returnedRelease = leaderGuard.acquireLeader(lockKey, signal, async (leaderSignal) => {
        if (settled)
          return
        const combined = combineSignals(signal, leaderSignal)
        try {
          const result = await task(combined.signal)
          finish(() => resolve(result))
        }
        catch (error) {
          finish(() => reject(error))
        }
        finally {
          combined.cleanup()
        }
      })
      release = returnedRelease
      if (settled)
        invokeRelease()
    }
    catch (error) {
      finish(() => reject(error))
    }
  })
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value)
  if (Array.isArray(value))
    return `[${value.map(stableJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
}

function isSameContentHash(a: ContentHash | undefined, b: ContentHash | undefined): boolean {
  if (a === b)
    return true
  if (!a || !b)
    return false
  return a.algo === b.algo && a.value === b.value
}

function isSameExt(
  a: Readonly<Record<string, unknown>> | undefined,
  b: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (a === b)
    return true
  if (!a || !b)
    return false
  return stableJson(a) === stableJson(b)
}

function isSameParentLocation(prev: IndexedEntry, next: IndexedEntry): boolean {
  if (prev.parentNativeId !== next.parentNativeId)
    return false
  if (prev.path !== undefined && next.path !== undefined)
    return getDirPath(prev.path) === getDirPath(next.path)
  return true
}

function classifyExistingEntryChange(prev: IndexedEntry, next: IndexedEntry): FileChangeType | null {
  const isFile = prev.kind !== 'directory' && next.kind !== 'directory'
  let contentChanged = false

  if (isFile) {
    if (prev.sizeBytes !== next.sizeBytes) {
      contentChanged = true
    }
    else if (prev.contentHash && next.contentHash && prev.contentHash.algo === next.contentHash.algo) {
      contentChanged = prev.contentHash.value !== next.contentHash.value
    }
    else if (prev.modifiedAtMs !== next.modifiedAtMs) {
      contentChanged = true
    }
  }

  if (contentChanged)
    return 'replaced'

  const parentMoved = !isSameParentLocation(prev, next)
    || (prev.path !== next.path && prev.name === next.name)
  if (parentMoved)
    return 'moved'

  if (prev.name !== next.name)
    return 'renamed'

  if (
    prev.kind !== next.kind
    || prev.sizeBytes !== next.sizeBytes
    || prev.modifiedAtMs !== next.modifiedAtMs
    || prev.path !== next.path
    || !isSameContentHash(prev.contentHash, next.contentHash)
    || !isSameExt(prev.ext, next.ext)
  ) {
    return 'updated'
  }

  return null
}

function getReliableContentKey(entry: IndexedEntry): string | null {
  if (entry.kind === 'directory' || !entry.contentHash)
    return null
  const raw = entry.contentHash.value.trim()
  if (!raw)
    return null

  if (RELIABLE_HASH_ALGOS.has(entry.contentHash.algo))
    return `${entry.sizeBytes}::${entry.contentHash.algo}::${raw.toLowerCase()}`

  if (entry.contentHash.algo === 'etag') {
    if (WEAK_ETAG_RE.test(raw))
      return null
    const unquoted = raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2
      ? raw.slice(1, -1).trim()
      : raw
    if (!unquoted)
      return null
    return `${entry.sizeBytes}::etag::${unquoted}`
  }

  return null
}

function coalescePathSourceMoves(
  sourceId: SourceId,
  addedEntries: readonly IndexedEntry[],
  deletedEntries: readonly IndexedEntry[],
  nowMs: number,
): {
  remainingAdded: IndexedEntry[]
  remainingDeleted: IndexedEntry[]
  coalescedEvents: NewFileChangeEvent[]
} {
  if (addedEntries.length === 0 || deletedEntries.length === 0) {
    return {
      remainingAdded: [...addedEntries],
      remainingDeleted: [...deletedEntries],
      coalescedEvents: [],
    }
  }

  const deletedByKey = new Map<string, IndexedEntry[]>()
  for (const entry of deletedEntries) {
    const key = getReliableContentKey(entry)
    if (!key)
      continue
    const list = deletedByKey.get(key)
    if (list)
      list.push(entry)
    else
      deletedByKey.set(key, [entry])
  }

  const addedByKey = new Map<string, IndexedEntry[]>()
  for (const entry of addedEntries) {
    const key = getReliableContentKey(entry)
    if (!key)
      continue
    const list = addedByKey.get(key)
    if (list)
      list.push(entry)
    else
      addedByKey.set(key, [entry])
  }

  const matchedAddedUids = new Set<FileUid>()
  const matchedDeletedUids = new Set<FileUid>()
  const coalescedEvents: NewFileChangeEvent[] = []

  for (const [key, deletedGroup] of deletedByKey) {
    if (deletedGroup.length !== 1)
      continue
    const addedGroup = addedByKey.get(key)
    if (!addedGroup || addedGroup.length !== 1)
      continue
    const prev = deletedGroup[0]!
    const next = addedGroup[0]!
    matchedDeletedUids.add(prev.uid)
    matchedAddedUids.add(next.uid)
    const changeKind: FileChangeType = isSameParentLocation(prev, next) ? 'renamed' : 'moved'
    coalescedEvents.push({
      sourceId,
      uid: next.uid,
      previousUid: prev.uid,
      kind: changeKind,
      entry: next,
      previousEntry: prev,
      occurredAtMs: nowMs,
    })
  }

  return {
    remainingAdded: addedEntries.filter(entry => !matchedAddedUids.has(entry.uid)),
    remainingDeleted: deletedEntries.filter(entry => !matchedDeletedUids.has(entry.uid)),
    coalescedEvents,
  }
}

function kindsCover(broader: readonly EntryKind[] | undefined, narrower: readonly EntryKind[] | undefined): boolean {
  if (!broader || broader.length === 0)
    return true
  if (!narrower || narrower.length === 0)
    return false
  const set = new Set(broader)
  return narrower.every(kind => set.has(kind))
}

function isScopeCoveredBy(
  ancestor: SyncScope,
  candidate: SyncScope,
  parentByNativeId: ReadonlyMap<string, string | null>,
): boolean {
  if (!kindsCover(ancestor.kinds, candidate.kinds))
    return false

  const ancestorRecursive = ancestor.recursive !== false
  const candidateRecursive = candidate.recursive !== false

  if (ancestor.rootNativeId === candidate.rootNativeId) {
    if (ancestorRecursive || !candidateRecursive)
      return true
    return false
  }

  if (!ancestorRecursive)
    return false

  if (ancestor.rootPath !== undefined && candidate.rootPath !== undefined) {
    const normAncestor = normalizePosixPath(ancestor.rootPath)
    const normCandidate = normalizePosixPath(candidate.rootPath)
    if (normAncestor && normCandidate && isPathWithin(normCandidate, normAncestor))
      return true
  }

  const visited = new Set<string>()
  let current: string | null | undefined = candidate.rootNativeId
  while (current !== null && current !== undefined && !visited.has(current)) {
    visited.add(current)
    const parent = parentByNativeId.get(current)
    if (parent === ancestor.rootNativeId)
      return true
    current = parent
  }

  return false
}

export function mergeOverlappingScopes(
  scopes: readonly SyncScope[],
  existingEntries: readonly IndexedEntry[] = [],
): SyncScope[] {
  if (scopes.length <= 1)
    return [...scopes]

  const parentByNativeId = new Map<string, string | null>()
  for (const entry of existingEntries)
    parentByNativeId.set(entry.nativeId, entry.parentNativeId)

  const kept: SyncScope[] = []
  for (let i = 0; i < scopes.length; i += 1) {
    const candidate = scopes[i]!
    let covered = false
    for (let j = 0; j < scopes.length; j += 1) {
      if (i === j)
        continue
      const other = scopes[j]!
      if (!isScopeCoveredBy(other, candidate, parentByNativeId))
        continue
      const mutual = isScopeCoveredBy(candidate, other, parentByNativeId)
      if (!mutual || j < i) {
        covered = true
        break
      }
    }
    if (!covered)
      kept.push(candidate)
  }

  return kept
}

function scopeCoversKind(scope: SyncScope, kind: EntryKind): boolean {
  if (!scope.kinds || scope.kinds.length === 0)
    return true
  return scope.kinds.includes(kind)
}

function areScopeKindsHomogeneous(scopes: readonly SyncScope[]): boolean {
  if (scopes.length <= 1)
    return true
  const normalizeKey = (kinds: readonly EntryKind[] | undefined): string => {
    if (!kinds || kinds.length === 0)
      return '*'
    return [...new Set(kinds)].sort().join(',')
  }
  const firstKey = normalizeKey(scopes[0]!.kinds)
  return scopes.every(scope => normalizeKey(scope.kinds) === firstKey)
}

function intersectScopeKinds(scopes: readonly SyncScope[]): Set<EntryKind> | undefined {
  let intersection: Set<EntryKind> | undefined
  for (const scope of scopes) {
    if (!scope.kinds || scope.kinds.length === 0)
      continue
    const scopeSet = new Set(scope.kinds)
    if (!intersection) {
      intersection = scopeSet
      continue
    }
    for (const kind of [...intersection]) {
      if (!scopeSet.has(kind))
        intersection.delete(kind)
    }
  }
  return intersection
}

function isEntryInScope(
  entry: IndexedEntry,
  scope: SyncScope,
  parentByNativeId: ReadonlyMap<string, string | null>,
): boolean {
  if (scope.rootPath !== undefined && entry.path !== undefined)
    return isPathWithin(entry.path, scope.rootPath)

  if (entry.nativeId === scope.rootNativeId || entry.parentNativeId === scope.rootNativeId)
    return true

  if (scope.recursive === false)
    return false

  const visited = new Set<string>()
  let current: string | null | undefined = entry.parentNativeId
  while (current !== null && current !== undefined && !visited.has(current)) {
    visited.add(current)
    if (current === scope.rootNativeId)
      return true
    current = parentByNativeId.get(current)
  }

  return false
}

function toIndexedEntry(
  sourceId: SourceId,
  input: SourceEntryInput,
  scanEpoch: number,
): IndexedEntry {
  const entry: IndexedEntry = {
    uid: createFileUid(sourceId, input.nativeId),
    sourceId,
    nativeId: input.nativeId,
    parentNativeId: input.parentNativeId,
    name: input.name,
    kind: input.kind,
    sizeBytes: input.sizeBytes,
    modifiedAtMs: input.modifiedAtMs,
    scanEpoch,
  }
  if (input.path !== undefined)
    entry.path = input.path
  if (input.contentHash !== undefined)
    entry.contentHash = { algo: input.contentHash.algo, value: input.contentHash.value }
  if (input.ext !== undefined)
    entry.ext = input.ext
  return entry
}

function createEmptyCounts(): Record<FileChangeType, number> {
  return {
    added: 0,
    updated: 0,
    renamed: 0,
    moved: 0,
    replaced: 0,
    deleted: 0,
  }
}

export function createFileIndexEngine(options: CreateFileIndexEngineOptions): FileIndexEngine {
  const { source, store, leaderGuard } = options
  const sourceId = source.sourceId
  const leaderLockKey = options.leaderLockKey ?? `file-index:${sourceId}`
  const now = options.now ?? (() => Date.now())
  const guardEnabled = options.massDeleteGuard?.enabled !== false
  const guardMinEntries = options.massDeleteGuard?.minEntries ?? DEFAULT_MASS_DELETE_MIN_ENTRIES
  const guardMaxRatio = options.massDeleteGuard?.maxDeleteRatio ?? DEFAULT_MASS_DELETE_MAX_RATIO

  const disposeController = new AbortController()

  function assertScopeBelongsToSource(scope: SyncScope): void {
    if (scope.sourceId !== sourceId)
      throw new Error(`Scope "${scope.id}" belongs to source "${scope.sourceId}", expected "${sourceId}".`)
  }

  async function fetchScopesEntries(
    scopes: readonly SyncScope[],
    nextEpoch: number,
    syncOptions: SyncOptions | undefined,
    signal: AbortSignal,
  ): Promise<Map<FileUid, IndexedEntry>> {
    const fetchedByUid = new Map<FileUid, IndexedEntry>()
    let fetchedTotal = 0
    let fetchedVideoTotal = 0
    /** 多作用域最多 2 路并行（与 drive115:list 声明并发上限一致），底层适配层仍串行执行节拍 */
    const results: Array<Map<FileUid, IndexedEntry> | undefined> = scopes.map(() => undefined)
    let nextScopeIndex = 0
    let firstError: unknown

    async function fetchScope(scope: SyncScope): Promise<Map<FileUid, IndexedEntry>> {
      const entries = new Map<FileUid, IndexedEntry>()
      let cursor: string | undefined
      let pageIndex = 0
      const seenCursors = new Set<string>()

      while (true) {
        if (signal.aborted)
          throw createAbortError(signal.reason)

        const page = await source.listEntries({
          rootNativeId: scope.rootNativeId,
          recursive: scope.recursive !== false,
          cursor,
          pageSize: syncOptions?.pageSize,
          kinds: scope.kinds,
          signal,
        })

        if (signal.aborted)
          throw createAbortError(signal.reason)

        let pageVideoCount = 0
        for (const item of page.items) {
          const entry = toIndexedEntry(sourceId, item, nextEpoch)
          if (entry.kind === 'video')
            pageVideoCount += 1
          entries.set(entry.uid, entry)
        }

        fetchedTotal += page.items.length
        fetchedVideoTotal += pageVideoCount
        syncOptions?.onPageFetched?.({
          scopeId: scope.id,
          pageIndex,
          pageCount: page.items.length,
          fetchedTotal,
          fetchedVideoTotal,
          totalHint: page.totalHint,
        })

        pageIndex += 1
        if (!page.nextCursor)
          break
        if (seenCursors.has(page.nextCursor))
          throw new Error(`Duplicate pagination cursor "${page.nextCursor}" while listing scope "${scope.id}".`)
        seenCursors.add(page.nextCursor)
        cursor = page.nextCursor
      }

      return entries
    }

    async function worker(): Promise<void> {
      while (!firstError) {
        const index = nextScopeIndex
        nextScopeIndex += 1
        if (index >= scopes.length)
          return
        try {
          results[index] = await fetchScope(scopes[index]!)
        }
        catch (error) {
          firstError ??= error
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(2, scopes.length) }, () => worker()))
    if (firstError)
      throw firstError

    for (const scopeEntries of results) {
      if (!scopeEntries)
        continue
      for (const [uid, entry] of scopeEntries)
        fetchedByUid.set(uid, entry)
    }

    return fetchedByUid
  }

  function buildEventsFromDiff(
    fetchedEntries: readonly IndexedEntry[],
    existingByUid: ReadonlyMap<FileUid, IndexedEntry>,
    staleEntries: readonly IndexedEntry[],
    nowMs: number,
  ): NewFileChangeEvent[] {
    const addedEntries: IndexedEntry[] = []
    const inPlaceEvents: NewFileChangeEvent[] = []

    for (const next of fetchedEntries) {
      const prev = existingByUid.get(next.uid)
      if (!prev) {
        addedEntries.push(next)
        continue
      }
      const changeKind = classifyExistingEntryChange(prev, next)
      if (changeKind) {
        inPlaceEvents.push({
          sourceId,
          uid: next.uid,
          kind: changeKind,
          entry: next,
          previousEntry: prev,
          occurredAtMs: nowMs,
        })
      }
    }

    let remainingAdded = addedEntries
    let remainingDeleted = [...staleEntries]
    let coalescedEvents: NewFileChangeEvent[] = []

    if (!source.capabilities.stableNativeId) {
      const coalesced = coalescePathSourceMoves(sourceId, addedEntries, staleEntries, nowMs)
      remainingAdded = coalesced.remainingAdded
      remainingDeleted = coalesced.remainingDeleted
      coalescedEvents = coalesced.coalescedEvents
    }

    const events: NewFileChangeEvent[] = [...inPlaceEvents, ...coalescedEvents]

    for (const entry of remainingAdded) {
      events.push({
        sourceId,
        uid: entry.uid,
        kind: 'added',
        entry,
        occurredAtMs: nowMs,
      })
    }

    for (const entry of remainingDeleted) {
      events.push({
        sourceId,
        uid: entry.uid,
        kind: 'deleted',
        previousEntry: entry,
        occurredAtMs: nowMs,
      })
    }

    return events
  }

  async function executeFullSyncLocked(
    scopes: readonly SyncScope[],
    mode: 'full' | 'delta_fallback_full',
    sourceWideSweep: boolean,
    syncOptions: SyncOptions | undefined,
    signal: AbortSignal,
  ): Promise<SyncSummary> {
    const [existingEntries, existingScopeStates] = await Promise.all([
      store.listEntriesBySource(sourceId),
      store.listScopeStates(sourceId),
    ])

    const mergedScopes = scopes.length > 1
      ? mergeOverlappingScopes(scopes, existingEntries)
      : [...scopes]

    let maxEpoch = 0
    for (const state of existingScopeStates) {
      if (state.committedEpoch > maxEpoch)
        maxEpoch = state.committedEpoch
    }
    for (const entry of existingEntries) {
      if (entry.scanEpoch > maxEpoch)
        maxEpoch = entry.scanEpoch
    }
    const nextEpoch = maxEpoch + 1

    const fetchedByUid = await fetchScopesEntries(mergedScopes, nextEpoch, syncOptions, signal)
    const fetchedEntries = [...fetchedByUid.values()]

    const existingByUid = new Map<FileUid, IndexedEntry>()
    const parentByNativeId = new Map<string, string | null>()
    for (const entry of existingEntries) {
      existingByUid.set(entry.uid, entry)
      parentByNativeId.set(entry.nativeId, entry.parentNativeId)
    }

    const hasAnyPath = existingEntries.some(entry => entry.path !== undefined)
    const canPartitionScope = (scope: SyncScope): boolean => {
      const canPartitionByPath = scope.rootPath !== undefined && hasAnyPath
      const canPartitionByTree = existingEntries.some(
        entry => entry.nativeId === scope.rootNativeId || entry.parentNativeId === scope.rootNativeId,
      )
      return canPartitionByPath || canPartitionByTree
    }

    let eligibleExisting: IndexedEntry[]
    if (sourceWideSweep) {
      if (areScopeKindsHomogeneous(mergedScopes)) {
        const sharedKinds = mergedScopes[0]?.kinds
        const kindSet = sharedKinds && sharedKinds.length > 0 ? new Set(sharedKinds) : undefined
        eligibleExisting = kindSet
          ? existingEntries.filter(entry => kindSet.has(entry.kind))
          : existingEntries
      }
      else {
        const partitionableScopes = mergedScopes.filter(canPartitionScope)
        const commonKinds = intersectScopeKinds(mergedScopes)
        eligibleExisting = existingEntries.filter((entry) => {
          const matchingScopes = partitionableScopes.filter(scope =>
            isEntryInScope(entry, scope, parentByNativeId),
          )
          if (matchingScopes.length > 0)
            return matchingScopes.some(scope => scopeCoversKind(scope, entry.kind))
          return commonKinds ? commonKinds.has(entry.kind) : true
        })
      }
    }
    else {
      const targetScope = mergedScopes[0]!
      const otherScopesExist = existingScopeStates.some(state => state.scopeId !== targetScope.id)
      const kindSet = targetScope.kinds && targetScope.kinds.length > 0 ? new Set(targetScope.kinds) : undefined

      if (!otherScopesExist) {
        eligibleExisting = kindSet
          ? existingEntries.filter(entry => kindSet.has(entry.kind))
          : existingEntries
      }
      else {
        const scoped = canPartitionScope(targetScope)
          ? existingEntries.filter(entry => isEntryInScope(entry, targetScope, parentByNativeId))
          : []
        eligibleExisting = kindSet
          ? scoped.filter(entry => kindSet.has(entry.kind))
          : scoped
      }
    }

    const staleEntries = eligibleExisting.filter(entry => !fetchedByUid.has(entry.uid))
    const existingCount = eligibleExisting.length
    const staleCount = staleEntries.length

    if (
      guardEnabled
      && !syncOptions?.forcePrune
      && existingCount >= guardMinEntries
      && staleCount / existingCount > guardMaxRatio
    ) {
      throw new MassDeleteGuardError({
        sourceId,
        existingCount,
        staleCount,
        ratio: staleCount / existingCount,
        threshold: guardMaxRatio,
        minEntries: guardMinEntries,
      })
    }

    const nowMs = now()
    const events = buildEventsFromDiff(fetchedEntries, existingByUid, staleEntries, nowMs)
    const prevScopeById = new Map<string, ScopeState>(
      existingScopeStates.map(state => [state.scopeId, state]),
    )
    const nextScopeStates: ScopeState[] = mergedScopes.map((scope) => {
      const prev = prevScopeById.get(scope.id)
      const state: ScopeState = {
        scopeId: scope.id,
        sourceId,
        rootNativeId: scope.rootNativeId,
        committedEpoch: nextEpoch,
        lastFullSyncAtMs: nowMs,
        updatedAtMs: nowMs,
      }
      if (scope.rootPath !== undefined)
        state.rootPath = scope.rootPath
      if (scope.label !== undefined)
        state.label = scope.label
      if (mode === 'full' && prev?.deltaCursor !== undefined)
        state.deltaCursor = prev.deltaCursor
      if (prev?.lastDeltaSyncAtMs !== undefined)
        state.lastDeltaSyncAtMs = prev.lastDeltaSyncAtMs
      return state
    })

    const batchResult = await store.applyBatch({
      sourceId,
      upserts: fetchedEntries,
      deleteUids: staleEntries.map(entry => entry.uid),
      events,
      scopeStates: nextScopeStates,
      nowMs,
    })

    const counts = createEmptyCounts()
    for (const event of batchResult.emittedEvents)
      counts[event.kind] += 1

    return {
      mode,
      sourceId,
      scopeIds: mergedScopes.map(scope => scope.id),
      committedEpoch: nextEpoch,
      scannedCount: fetchedEntries.length,
      ...counts,
      headSeq: batchResult.headSeq,
      storeIncarnation: batchResult.storeIncarnation,
    }
  }

  async function syncFull(scope: SyncScope, syncOptions?: SyncOptions): Promise<SyncSummary> {
    assertScopeBelongsToSource(scope)
    const combined = combineSignals(disposeController.signal, syncOptions?.signal)
    try {
      return await runWithLeaderGuard(
        leaderGuard,
        leaderLockKey,
        combined.signal,
        leaderSignal => executeFullSyncLocked([scope], 'full', false, syncOptions, leaderSignal),
      )
    }
    finally {
      combined.cleanup()
    }
  }

  async function syncScopes(scopes: readonly SyncScope[], syncOptions?: SyncOptions): Promise<SyncSummary> {
    if (scopes.length === 0)
      throw new Error('syncScopes requires at least one SyncScope.')
    for (const scope of scopes)
      assertScopeBelongsToSource(scope)
    const combined = combineSignals(disposeController.signal, syncOptions?.signal)
    try {
      return await runWithLeaderGuard(
        leaderGuard,
        leaderLockKey,
        combined.signal,
        leaderSignal => executeFullSyncLocked(scopes, 'full', true, syncOptions, leaderSignal),
      )
    }
    finally {
      combined.cleanup()
    }
  }

  async function syncDelta(scope: SyncScope, syncOptions?: SyncOptions): Promise<SyncSummary> {
    assertScopeBelongsToSource(scope)
    const combined = combineSignals(disposeController.signal, syncOptions?.signal)

    try {
      return await runWithLeaderGuard(
        leaderGuard,
        leaderLockKey,
        combined.signal,
        async (leaderSignal) => {
          if (!source.capabilities.incrementalDelta || !source.listDelta)
            return await executeFullSyncLocked([scope], 'delta_fallback_full', false, syncOptions, leaderSignal)

          let scopeState = await store.getScopeState(sourceId, scope.id)
          let cursor = scopeState?.deltaCursor
          const committedEpoch = scopeState?.committedEpoch ?? 0
          const counts = createEmptyCounts()
          let scannedCount = 0
          let headSeq = 0
          let storeIncarnation = await store.getStoreIncarnation()

          while (true) {
            if (leaderSignal.aborted)
              throw createAbortError(leaderSignal.reason)

            const page = await source.listDelta({
              cursor,
              scopeId: scope.id,
              rootNativeId: scope.rootNativeId,
              signal: leaderSignal,
            })

            if (leaderSignal.aborted)
              throw createAbortError(leaderSignal.reason)

            if (page.resetRequired)
              return await executeFullSyncLocked([scope], 'delta_fallback_full', false, syncOptions, leaderSignal)

            /** Fold events per nativeId in order within the delta page. */
            const foldedByNativeId = new Map<string, FileSourceDeltaEvent>()
            for (const rawEvent of page.events)
              foldedByNativeId.set(rawEvent.nativeId, rawEvent)

            const affectedUids: FileUid[] = []
            for (const nativeId of foldedByNativeId.keys())
              affectedUids.push(createFileUid(sourceId, nativeId))

            const existingEntries = affectedUids.length > 0
              ? await store.getEntries(affectedUids)
              : []
            const existingByUid = new Map<FileUid, IndexedEntry>(
              existingEntries.map(entry => [entry.uid, entry]),
            )

            const upserts: IndexedEntry[] = []
            const deleteUids: FileUid[] = []
            const deletedEntries: IndexedEntry[] = []

            for (const [nativeId, deltaEvent] of foldedByNativeId) {
              const uid = createFileUid(sourceId, nativeId)
              if (deltaEvent.type === 'delete') {
                const prev = existingByUid.get(uid)
                if (prev) {
                  deleteUids.push(uid)
                  deletedEntries.push(prev)
                }
                continue
              }
              if (!deltaEvent.entry)
                throw new Error(`Delta upsert event for nativeId "${nativeId}" is missing entry payload.`)
              const nextEntry = toIndexedEntry(
                sourceId,
                { ...deltaEvent.entry, nativeId },
                committedEpoch,
              )
              upserts.push(nextEntry)
            }

            const nowMs = now()
            const events = buildEventsFromDiff(upserts, existingByUid, deletedEntries, nowMs)
            const nextScopeState: ScopeState = {
              scopeId: scope.id,
              sourceId,
              rootNativeId: scope.rootNativeId,
              committedEpoch,
              deltaCursor: page.nextCursor,
              lastDeltaSyncAtMs: nowMs,
              updatedAtMs: nowMs,
            }
            if (scope.rootPath !== undefined)
              nextScopeState.rootPath = scope.rootPath
            else if (scopeState?.rootPath !== undefined)
              nextScopeState.rootPath = scopeState.rootPath
            if (scope.label !== undefined)
              nextScopeState.label = scope.label
            else if (scopeState?.label !== undefined)
              nextScopeState.label = scopeState.label
            if (scopeState?.lastFullSyncAtMs !== undefined)
              nextScopeState.lastFullSyncAtMs = scopeState.lastFullSyncAtMs

            const batchResult = await store.applyBatch({
              sourceId,
              upserts,
              deleteUids,
              events,
              scopeStates: [nextScopeState],
              nowMs,
            })

            scopeState = nextScopeState
            scannedCount += page.events.length
            headSeq = batchResult.headSeq
            storeIncarnation = batchResult.storeIncarnation
            for (const event of batchResult.emittedEvents)
              counts[event.kind] += 1

            if (!page.hasMore) {
              cursor = page.nextCursor
              break
            }
            if (page.nextCursor === cursor)
              throw new Error(`Delta pagination cursor "${page.nextCursor}" did not advance while hasMore is true.`)
            cursor = page.nextCursor
          }

          return {
            mode: 'delta',
            sourceId,
            scopeIds: [scope.id],
            committedEpoch,
            scannedCount,
            ...counts,
            headSeq,
            storeIncarnation,
            deltaCursor: cursor,
          }
        },
      )
    }
    finally {
      combined.cleanup()
    }
  }

  async function queryEntries(
    query: Omit<FileIndexQuery, 'sourceId'> & { sourceId?: SourceId },
  ): Promise<FileIndexQueryResult> {
    return await store.queryEntries({
      ...query,
      sourceId: query.sourceId ?? sourceId,
    })
  }

  async function clearSource(): Promise<{ storeIncarnation: string }> {
    return await runWithLeaderGuard(
      leaderGuard,
      leaderLockKey,
      disposeController.signal,
      async () => await store.clearSource(sourceId),
    )
  }

  function asReader(): FileIndexReader {
    return Object.freeze({
      getEntry: (uid: FileUid) => store.getEntry(uid),
      listSiblings: (
        target: Pick<IndexedEntry, 'sourceId' | 'parentNativeId'>,
        kinds?: readonly EntryKind[],
      ) => store.listSiblings(target, kinds),
      listAllVideos: (targetSourceId: SourceId, cursor?: string, limit?: number) =>
        store.listAllVideos(targetSourceId, cursor, limit),
      readChangesSince: (targetSourceId: SourceId, afterSeq: number, limit: number) =>
        store.readChangesSince(targetSourceId, afterSeq, limit),
      onChanges: (listener: (changedSourceId: SourceId, headSeq: number) => void) =>
        store.onChanges(listener),
    })
  }

  function dispose(): void {
    if (!disposeController.signal.aborted)
      disposeController.abort(createAbortError('FileIndexEngine disposed.'))
  }

  return {
    sourceId,
    syncFull,
    syncScopes,
    syncDelta,
    queryEntries,
    clearSource,
    asReader,
    dispose,
  }
}
