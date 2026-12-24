import type { FileUid, SourceId } from '@115master/file-index'
import type {
  AuditQuery,
  AuditQueryResult,
  GcResult,
  IndexCursorRow,
  LibraryCounts,
  ManualOverride,
  ManualOverrideRow,
  MediaBinding,
  MediaKey,
  MediaLibrarySettingsRow,
  MediaLibraryStore,
  MediaRecordRow,
  RecentMatchedItem,
} from './types.ts'
import {
  buildAuditRowsAndFilter,
  buildRecentMatchedFromBindings,
  cloneBinding,
  cloneOverride,
  cloneRecord,
  collectReferencedMediaKeys,
  computeCountsFromBindings,
} from './utils.ts'

export class MemoryMediaLibraryStore implements MediaLibraryStore {
  private readonly bindings = new Map<FileUid, MediaBinding>()
  private readonly overrides = new Map<FileUid, ManualOverrideRow>()
  private readonly records = new Map<MediaKey, MediaRecordRow>()
  private readonly cursors = new Map<SourceId, IndexCursorRow>()
  private settings: MediaLibrarySettingsRow | undefined

  async getBinding(fileUid: FileUid): Promise<MediaBinding | undefined> {
    const found = this.bindings.get(fileUid)
    return found ? cloneBinding(found) : undefined
  }

  async getBindings(fileUids: readonly FileUid[]): Promise<MediaBinding[]> {
    const result: MediaBinding[] = []
    for (const uid of fileUids) {
      const found = this.bindings.get(uid)
      if (found)
        result.push(cloneBinding(found))
    }
    return result
  }

  async upsertBindings(bindings: readonly MediaBinding[]): Promise<void> {
    for (const binding of bindings)
      this.bindings.set(binding.fileUid, cloneBinding(binding))
  }

  async deleteBindings(fileUids: readonly FileUid[]): Promise<void> {
    for (const uid of fileUids)
      this.bindings.delete(uid)
  }

  async listBindingUidsBySource(sourceId: SourceId): Promise<FileUid[]> {
    const uids: FileUid[] = []
    for (const binding of this.bindings.values()) {
      if (binding.sourceId === sourceId)
        uids.push(binding.fileUid)
    }
    uids.sort()
    return uids
  }

  async listBindingsBySource(sourceId: SourceId): Promise<MediaBinding[]> {
    const result: MediaBinding[] = []
    for (const binding of this.bindings.values()) {
      if (binding.sourceId === sourceId)
        result.push(cloneBinding(binding))
    }
    result.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return result
  }

  async listBindingsByMediaKey(mediaKey: MediaKey): Promise<MediaBinding[]> {
    const result: MediaBinding[] = []
    for (const binding of this.bindings.values()) {
      if (binding.mediaKey === mediaKey)
        result.push(cloneBinding(binding))
    }
    result.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return result
  }

  async listAllBindings(): Promise<MediaBinding[]> {
    return [...this.bindings.values()].map(cloneBinding)
  }

  async listFailedBindingUids(): Promise<FileUid[]> {
    const result: FileUid[] = []
    for (const binding of this.bindings.values()) {
      if (binding.presence === 'present' && binding.status === 'failed')
        result.push(binding.fileUid)
    }
    result.sort()
    return result
  }

  async listPendingBindings(): Promise<MediaBinding[]> {
    const result: MediaBinding[] = []
    for (const binding of this.bindings.values()) {
      if (binding.presence !== 'present')
        continue
      if (
        binding.status === 'pending'
        || binding.pendingRetry
        || (binding.status === 'failed' && binding.retryNotBeforeMs !== undefined)
      ) {
        result.push(cloneBinding(binding))
      }
    }
    return result
  }

  async getOverride(fileUid: FileUid): Promise<ManualOverride | undefined> {
    const found = this.overrides.get(fileUid)
    return found ? cloneOverride(found.override) : undefined
  }

