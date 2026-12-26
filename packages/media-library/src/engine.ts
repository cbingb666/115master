import type { FileChangeEvent, FileUid, IndexedEntry, SourceId } from '@115master/file-index'
import type { ScrapableMediaCategory, ScrapePolicy, ScrapePriority } from '@115master/movie-source'
import type {
  AuditQuery,
  AuditQueryResult,
  FolderBindingSummary,
  ForegroundLookupResult,
  GcResult,
  LibraryCounts,
  ManualOverride,
  MediaBinding,
  MediaKey,
  MediaLibraryEngine,
  MediaLibraryEngineOptions,
  MediaLibrarySettingsRow,
  MediaLibrarySnapshot,
  MediaRecordRow,
  MediaVersionGroup,
  ReconcileReason,
  SyncFromIndexResult,
} from './types.ts'
import { parseFileUid } from '@115master/file-index'
import { extractQualityTags, identifyMedia } from '@115master/movie-code'
import { fileStem } from '@115master/movie-source'
import { buildDedupeQueryKey } from './recordBuilder.ts'
import { createMediaScrapeScheduler, findMatchingSidecarNfo } from './scheduler.ts'
import {
  DEFAULT_GC_INTERVAL_MS,
  DEFAULT_MISSING_GRACE_MS,
  DEFAULT_ORPHAN_GRACE_MS,
} from './types.ts'
import {
  buildMediaBindingFromEntry,
  buildMediaVersionGroup,
  cloneBinding,
  createAbortError,
  createSystemClock,
  entryToFileSnapshot,
  extractEdition,
  extractPartIndex,
  extractPathParentNames,
  isBareEpisodeFilename,
  isContentReplaced,
  isSameCoreIdentity,
} from './utils.ts'

const DEFAULT_SYNC_BATCH_SIZE = 500
const DEFAULT_RECONCILE_PAGE_LIMIT = 2_000
const DEFAULT_LEADER_LOCK_KEY = '115master-media-library-writer'

function createEmptyCounts(): LibraryCounts {
  return {
    totalFiles: 0,
    presentFiles: 0,
    missingFiles: 0,
    matched: 0,
    unmatched: 0,
    failed: 0,
    pending: 0,
    processed: 0,
    pendingRetry: 0,
    retrying: 0,
  }
}

function createDefaultSettings(policyVersion: number, nowMs: number): MediaLibrarySettingsRow {
  return {
    key: 'config',
    enabled: false,
    backgroundPaused: false,
    policyVersion,
    updatedAtMs: nowMs,
  }
}

function isSidecarKind(kind: IndexedEntry['kind'] | undefined): boolean {
  return kind === 'nfo' || kind === 'image'
}

function matchSidecarTargetVideos(sidecarName: string, videos: readonly IndexedEntry[]): IndexedEntry[] {
  if (!videos.length)
    return []
  const lower = sidecarName.toLowerCase()
  const stem = fileStem(sidecarName)
  const isGeneric = lower === 'movie.nfo'
    || stem === 'poster'
    || stem === 'fanart'
    || stem === 'thumb'
  if (isGeneric)
    return videos.length === 1 ? [videos[0]!] : []

  const matched: IndexedEntry[] = []
  for (const video of videos) {
    const videoStem = fileStem(video.name)
    if (stem === videoStem || stem.startsWith(`${videoStem}-`))
      matched.push(video)
  }
  return matched
}