  async getOverrides(fileUids: readonly FileUid[]): Promise<Map<FileUid, ManualOverride>> {
    const result = new Map<FileUid, ManualOverride>()
    for (const uid of fileUids) {
      const found = this.overrides.get(uid)
      if (found)
        result.set(uid, cloneOverride(found.override))
    }
    return result
  }

  async listBindingSourceIds(): Promise<SourceId[]> {
    const sources = new Set<SourceId>()
    for (const binding of this.bindings.values())
      sources.add(binding.sourceId)
    return [...sources].sort()
  }

  async listOverridesBySource(sourceId: SourceId): Promise<ManualOverrideRow[]> {
    const result: ManualOverrideRow[] = []
    for (const row of this.overrides.values()) {
      if (row.sourceId === sourceId) {
        result.push({
          fileUid: row.fileUid,
          sourceId: row.sourceId,
          override: cloneOverride(row.override),
        })
      }
    }
    return result
  }

  async listAllOverrides(): Promise<ManualOverrideRow[]> {
    return [...this.overrides.values()].map(row => ({
      fileUid: row.fileUid,
      sourceId: row.sourceId,
      override: cloneOverride(row.override),
    }))
  }

  async upsertOverride(fileUid: FileUid, sourceId: SourceId, override: ManualOverride): Promise<void> {
    this.overrides.set(fileUid, {
      fileUid,
      sourceId,
      override: cloneOverride(override),
    })
  }

  async deleteOverride(fileUid: FileUid): Promise<void> {
    this.overrides.delete(fileUid)
  }

  async migrateOverrideUid(previousUid: FileUid, nextUid: FileUid, sourceId: SourceId): Promise<boolean> {
    if (previousUid === nextUid)
      return false
    const existing = this.overrides.get(previousUid)
    if (!existing)
      return false
    if (!this.overrides.has(nextUid)) {
      this.overrides.set(nextUid, {
        fileUid: nextUid,
        sourceId,
        override: cloneOverride(existing.override),
      })
    }
    this.overrides.delete(previousUid)
    return true
  }

  async getRecord(mediaKey: MediaKey): Promise<MediaRecordRow | undefined> {
    const found = this.records.get(mediaKey)
    return found ? cloneRecord(found) : undefined
  }

  async findRecordByDedupeKey(dedupeQueryKey: string): Promise<MediaRecordRow | undefined> {
    if (!dedupeQueryKey)
      return undefined
    for (const record of this.records.values()) {
      if (record.dedupeQueryKey === dedupeQueryKey)
        return cloneRecord(record)
    }
    return undefined
  }

  async upsertRecord(record: MediaRecordRow): Promise<void> {
    const next = cloneRecord(record)
    if (next.unreferencedSinceMs === undefined)
      delete next.unreferencedSinceMs
    this.records.set(next.mediaKey, next)
  }

  async commitMatch(record: MediaRecordRow, bindings: readonly MediaBinding[]): Promise<void> {
    const nextRecord = cloneRecord(record)
    delete nextRecord.unreferencedSinceMs
    this.records.set(nextRecord.mediaKey, nextRecord)
    for (const binding of bindings)
      this.bindings.set(binding.fileUid, cloneBinding(binding))
  }

  async listAllRecords(): Promise<MediaRecordRow[]> {
    return [...this.records.values()].map(cloneRecord)
  }

  async listRecordsByDedupeKeyPrefix(prefix: string): Promise<MediaRecordRow[]> {
    if (!prefix)
      return []
    const result: MediaRecordRow[] = []
    for (const record of this.records.values()) {
      if (record.dedupeQueryKey?.startsWith(prefix))
        result.push(cloneRecord(record))
    }
    return result
  }

  async getCounts(sourceId?: SourceId): Promise<LibraryCounts> {
    return computeCountsFromBindings(this.bindings.values(), sourceId)
  }

  async queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    return buildAuditRowsAndFilter(
      this.bindings.values(),
      mediaKey => (mediaKey ? this.records.get(mediaKey) : undefined),
      fileUid => this.overrides.get(fileUid)?.override,
      query,
    )
  }

  async getRecentMatched(limit = 3, sourceId?: SourceId): Promise<RecentMatchedItem[]> {
    return buildRecentMatchedFromBindings(
      this.bindings.values(),
      mediaKey => (mediaKey ? this.records.get(mediaKey) : undefined),
      Math.max(1, Math.floor(limit)),
      sourceId,
    )
  }

  async gcMissingAndOrphans(
    nowMs: number,
    missingGraceMs: number,
    orphanGraceMs: number,
  ): Promise<GcResult> {
    let purgedBindings = 0
    let purgedOverrides = 0
    let markedOrphans = 0
    let purgedRecords = 0

    // 阶段 1：清理超过宽限期的 missing bindings 及其失效 manual_overrides
    for (const [uid, binding] of [...this.bindings.entries()]) {
      if (
        binding.presence === 'missing'
        && binding.missingAtMs !== undefined
        && (nowMs - binding.missingAtMs) >= missingGraceMs
      ) {
        this.bindings.delete(uid)
        purgedBindings += 1
        if (this.overrides.delete(uid))
          purgedOverrides += 1
      }
    }

    /** 阶段 2：两阶段孤儿 records GC */
    const referenced = collectReferencedMediaKeys(this.bindings.values(), this.overrides.values())
    for (const [mediaKey, record] of [...this.records.entries()]) {
      if (referenced.has(mediaKey)) {
        if (record.unreferencedSinceMs !== undefined) {
          const restored = cloneRecord(record)
          delete restored.unreferencedSinceMs
          this.records.set(mediaKey, restored)
        }
        continue
      }

      if (record.unreferencedSinceMs === undefined) {
        this.records.set(mediaKey, { ...cloneRecord(record), unreferencedSinceMs: nowMs })
        markedOrphans += 1
      }
      else if ((nowMs - record.unreferencedSinceMs) >= orphanGraceMs) {
        this.records.delete(mediaKey)
        purgedRecords += 1
      }
    }

    return { purgedBindings, purgedOverrides, markedOrphans, purgedRecords }
  }

  async getCursor(sourceId: SourceId): Promise<IndexCursorRow | undefined> {
    const found = this.cursors.get(sourceId)
    return found ? { ...found } : undefined
  }

  async saveCursor(cursor: IndexCursorRow): Promise<void> {
    this.cursors.set(cursor.sourceId, { ...cursor })
  }

  async deleteCursor(sourceId: SourceId): Promise<void> {
    this.cursors.delete(sourceId)
  }

  async getSettings(): Promise<MediaLibrarySettingsRow | undefined> {
    return this.settings ? { ...this.settings } : undefined
  }

  async saveSettings(settings: MediaLibrarySettingsRow): Promise<void> {
    this.settings = { ...settings }
  }

  async resetDerivedState(options: { keepManualOverrides: boolean }): Promise<void> {
    this.bindings.clear()
    this.cursors.clear()

    if (!options.keepManualOverrides) {
      this.overrides.clear()
      this.records.clear()
      return
    }

    const pinnedKeys = new Set<string>()
    for (const row of this.overrides.values()) {
      if (row.override.mode === 'pinned_media')
        pinnedKeys.add(row.override.mediaKey)
    }

    for (const [mediaKey, record] of [...this.records.entries()]) {
      if (!pinnedKeys.has(mediaKey)) {
        this.records.delete(mediaKey)
      }
      else if (record.unreferencedSinceMs !== undefined) {
        const cleaned = cloneRecord(record)
        delete cleaned.unreferencedSinceMs
        this.records.set(mediaKey, cleaned)
      }
    }
  }

  close(): void {
    // 内存存储无底层连接，关闭为空操作。
  }
}

export function createMemoryMediaLibraryStore(): MemoryMediaLibraryStore {
  return new MemoryMediaLibraryStore()
}