export function createMediaLibraryEngine(options: MediaLibraryEngineOptions): MediaLibraryEngine {
  const {
    indexReader,
    store,
    scraper,
    capabilitiesFor,
    resolveParentDirNames,
    leaderGuard,
  } = options

  const clock = options.clock ?? createSystemClock()
  const leaderLockKey = options.leaderLockKey ?? DEFAULT_LEADER_LOCK_KEY
  const missingGraceMs = options.missingGraceMs ?? DEFAULT_MISSING_GRACE_MS
  const orphanGraceMs = options.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS
  const gcIntervalMs = Math.max(0, options.gcIntervalMs ?? DEFAULT_GC_INTERVAL_MS)
  const defaultSyncBatchSize = options.syncBatchSize ?? DEFAULT_SYNC_BATCH_SIZE
  const autoSyncOnChanges = options.autoSyncOnChanges ?? true
  const closeStoreOnDispose = options.closeStoreOnDispose ?? false

  let disposed = false
  let initialized = false
  let currentPolicy: ScrapePolicy = options.initialPolicy
  let settings: MediaLibrarySettingsRow = createDefaultSettings(currentPolicy.version, clock.now())
  let isLeader = !leaderGuard
  let activeSyncCount = 0
  let resettingDerivedState = false
  let totalKnown = false
  let lastSyncAtMs: number | undefined
  let errorInfo: { message: string } | undefined
  let progressRefreshInFlight = false
  let progressRefreshQueued = false
  let snapshotRefreshInFlight: Promise<MediaLibrarySnapshot> | undefined
  let initInFlight: Promise<MediaLibrarySnapshot> | undefined
  let snapshotRefreshQueued: Promise<MediaLibrarySnapshot> | undefined
  let gcInFlight: Promise<GcResult> | undefined

  const lifecycleController = new AbortController()
  let releaseLeader: (() => void) | undefined
  let unsubscribeIndexChanges: (() => void) | undefined

  const knownSources = new Set<SourceId>()
  const syncInFlightBySource = new Map<SourceId, Promise<SyncFromIndexResult>>()
  const snapshotListeners = new Set<(snapshot: MediaLibrarySnapshot) => void>()
  const recordListeners = new Set<(event: { fileUid?: FileUid, mediaKey?: MediaKey }) => void>()

  let cachedSnapshot: MediaLibrarySnapshot = {
    enabled: false,
    backgroundPaused: false,
    syncing: false,
    totalKnown: false,
    counts: createEmptyCounts(),
    hasPendingWork: false,
    activeSources: scraper.getSourceHealth(),
    policyVersion: currentPolicy.version,
    isLeader,
  }

  const scheduler = createMediaScrapeScheduler({
    indexReader,
    store,
    scraper,
    clock,
    getPolicy: () => currentPolicy,
    capabilitiesFor,
    resolveParentDirNames,
    isBackgroundAllowed: () => !disposed && settings.enabled && !settings.backgroundPaused && isLeader,
    onProgressChanged: () => {
      scheduleProgressRefresh()
    },
    onRecordUpdated: (event) => {
      for (const listener of [...recordListeners])
        listener(event)
    },
    backgroundTickDelayMs: options.backgroundTickDelayMs,
    maxBackgroundConcurrency: options.maxBackgroundConcurrency,
    foregroundTimeoutMs: options.foregroundTimeoutMs,
    fileBackoffScheduleMs: options.fileBackoffScheduleMs,
    maxAutoRetries: options.maxAutoRetries,
  })

  function emitSnapshot(next: MediaLibrarySnapshot) {
    cachedSnapshot = next
    for (const listener of [...snapshotListeners])
      listener(next)
  }

  function scheduleProgressRefresh(): void {
    if (disposed)
      return
    if (progressRefreshInFlight) {
      progressRefreshQueued = true
      return
    }
    progressRefreshInFlight = true
    void refreshSnapshot().finally(() => {
      progressRefreshInFlight = false
      if (progressRefreshQueued && !disposed) {
        progressRefreshQueued = false
        scheduleProgressRefresh()
      }
    })
  }

  async function readSnapshot(): Promise<MediaLibrarySnapshot> {
    if (disposed)
      return cachedSnapshot
    const counts = await store.getCounts()
    if (disposed)
      return cachedSnapshot
    const syncing = activeSyncCount > 0
    const next: MediaLibrarySnapshot = {
      enabled: settings.enabled,
      backgroundPaused: settings.backgroundPaused,
      syncing,
      totalKnown,
      counts,
      hasPendingWork: syncing || counts.pending > 0 || counts.pendingRetry > 0 || counts.retrying > 0,
      activeSources: scraper.getSourceHealth(),
      ...(lastSyncAtMs !== undefined ? { lastSyncAtMs } : {}),
      ...(errorInfo ? { error: errorInfo } : {}),
      policyVersion: currentPolicy.version,
      isLeader,
      ...(settings.lastGcAtMs !== undefined ? { lastGcAtMs: settings.lastGcAtMs } : {}),
      ...(settings.lastGcResult !== undefined ? { lastGcResult: settings.lastGcResult } : {}),
    }
    emitSnapshot(next)
    return next
  }

  function refreshSnapshot(): Promise<MediaLibrarySnapshot> {
    if (disposed)
      return Promise.resolve(cachedSnapshot)
    if (!snapshotRefreshInFlight) {
      const run = readSnapshot().finally(() => {
        if (snapshotRefreshInFlight === run)
          snapshotRefreshInFlight = undefined
      })
      snapshotRefreshInFlight = run
      return run
    }
    if (!snapshotRefreshQueued) {
      const queued = snapshotRefreshInFlight.catch(() => {}).then(() => {
        if (snapshotRefreshQueued === queued)
          snapshotRefreshQueued = undefined
        return refreshSnapshot()
      })
      snapshotRefreshQueued = queued
    }
    return snapshotRefreshQueued
  }

  function ensureIndexSubscription() {
    if (!autoSyncOnChanges || unsubscribeIndexChanges || disposed)
      return
    unsubscribeIndexChanges = indexReader.onChanges((sourceId) => {
      if (disposed || !settings.enabled || !isLeader || resettingDerivedState)
        return
      knownSources.add(sourceId)
      void syncFromIndex(sourceId).catch(() => {})
    })
  }

  function stopIndexSubscription() {
    if (unsubscribeIndexChanges) {
      unsubscribeIndexChanges()
      unsubscribeIndexChanges = undefined
    }
  }

  function stopLeaderGuard() {
    if (releaseLeader) {
      try {
        releaseLeader()
      }
      catch {
        // Ignore release errors during shutdown.
      }
      releaseLeader = undefined
    }
    if (leaderGuard)
      isLeader = false
  }

  function ensureLeaderGuard() {
    if (disposed || !settings.enabled)
      return
    if (!leaderGuard) {
      isLeader = true
      return
    }
    if (releaseLeader)
      return

    releaseLeader = leaderGuard.acquireLeader(
      leaderLockKey,
      lifecycleController.signal,
      (leaderSignal) => {
        if (disposed || leaderSignal.aborted)
          return
        isLeader = true
        const onRevoke = () => {
          isLeader = false
          scheduler.pauseBackground()
          void refreshSnapshot()
        }
        leaderSignal.addEventListener('abort', onRevoke, { once: true })
        void (async () => {
          await refreshSnapshot()
          if (disposed || leaderSignal.aborted || !settings.enabled || settings.backgroundPaused)
            return
          await scheduler.loadPendingFromStore()
          scheduler.kickBackground()
        })()
      },
    )
  }

  function applyBindingEntryUpdate(
    existing: MediaBinding,
    entry: IndexedEntry,
    override: ManualOverride | undefined,
    nowMs: number,
    options?: {
      forceMoved?: boolean
      forceRenamed?: boolean
      forceReplaced?: boolean
      nfoChangedOnMove?: boolean
    },
  ): { binding: MediaBinding, shouldEnqueue: boolean, enqueuePriority: Extract<ScrapePriority, 2 | 3> } {
    const nextSnapshot = entryToFileSnapshot(entry)
    const wasMissing = existing.presence === 'missing'
    const replaced = options?.forceReplaced || isContentReplaced(existing.fileSnapshot, nextSnapshot)
    const renamed = options?.forceRenamed || existing.fileSnapshot.name !== nextSnapshot.name
    const moved = options?.forceMoved
      || existing.fileSnapshot.parentNativeId !== nextSnapshot.parentNativeId
      || existing.fileSnapshot.path !== nextSnapshot.path

    const nextBinding: MediaBinding = {
      ...cloneBinding(existing),
      fileUid: entry.uid,
      sourceId: entry.sourceId,
      fileSnapshot: nextSnapshot,
      presence: 'present',
      missingAtMs: undefined,
      updatedAtMs: nowMs,
    }

    if (renamed || replaced) {
      nextBinding.qualityTags = extractQualityTags(entry.name)
      const edition = extractEdition(entry.name)
      const partIndex = extractPartIndex(entry.name)
      if (edition)
        nextBinding.edition = edition
      else
        delete nextBinding.edition
      if (partIndex !== undefined)
        nextBinding.partIndex = partIndex
      else
        delete nextBinding.partIndex
    }

    if (replaced) {
      delete nextBinding.derived
      if (override?.mode === 'pinned_media') {
        nextBinding.status = 'matched'
        nextBinding.mediaKey = override.mediaKey
        nextBinding.contentChangedWarning = true
        return { binding: nextBinding, shouldEnqueue: false, enqueuePriority: 3 }
      }
      if (override?.mode === 'custom_query') {
        nextBinding.status = 'pending'
        nextBinding.mediaKey = undefined
        nextBinding.matchedSource = undefined
        nextBinding.failureReason = undefined
        nextBinding.pendingRetry = false
        nextBinding.retryCount = 0
        nextBinding.retryNotBeforeMs = undefined
        return { binding: nextBinding, shouldEnqueue: true, enqueuePriority: 2 }
      }
      if (override?.mode === 'ignored') {
        nextBinding.status = 'unmatched'
        nextBinding.failureReason = '已手动忽略'
        return { binding: nextBinding, shouldEnqueue: false, enqueuePriority: 3 }
      }

      const fresh = buildMediaBindingFromEntry(entry, {
        policyVersion: currentPolicy.version,
        nowMs,
      })
      return { binding: fresh, shouldEnqueue: true, enqueuePriority: 3 }
    }

    if (override) {
      if (override.mode === 'pinned_media') {
        nextBinding.status = 'matched'
        nextBinding.mediaKey = override.mediaKey
        if (!nextBinding.matchedSource)
          nextBinding.matchedSource = 'Manual'
        return { binding: nextBinding, shouldEnqueue: false, enqueuePriority: 3 }
      }
      if (override.mode === 'ignored') {
        nextBinding.status = 'unmatched'
        nextBinding.failureReason = '已手动忽略'
        return { binding: nextBinding, shouldEnqueue: false, enqueuePriority: 3 }
      }
      return {
        binding: nextBinding,
        shouldEnqueue: nextBinding.status === 'pending' || Boolean(nextBinding.pendingRetry),
        enqueuePriority: 3,
      }
    }

    if (renamed) {
      const parentNames = extractPathParentNames(entry.path)
      const reParsed = identifyMedia({
        filename: entry.name,
        parentDirName: parentNames?.[0],
        parentDirNames: parentNames,
      }).parsed
      const sameIdentity = isSameCoreIdentity(existing.parsedIdentity, reParsed)
      nextBinding.parsedIdentity = reParsed
      nextBinding.dedupeQueryKey = buildDedupeQueryKey(reParsed)
      if (reParsed.season !== undefined)
        nextBinding.season = reParsed.season
      else
        delete nextBinding.season
      if (reParsed.episode !== undefined)
        nextBinding.episode = reParsed.episode
      else
        delete nextBinding.episode

      if (sameIdentity && existing.status === 'matched')
        return { binding: nextBinding, shouldEnqueue: false, enqueuePriority: 3 }

      nextBinding.status = 'pending'
      nextBinding.mediaKey = undefined
      nextBinding.matchedSource = undefined
      nextBinding.failureReason = undefined
      nextBinding.pendingRetry = false
      nextBinding.retryCount = 0
      nextBinding.retryNotBeforeMs = undefined
      return { binding: nextBinding, shouldEnqueue: true, enqueuePriority: 3 }
    }

    if (moved) {
      const bareEpisode = isBareEpisodeFilename(entry.name)
      if (bareEpisode || options?.nfoChangedOnMove) {
        const parentNames = extractPathParentNames(entry.path)
        const reParsed = identifyMedia({
          filename: entry.name,
          parentDirName: parentNames?.[0],
          parentDirNames: parentNames,
        }).parsed
        nextBinding.parsedIdentity = reParsed
        nextBinding.dedupeQueryKey = buildDedupeQueryKey(reParsed)
        nextBinding.status = 'pending'
        nextBinding.mediaKey = undefined
        nextBinding.matchedSource = undefined
        nextBinding.failureReason = undefined
        nextBinding.pendingRetry = false
        nextBinding.retryCount = 0
        nextBinding.retryNotBeforeMs = undefined
        return { binding: nextBinding, shouldEnqueue: true, enqueuePriority: 3 }
      }
      return {
        binding: nextBinding,
        shouldEnqueue: nextBinding.status === 'pending' || Boolean(nextBinding.pendingRetry),
        enqueuePriority: 3,
      }
    }

    return {
      binding: nextBinding,
      shouldEnqueue: (wasMissing || nextBinding.status === 'pending' || Boolean(nextBinding.pendingRetry))
        && nextBinding.status !== 'matched'
        && nextBinding.status !== 'unmatched',
      enqueuePriority: 3,
    }
  }

  async function runFullReconcile(
    sourceId: SourceId,
    storeIncarnation: string,
    headSeq: number,
    reason: ReconcileReason,
    signal?: AbortSignal,
  ): Promise<SyncFromIndexResult> {
    const now = clock.now()
    const existingBindings = await store.listBindingsBySource(sourceId)
    const existingOverrides = await store.listOverridesBySource(sourceId)
    const bindingMap = new Map<FileUid, MediaBinding>(existingBindings.map(b => [b.fileUid, b]))
    const overrideMap = new Map<FileUid, ManualOverride>(existingOverrides.map(o => [o.fileUid, o.override]))

    const seenUids = new Set<FileUid>()
    const toUpsert: MediaBinding[] = []
    const toEnqueueP2: FileUid[] = []
    const toEnqueueP3: FileUid[] = []
    const toDequeue: FileUid[] = []
    const categories = new Map<FileUid, ScrapableMediaCategory>()
    const dedupeKeys = new Map<FileUid, string>()
    const recordCategory = (binding: MediaBinding) => {
      const cat = binding.parsedIdentity.category
      if (cat === 'movie' || cat === 'tv_episode' || cat === 'anime' || cat === 'jav_code')
        categories.set(binding.fileUid, cat)
      if (binding.dedupeQueryKey)
        dedupeKeys.set(binding.fileUid, binding.dedupeQueryKey)
    }

    let added = 0
    let updated = 0
    let renamed = 0
    let moved = 0
    let replaced = 0
    let markedMissing = 0
    let restored = 0

    let pageCursor: string | undefined
    while (true) {
      signal?.throwIfAborted()
      const page = await indexReader.listAllVideos(sourceId, pageCursor, DEFAULT_RECONCILE_PAGE_LIMIT)
      for (const entry of page.items) {
        seenUids.add(entry.uid)
        const existing = bindingMap.get(entry.uid)
        const override = overrideMap.get(entry.uid)

        if (!existing) {
          const fresh = buildMediaBindingFromEntry(entry, {
            policyVersion: currentPolicy.version,
            nowMs: now,
            override,
          })
          toUpsert.push(fresh)
          added += 1
          if (fresh.status === 'pending') {
            recordCategory(fresh)
            toEnqueueP3.push(fresh.fileUid)
          }
          continue
        }

        const wasMissing = existing.presence === 'missing'
        const isReplaced = isContentReplaced(existing.fileSnapshot, entryToFileSnapshot(entry))
        const isRenamed = existing.fileSnapshot.name !== entry.name
        const isMoved = existing.fileSnapshot.parentNativeId !== entry.parentNativeId
          || existing.fileSnapshot.path !== entry.path

        if (!wasMissing && !isReplaced && !isRenamed && !isMoved) {
          if (existing.status === 'pending' || existing.pendingRetry) {
            recordCategory(existing)
            toEnqueueP3.push(existing.fileUid)
          }
          continue
        }

        let nfoChangedOnMove = false
        if (isMoved && !override) {
          const targetNfo = await findMatchingSidecarNfo(indexReader, {
            fileUid: entry.uid,
            sourceId: entry.sourceId,
            fileName: entry.name,
            parentNativeId: entry.parentNativeId,
          })
          nfoChangedOnMove = existing.matchedSource === 'NFO' || Boolean(targetNfo)
        }

        const result = applyBindingEntryUpdate(existing, entry, override, now, {
          forceReplaced: isReplaced,
          forceRenamed: isRenamed,
          forceMoved: isMoved,
          nfoChangedOnMove,
        })
        toUpsert.push(result.binding)
        if (wasMissing)
          restored += 1
        if (isReplaced)
          replaced += 1
        else if (isRenamed)
          renamed += 1
        else if (isMoved)
          moved += 1
        else if (!wasMissing)
          updated += 1

        if (result.shouldEnqueue) {
          recordCategory(result.binding)
          if (result.enqueuePriority === 2)
            toEnqueueP2.push(result.binding.fileUid)
          else
            toEnqueueP3.push(result.binding.fileUid)
        }
      }

      if (!page.nextCursor)
        break
      pageCursor = page.nextCursor
    }

    for (const existing of existingBindings) {
      if (seenUids.has(existing.fileUid))
        continue
      if (existing.presence !== 'missing') {
        toUpsert.push({
          ...cloneBinding(existing),
          presence: 'missing',
          missingAtMs: existing.missingAtMs ?? now,
          updatedAtMs: now,
        })
        toDequeue.push(existing.fileUid)
        markedMissing += 1
      }
    }

    signal?.throwIfAborted()
    if (toDequeue.length)
      scheduler.removeFromBackground(toDequeue)

    if (toUpsert.length)
      await store.upsertBindings(toUpsert)

    await store.saveCursor({
      sourceId,
      storeIncarnation,
      lastSeq: headSeq,
      updatedAtMs: clock.now(),
    })

    if (toEnqueueP2.length)
      scheduler.enqueueBackground(toEnqueueP2, 2, { categories, dedupeKeys })
    if (toEnqueueP3.length)
      scheduler.enqueueBackground(toEnqueueP3, 3, { categories, dedupeKeys })

    totalKnown = true
    lastSyncAtMs = clock.now()
    errorInfo = undefined
    await runGcIfDue().catch(() => undefined)
    await refreshSnapshot()

    return {
      sourceId,
      mode: 'reconcile',
      reason,
      processedEvents: 0,
      added,
      updated,
      renamed,
      moved,
      replaced,
      markedMissing,
      restored,
      sidecarRequeued: 0,
      headSeq,
      storeIncarnation,
    }
  }

  async function applySingleChangeEvent(
    event: FileChangeEvent,
    counters: {
      added: number
      updated: number
      renamed: number
      moved: number
      replaced: number
      markedMissing: number
      restored: number
      sidecarRequeued: number
    },
    enqueueP2: Set<FileUid>,
    enqueueP3: Set<FileUid>,
    dequeueUids: Set<FileUid>,
    dedupeKeys: Map<FileUid, string>,
  ): Promise<void> {
    const now = clock.now()
    const eventKind = event.entry?.kind ?? event.previousEntry?.kind

    if (isSidecarKind(eventKind)) {
      const refEntry = event.entry ?? event.previousEntry
      if (!refEntry)
        return
      const siblings = await indexReader.listSiblings(
        { sourceId: event.sourceId, parentNativeId: refEntry.parentNativeId },
        ['video'],
      )
      const targets = matchSidecarTargetVideos(refEntry.name, siblings)
      if (!targets.length)
        return

      const toUpdate: MediaBinding[] = []
      for (const video of targets) {
        const override = await store.getOverride(video.uid)
        if (override?.mode === 'pinned_media' || override?.mode === 'ignored')
          continue
        const binding = await store.getBinding(video.uid)
        if (!binding || binding.presence !== 'present')
          continue
        if (binding.dedupeQueryKey)
          dedupeKeys.set(video.uid, binding.dedupeQueryKey)
        toUpdate.push({
          ...cloneBinding(binding),
          pendingRetry: true,
          retryNotBeforeMs: undefined,
          updatedAtMs: now,
        })
        enqueueP2.add(video.uid)
        counters.sidecarRequeued += 1
      }
      if (toUpdate.length)
        await store.upsertBindings(toUpdate)
      return
    }

    if (event.kind === 'deleted') {
      const existing = await store.getBinding(event.uid)
      if (!existing)
        return
      if (existing.presence !== 'missing') {
        await store.upsertBindings([{
          ...cloneBinding(existing),
          presence: 'missing',
          missingAtMs: existing.missingAtMs ?? now,
          updatedAtMs: now,
        }])
        counters.markedMissing += 1
      }
      scheduler.removeFromBackground([event.uid])
      dequeueUids.add(event.uid)
      return
    }

    const entry = event.entry
    if (!entry || entry.kind !== 'video')
      return

    const hasUidMigration = Boolean(event.previousUid && event.previousUid !== event.uid)
    const prevBinding = hasUidMigration ? await store.getBinding(event.previousUid!) : undefined
    const currBinding = await store.getBinding(event.uid)
    const existing = currBinding ?? prevBinding

    if (hasUidMigration)
      await store.migrateOverrideUid(event.previousUid!, event.uid, event.sourceId)

    const override = await store.getOverride(event.uid)

    if (!existing) {
      const fresh = buildMediaBindingFromEntry(entry, {
        policyVersion: currentPolicy.version,
        nowMs: now,
        override,
      })
      await store.upsertBindings([fresh])
      counters.added += 1
      if (fresh.status === 'pending') {
        if (fresh.dedupeQueryKey)
          dedupeKeys.set(fresh.fileUid, fresh.dedupeQueryKey)
        enqueueP3.add(fresh.fileUid)
      }
      return
    }

    const wasMissing = existing.presence === 'missing'
    let nfoChangedOnMove = false
    if (event.kind === 'moved' && !override) {
      const targetNfo = await findMatchingSidecarNfo(indexReader, {
        fileUid: entry.uid,
        sourceId: entry.sourceId,
        fileName: entry.name,
        parentNativeId: entry.parentNativeId,
      })
      nfoChangedOnMove = existing.matchedSource === 'NFO' || Boolean(targetNfo)
    }

    const updatedResult = applyBindingEntryUpdate(existing, entry, override, now, {
      forceRenamed: event.kind === 'renamed',
      forceMoved: event.kind === 'moved',
      forceReplaced: event.kind === 'replaced',
      nfoChangedOnMove,
    })

    await store.upsertBindings([updatedResult.binding])
    if (hasUidMigration && prevBinding) {
      await store.deleteBindings([event.previousUid!])
      dequeueUids.add(event.previousUid!)
    }

    if (wasMissing)
      counters.restored += 1

    if (event.kind === 'added')
      counters.added += 1
    else if (event.kind === 'renamed')
      counters.renamed += 1
    else if (event.kind === 'moved')
      counters.moved += 1
    else if (event.kind === 'replaced')
      counters.replaced += 1
    else
      counters.updated += 1

    if (updatedResult.shouldEnqueue) {
      if (updatedResult.binding.dedupeQueryKey)
        dedupeKeys.set(updatedResult.binding.fileUid, updatedResult.binding.dedupeQueryKey)
      if (updatedResult.enqueuePriority === 2)
        enqueueP2.add(updatedResult.binding.fileUid)
      else
        enqueueP3.add(updatedResult.binding.fileUid)
    }
  }

  async function executeSyncFromIndex(
    sourceId: SourceId,
    syncOptions?: { signal?: AbortSignal, batchSize?: number },
  ): Promise<SyncFromIndexResult> {
    const batchSize = Math.max(1, Math.floor(syncOptions?.batchSize ?? defaultSyncBatchSize))
    const signal = syncOptions?.signal
    knownSources.add(sourceId)
    activeSyncCount += 1

    try {
      signal?.throwIfAborted()
      const cursor = await store.getCursor(sourceId)
      const firstBatch = await indexReader.readChangesSince(sourceId, cursor?.lastSeq ?? 0, batchSize)

      let reconcileReason: ReconcileReason | undefined
      if (!cursor)
        reconcileReason = 'no_cursor'
      else if (cursor.storeIncarnation !== firstBatch.storeIncarnation)
        reconcileReason = 'incarnation_changed'
      else if (firstBatch.minAvailableSeq > 0 && cursor.lastSeq + 1 < firstBatch.minAvailableSeq)
        reconcileReason = 'compaction_gap'
      else if (cursor.lastSeq > firstBatch.headSeq)
        reconcileReason = 'cursor_ahead'

      if (reconcileReason) {
        return await runFullReconcile(
          sourceId,
          firstBatch.storeIncarnation,
          firstBatch.headSeq,
          reconcileReason,
          signal,
        )
      }

      const counters = {
        added: 0,
        updated: 0,
        renamed: 0,
        moved: 0,
        replaced: 0,
        markedMissing: 0,
        restored: 0,
        sidecarRequeued: 0,
      }
      const enqueueP2 = new Set<FileUid>()
      const enqueueP3 = new Set<FileUid>()
      const dequeueUids = new Set<FileUid>()

      let currentSeq = cursor!.lastSeq
      const baseIncarnation = firstBatch.storeIncarnation
      const dedupeKeys = new Map<FileUid, string>()
      let latestHeadSeq = firstBatch.headSeq
      let processedEvents = 0
      let batch = firstBatch

      while (true) {
        signal?.throwIfAborted()

        if (batch.storeIncarnation !== baseIncarnation) {
          return await runFullReconcile(sourceId, batch.storeIncarnation, batch.headSeq, 'incarnation_changed', signal)
        }
        if (batch.minAvailableSeq > 0 && currentSeq + 1 < batch.minAvailableSeq) {
          return await runFullReconcile(sourceId, batch.storeIncarnation, batch.headSeq, 'compaction_gap', signal)
        }
        if (currentSeq > batch.headSeq) {
          return await runFullReconcile(sourceId, batch.storeIncarnation, batch.headSeq, 'cursor_ahead', signal)
        }

        latestHeadSeq = batch.headSeq
        if (batch.events.length === 0)
          break

        for (const event of batch.events) {
          signal?.throwIfAborted()
          await applySingleChangeEvent(event, counters, enqueueP2, enqueueP3, dequeueUids, dedupeKeys)
          currentSeq = event.seq
          processedEvents += 1
        }

        if (currentSeq >= batch.headSeq)
          break

        batch = await indexReader.readChangesSince(sourceId, currentSeq, batchSize)
      }

      if (dequeueUids.size > 0)
        scheduler.removeFromBackground([...dequeueUids])

      if (processedEvents > 0 || currentSeq !== cursor!.lastSeq) {
        await store.saveCursor({
          sourceId,
          storeIncarnation: baseIncarnation,
          lastSeq: currentSeq,
          updatedAtMs: clock.now(),
        })
      }

      if (enqueueP2.size > 0)
        scheduler.enqueueBackground([...enqueueP2], 2, { dedupeKeys })
      if (enqueueP3.size > 0)
        scheduler.enqueueBackground([...enqueueP3], 3, { dedupeKeys })

      totalKnown = true
      lastSyncAtMs = clock.now()
      errorInfo = undefined
      await runGcIfDue().catch(() => undefined)
      await refreshSnapshot()

      return {
        sourceId,
        mode: 'incremental',
        processedEvents,
        ...counters,
        headSeq: latestHeadSeq,
        storeIncarnation: baseIncarnation,
      }
    }
    catch (error) {
      if (!signal?.aborted && !disposed) {
        errorInfo = {
          message: error instanceof Error ? error.message : '同步文件索引失败',
        }
      }
      throw error
    }
    finally {
      activeSyncCount = Math.max(0, activeSyncCount - 1)
      if (!disposed)
        await refreshSnapshot().catch(() => undefined)
    }
  }

  async function syncFromIndex(
    sourceId: SourceId,
    syncOptions?: { signal?: AbortSignal, batchSize?: number },
  ): Promise<SyncFromIndexResult> {
    if (disposed)
      throw createAbortError('MediaLibraryEngine disposed')
    const previous = syncInFlightBySource.get(sourceId)
    const run = (previous ? previous.catch(() => {}) : Promise.resolve())
      .then(() => executeSyncFromIndex(sourceId, syncOptions))
    syncInFlightBySource.set(sourceId, run)
    try {
      return await run
    }
    finally {
      if (syncInFlightBySource.get(sourceId) === run)
        syncInFlightBySource.delete(sourceId)
    }
  }

  async function performInit(): Promise<MediaLibrarySnapshot> {
    const storedSettings = await store.getSettings()
    settings = storedSettings ?? createDefaultSettings(currentPolicy.version, clock.now())
    if (settings.backgroundPaused)
      scheduler.pauseBackground()

    initialized = true
    ensureIndexSubscription()

    if (settings.enabled) {
      ensureLeaderGuard()
      if (!settings.backgroundPaused && isLeader) {
        await scheduler.loadPendingFromStore()
        scheduler.kickBackground()
      }
    }

    if (settings.enabled && !settings.backgroundPaused && isLeader)
      await runGcIfDue().catch(() => undefined)
    return await refreshSnapshot()
  }

  /** 合并挂载初始化与立即开启等并发调用，避免旧配置读取或重复初始化覆盖状态 */
  function init(): Promise<MediaLibrarySnapshot> {
    if (disposed)
      return Promise.resolve(cachedSnapshot)
    if (!initInFlight) {
      const run = performInit().finally(() => {
        if (initInFlight === run)
          initInFlight = undefined
      })
      initInFlight = run
    }
    return initInFlight
  }

  async function ensureInitialized() {
    if (!initialized && !disposed)
      await init()
  }

  async function enable(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    settings = {
      ...settings,
      key: 'config',
      enabled: true,
      backgroundPaused: false,
      policyVersion: currentPolicy.version,
      updatedAtMs: clock.now(),
    }
    errorInfo = undefined
    await store.saveSettings(settings)
    ensureIndexSubscription()
    ensureLeaderGuard()
    scheduler.resumeBackground()
    if (isLeader)
      await scheduler.loadPendingFromStore()
    await refreshSnapshot()
  }

  async function disable(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    stopLeaderGuard()
    scheduler.clearQueues()
    settings = {
      ...settings,
      enabled: false,
      backgroundPaused: false,
      updatedAtMs: clock.now(),
    }
    errorInfo = undefined
    await store.saveSettings(settings)
    await refreshSnapshot()
  }

  async function pauseBackground(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    if (!settings.enabled)
      return
    scheduler.pauseBackground()
    settings = {
      ...settings,
      backgroundPaused: true,
      updatedAtMs: clock.now(),
    }
    await store.saveSettings(settings)
    await refreshSnapshot()
  }

  async function resumeBackground(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    if (!settings.enabled)
      return
    errorInfo = undefined
    settings = {
      ...settings,
      backgroundPaused: false,
      updatedAtMs: clock.now(),
    }
    await store.saveSettings(settings)
    ensureLeaderGuard()
    scheduler.resumeBackground()
    if (isLeader) {
      await scheduler.loadPendingFromStore()
      scheduler.kickBackground()
    }
    await refreshSnapshot()
  }

  async function executeGc(nowMs: number): Promise<GcResult> {
    if (gcInFlight)
      return gcInFlight
    const run = (async (): Promise<GcResult> => {
      const result = await store.gcMissingAndOrphans(nowMs, missingGraceMs, orphanGraceMs)
      if (!disposed) {
        settings = {
          ...settings,
          lastGcAtMs: nowMs,
          lastGcResult: result,
          updatedAtMs: clock.now(),
        }
        await store.saveSettings(settings)
        await refreshSnapshot()
      }
      return result
    })().finally(() => {
      if (gcInFlight === run)
        gcInFlight = undefined
    })
    gcInFlight = run
    return run
  }

  async function runGc(nowMs?: number): Promise<GcResult> {
    if (disposed)
      return { purgedBindings: 0, purgedOverrides: 0, markedOrphans: 0, purgedRecords: 0 }
    return executeGc(nowMs ?? clock.now())
  }

  async function runGcIfDue(): Promise<GcResult | undefined> {
    if (disposed || !settings.enabled || !isLeader)
      return undefined
    const now = clock.now()
    const lastGcAtMs = settings.lastGcAtMs
    if (lastGcAtMs !== undefined && now - lastGcAtMs < gcIntervalMs)
      return undefined
    return executeGc(now)
  }

  async function resetDerivedState(resetOptions?: {
    keepManualOverrides?: boolean
    resyncSources?: readonly SourceId[]
    resync?: boolean
  }): Promise<void> {
    if (disposed)
      return
    const keepManualOverrides = resetOptions?.keepManualOverrides ?? true
    const shouldResync = resetOptions?.resync !== false
    resettingDerivedState = true
    scheduler.clearQueues()

    try {
      await scheduler.waitForForeground()
      while (syncInFlightBySource.size > 0)
        await Promise.allSettled([...syncInFlightBySource.values()])

      let sourcesToResync: Set<SourceId> | undefined
      if (shouldResync) {
        sourcesToResync = new Set<SourceId>(knownSources)
        if (resetOptions?.resyncSources) {
          for (const s of resetOptions.resyncSources)
            sourcesToResync.add(s)
        }
        if (store.listBindingSourceIds) {
          for (const sourceId of await store.listBindingSourceIds())
            sourcesToResync.add(sourceId)
        }
        else {
          for (const b of await store.listAllBindings())
            sourcesToResync.add(b.sourceId)
        }
        for (const o of await store.listAllOverrides())
          sourcesToResync.add(o.sourceId)
      }

      await store.resetDerivedState({ keepManualOverrides })
      errorInfo = undefined

      if (sourcesToResync) {
        for (const sourceId of sourcesToResync)
          await syncFromIndex(sourceId)
      }
      else {
        totalKnown = false
        lastSyncAtMs = undefined
      }

      await refreshSnapshot()
    }
    finally {
      resettingDerivedState = false
    }
  }

  async function setManualOverride(
    fileUid: FileUid,
    override: ManualOverride,
    overrideOptions?: { record?: MediaRecordRow },
  ): Promise<void> {
    if (disposed)
      return
    const now = clock.now()
    scheduler.removeFromBackground([fileUid])
    const existing = await store.getBinding(fileUid)
    const sourceId = existing?.sourceId ?? parseFileUid(fileUid).sourceId
    knownSources.add(sourceId)

    await store.upsertOverride(fileUid, sourceId, override)
    if (overrideOptions?.record)
      await store.upsertRecord(overrideOptions.record)

    if (existing) {
      const next = cloneBinding(existing)
      next.updatedAtMs = now
      delete next.contentChangedWarning

      if (override.mode === 'pinned_media') {
        next.status = 'matched'
        next.mediaKey = override.mediaKey
        next.matchedSource = 'Manual'
        next.pendingRetry = false
        next.failureReason = undefined
        next.retryCount = 0
        next.retryNotBeforeMs = undefined
        next.scrapedAtMs = override.lockedAtMs
        await store.upsertBindings([next])
        for (const listener of [...recordListeners])
          listener({ fileUid, mediaKey: override.mediaKey })
      }
      else if (override.mode === 'ignored') {
        next.status = 'unmatched'
        next.mediaKey = undefined
        next.matchedSource = undefined
        next.pendingRetry = false
        next.failureReason = '已手动忽略'
        next.retryCount = 0
        next.retryNotBeforeMs = undefined
        await store.upsertBindings([next])
        for (const listener of [...recordListeners])
          listener({ fileUid })
      }
      else {
        next.status = 'pending'
        next.mediaKey = undefined
        next.matchedSource = undefined
        next.pendingRetry = true
        next.failureReason = undefined
        next.retryCount = 0
        next.retryNotBeforeMs = undefined
        await store.upsertBindings([next])
        scheduler.enqueueBackground([fileUid], 2)
      }
    }

    await refreshSnapshot()
  }

  async function clearManualOverride(fileUid: FileUid): Promise<void> {
    if (disposed)
      return
    const now = clock.now()
    scheduler.removeFromBackground([fileUid])
    await store.deleteOverride(fileUid)
    const existing = await store.getBinding(fileUid)
    if (existing && existing.presence === 'present') {
      const next: MediaBinding = {
        ...cloneBinding(existing),
        status: 'pending',
        mediaKey: undefined,
        matchedSource: undefined,
        contentChangedWarning: undefined,
        pendingRetry: false,
        failureReason: undefined,
        retryCount: 0,
        retryNotBeforeMs: undefined,
        updatedAtMs: now,
      }
      await store.upsertBindings([next])
      scheduler.enqueueBackground([fileUid], 2)
    }
    await refreshSnapshot()
  }

  async function getManualOverride(fileUid: FileUid): Promise<ManualOverride | undefined> {
    return store.getOverride(fileUid)
  }

  async function retryItems(fileUids: readonly FileUid[]): Promise<number> {
    if (disposed)
      return 0
    const count = await scheduler.retryItems(fileUids, 2)
    await refreshSnapshot()
    return count
  }

  async function retryAllFailed(): Promise<number> {
    if (disposed)
      return 0
    const count = await scheduler.retryAllFailed()
    await refreshSnapshot()
    return count
  }

  async function updateSourcePolicy(
    policy: ScrapePolicy,
    affectedCategories?: readonly ScrapableMediaCategory[],
  ): Promise<number> {
    if (disposed)
      return 0
    currentPolicy = policy
    settings = {
      ...settings,
      policyVersion: policy.version,
      updatedAtMs: clock.now(),
    }
    await store.saveSettings(settings)
    const requeued = settings.enabled && affectedCategories?.length
      ? await scheduler.onPolicyUpdated(policy, affectedCategories)
      : 0
    await refreshSnapshot()
    return requeued
  }

  async function getLocalRecordForFile(fileUid: FileUid): Promise<{ binding?: MediaBinding, record?: MediaRecordRow }> {
    if (disposed)
      return {}
    const binding = await store.getBinding(fileUid)
    if (!binding)
      return {}
    if (!binding.mediaKey)
      return { binding }
    const record = await store.getRecord(binding.mediaKey)
    return record ? { binding, record } : { binding }
  }

  async function requestForeground(
    target: FileUid | IndexedEntry,
    priority: Extract<ScrapePriority, 0 | 1> = 0,
    reqOptions?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult> {
    if (disposed || resettingDerivedState)
      return { hit: 'failed', elapsedMs: 0, failureReason: '影库已关闭' }

    const fileUid = typeof target === 'string' ? target : target.uid
    let binding = await store.getBinding(fileUid)
    if (!binding) {
      const entry = typeof target === 'string' ? await indexReader.getEntry(target) : target
      if (!entry)
        return { hit: 'failed', elapsedMs: 0, failureReason: '文件不在索引中' }
      const override = await store.getOverride(entry.uid)
      knownSources.add(entry.sourceId)
      binding = buildMediaBindingFromEntry(entry, {
        policyVersion: currentPolicy.version,
        nowMs: clock.now(),
        parentDirNames: reqOptions?.parentDirNames,
        override,
      })
    }

    return scheduler.requestForeground(binding, priority, reqOptions)
  }

  async function queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    return store.queryAudit(query)
  }

  async function getRecentMatched(limit = 3, sourceId?: SourceId) {
    return store.getRecentMatched(limit, sourceId)
  }

  async function getMediaVersions(mediaKey: MediaKey): Promise<MediaVersionGroup> {
    const [bindings, record] = await Promise.all([
      store.listBindingsByMediaKey(mediaKey),
      store.getRecord(mediaKey),
    ])
    return buildMediaVersionGroup(mediaKey, bindings, record)
  }

  function readBindings(sourceId?: SourceId) {
    return sourceId === undefined ? store.listAllBindings() : store.listBindingsBySource(sourceId)
  }

  function groupVersions(bindings: MediaBinding[], records: MediaRecordRow[], includeMissing?: boolean) {
    const recordMap = new Map<MediaKey, MediaRecordRow>(records.map(r => [r.mediaKey, r]))
    const grouped = new Map<MediaKey, MediaBinding[]>()

    for (const binding of bindings) {
      if (!binding.mediaKey)
        continue
      if (!includeMissing && binding.presence !== 'present')
        continue
      const list = grouped.get(binding.mediaKey)
      if (list)
        list.push(binding)
      else
        grouped.set(binding.mediaKey, [binding])
    }

    const groups: MediaVersionGroup[] = []
    for (const [mediaKey, list] of grouped.entries())
      groups.push(buildMediaVersionGroup(mediaKey, list, recordMap.get(mediaKey)))

    groups.sort((a, b) => {
      const titleA = a.record?.title ?? a.mediaKey
      const titleB = b.record?.title ?? b.mediaKey
      return titleA.localeCompare(titleB)
    })
    return groups
  }

  function summarizeFolders(bindings: MediaBinding[]): FolderBindingSummary[] {
    const folders = new Map<string, {
      videoCount: number
      matchedCount: number
      pendingCount: number
      mediaKeys: Set<MediaKey>
    }>()
    for (const binding of bindings) {
      if (binding.presence !== 'present')
        continue
      const parentNativeId = binding.fileSnapshot.parentNativeId || '0'
      let folder = folders.get(parentNativeId)
      if (!folder) {
        folder = { videoCount: 0, matchedCount: 0, pendingCount: 0, mediaKeys: new Set() }
        folders.set(parentNativeId, folder)
      }
      folder.videoCount += 1
      if (binding.status === 'matched') {
        folder.matchedCount += 1
        if (binding.mediaKey)
          folder.mediaKeys.add(binding.mediaKey)
      }
      else {
        folder.pendingCount += 1
      }
    }
    return [...folders.entries()]
      .map(([parentNativeId, folder]) => ({
        parentNativeId,
        videoCount: folder.videoCount,
        matchedCount: folder.matchedCount,
        pendingCount: folder.pendingCount,
        mediaKeys: [...folder.mediaKeys].sort(),
      }))
      .sort((a, b) => (
        b.videoCount - a.videoCount
        || b.matchedCount - a.matchedCount
        || a.parentNativeId.localeCompare(b.parentNativeId)
      ))
  }

  async function listVersionGroups(options?: { sourceId?: SourceId, includeMissing?: boolean }) {
    const [bindings, records] = await Promise.all([readBindings(options?.sourceId), store.listAllRecords()])
    return groupVersions(bindings, records, options?.includeMissing)
  }

  async function listFolderSummaries(options?: { sourceId?: SourceId }) {
    return summarizeFolders(await readBindings(options?.sourceId))
  }

  async function getLibraryOverview(sourceId: SourceId) {
    const [bindings, records] = await Promise.all([readBindings(sourceId), store.listAllRecords()])
    return { groups: groupVersions(bindings, records), folderSummaries: summarizeFolders(bindings) }
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    stopIndexSubscription()
    stopLeaderGuard()
    lifecycleController.abort(createAbortError('MediaLibraryEngine disposed'))
    scheduler.dispose()
    snapshotListeners.clear()
    recordListeners.clear()
    syncInFlightBySource.clear()
    if (closeStoreOnDispose)
      void store.close()
  }

  return {
    init,
    getSnapshot: () => cachedSnapshot,
    subscribe(listener) {
      snapshotListeners.add(listener)
      return () => {
        snapshotListeners.delete(listener)
      }
    },
    onRecordUpdated(listener) {
      recordListeners.add(listener)
      return () => {
        recordListeners.delete(listener)
      }
    },
    enable,
    disable,
    pauseBackground,
    resumeBackground,
    syncFromIndex,
    runGc,
    runGcIfDue,
    resetDerivedState,
    setManualOverride,
    clearManualOverride,
    getManualOverride,
    retryItems,
    retryAllFailed,
    updateSourcePolicy,
    getLocalRecordForFile,
    requestForeground,
    queryAudit,
    getRecentMatched,
    getMediaVersions,
    listVersionGroups,
    listFolderSummaries,
    getLibraryOverview,
    dispose,
  }
}
