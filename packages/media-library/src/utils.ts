import type { ContentHash, IndexedEntry } from '@115master/file-index'
import type { IdentifyMediaInput, ParsedMediaIdentity } from '@115master/movie-code'
import type {
  AuditQuery,
  AuditRow,
  BindingFileSnapshot,
  DerivedFileCache,
  LibraryClockPort,
  LibraryCounts,
  ManualOverride,
  ManualOverrideRow,
  MediaBinding,
  MediaRecordRow,
  MediaVersionGroup,
  MediaVersionItem,
  RecentMatchedItem,
} from './types.ts'
import { extractQualityTags, identifyMedia } from '@115master/movie-code'
import { getMovieSourceMeta, isMovieSourceId } from '@115master/movie-source'
import { buildDedupeQueryKey, normalizeDedupeText } from './recordBuilder.ts'

export function createSystemClock(): LibraryClockPort {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: handle => globalThis.clearTimeout(handle),
  }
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

export function cloneContentHash(hash: ContentHash | undefined): ContentHash | undefined {
  if (!hash)
    return undefined
  return { algo: hash.algo, value: hash.value }
}

export function cloneFileSnapshot(snapshot: BindingFileSnapshot): BindingFileSnapshot {
  const copy: BindingFileSnapshot = {
    name: snapshot.name,
    parentNativeId: snapshot.parentNativeId,
    sizeBytes: snapshot.sizeBytes,
    modifiedAtMs: snapshot.modifiedAtMs,
  }
  if (snapshot.path !== undefined)
    copy.path = snapshot.path
  if (snapshot.contentHash !== undefined)
    copy.contentHash = cloneContentHash(snapshot.contentHash)
  return copy
}

export function cloneDerivedCache(derived: DerivedFileCache | undefined): DerivedFileCache | undefined {
  if (!derived)
    return undefined
  const copy: DerivedFileCache = {}
  if (derived.oshash)
    copy.oshash = { ...derived.oshash }
  if (derived.stream)
    copy.stream = { info: { ...derived.stream.info }, sizeBytes: derived.stream.sizeBytes, modifiedAtMs: derived.stream.modifiedAtMs }
  return copy
}

export function cloneOverride(override: ManualOverride): ManualOverride {
  if (override.mode === 'custom_query') {
    return {
      ...override,
      ...(override.externalIds ? { externalIds: { ...override.externalIds } } : {}),
    }
  }
  return { ...override }
}

export function cloneBinding(binding: MediaBinding): MediaBinding {
  const copy: MediaBinding = {
    ...binding,
    fileSnapshot: cloneFileSnapshot(binding.fileSnapshot),
    parsedIdentity: structuredClone(binding.parsedIdentity),
    qualityTags: [...binding.qualityTags],
  }
  if (binding.matchCandidates)
    copy.matchCandidates = binding.matchCandidates.map(cloneRecord)
  if (binding.derived !== undefined)
    copy.derived = cloneDerivedCache(binding.derived)
  return copy
}

export function cloneRecord(record: MediaRecordRow): MediaRecordRow {
  return structuredClone(record)
}

export function entryToFileSnapshot(entry: IndexedEntry): BindingFileSnapshot {
  const snapshot: BindingFileSnapshot = {
    name: entry.name,
    parentNativeId: entry.parentNativeId,
    sizeBytes: entry.sizeBytes,
    modifiedAtMs: entry.modifiedAtMs,
  }
  if (entry.path !== undefined)
    snapshot.path = entry.path
  if (entry.contentHash !== undefined)
    snapshot.contentHash = cloneContentHash(entry.contentHash)
  return snapshot
}

const EDITION_PATTERNS: ReadonlyArray<{ label: string, pattern: RegExp }> = [
  { label: 'Director\'s Cut', pattern: /(?:^|[\s._\-[({])director'?s[\s._-]*cut(?=$|[\s._\-\])}])/i },
  { label: 'Final Cut', pattern: /(?:^|[\s._\-[({])final[\s._-]*cut(?=$|[\s._\-\])}])/i },
  { label: 'Extended', pattern: /(?:^|[\s._\-[({])extended(?:[\s._-]*(?:cut|edition))?(?=$|[\s._\-\])}])/i },
  { label: 'Unrated', pattern: /(?:^|[\s._\-[({])unrated(?=$|[\s._\-\])}])/i },
  { label: 'Theatrical', pattern: /(?:^|[\s._\-[({])theatrical(?:[\s._-]*(?:cut|edition))?(?=$|[\s._\-\])}])/i },
  { label: 'Special Edition', pattern: /(?:^|[\s._\-[({])special[\s._-]*edition(?=$|[\s._\-\])}])/i },
  { label: 'Ultimate Edition', pattern: /(?:^|[\s._\-[({])ultimate[\s._-]*edition(?=$|[\s._\-\])}])/i },
  { label: 'Collector\'s Edition', pattern: /(?:^|[\s._\-[({])collector'?s[\s._-]*edition(?=$|[\s._\-\])}])/i },
  { label: 'Open Matte', pattern: /(?:^|[\s._\-[({])open[\s._-]*matte(?=$|[\s._\-\])}])/i },
  { label: 'Uncut', pattern: /(?:^|[\s._\-[({])uncut(?=$|[\s._\-\])}])/i },
  { label: 'IMAX', pattern: /(?:^|[\s._\-[({])imax(?=$|[\s._\-\])}])/i },
  { label: '3D', pattern: /(?:^|[\s._\-[({])3d(?=$|[\s._\-\])}])/i },
  { label: 'REMUX', pattern: /(?:^|[\s._\-[({])remux(?=$|[\s._\-\])}])/i },
  { label: '4K', pattern: /(?:^|[\s._\-[({])(?:4k|2160p|uhd)(?=$|[\s._\-\])}])/i },
]

const PART_INDEX_RE = /(?:^|[\s._\-[({])(?:cd|disc|disk|part|pt)[\s._-]*0*([1-9]\d?)(?=$|[\s._\-\])}])/i

export function extractEdition(fileName: string): string | undefined {
  const stem = fileName.replace(/\.[^.]+$/, '')
  const tags: string[] = []
  for (const item of EDITION_PATTERNS) {
    if (item.pattern.test(stem))
      tags.push(item.label)
  }
  return tags.length ? tags.join(' · ') : undefined
}

export function extractPartIndex(fileName: string): number | undefined {
  const stem = fileName.replace(/\.[^.]+$/, '')
  const match = PART_INDEX_RE.exec(stem)
  if (!match)
    return undefined
  const parsed = Number.parseInt(match[1]!, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

export function extractPathParentNames(path: string | undefined): string[] | undefined {
  if (!path)
    return undefined
  const normalized = path.replaceAll('\\', '/').trim()
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length <= 1)
    return undefined
  const dirs = segments.slice(0, -1).filter(seg => seg !== '.' && seg !== '..')
  if (!dirs.length)
    return undefined
  return dirs.slice(-3).reverse()
}

/** 自动匹配时，文件同时出现番号和季集标记，需要先消歧再选择来源。 */
export function identifyLibraryFile(input: IdentifyMediaInput) {
  const identity = identifyMedia(input)
  if (!identity.code || (identity.parsed.category !== 'tv_episode' && identity.parsed.category !== 'anime'))
    return identity

  const strict = identifyMedia(input, { mode: 'strict' })
  if (strict.codeAmbiguous && strict.tmdb && !('id' in strict.tmdb))
    delete strict.tmdb
  return strict
}

export function buildMediaBindingFromEntry(
  entry: IndexedEntry,
  options: {
    policyVersion: number
    nowMs: number
    parentDirNames?: readonly string[]
    override?: ManualOverride
  },
): MediaBinding {
  const parentDirNames = options.parentDirNames?.length
    ? options.parentDirNames
    : extractPathParentNames(entry.path)
  const identity = identifyLibraryFile({
    filename: entry.name,
    parentDirName: parentDirNames?.[0],
    parentDirNames,
  })
  const parsedIdentity = identity.parsed
  const qualityTags = extractQualityTags(entry.name)
  const edition = extractEdition(entry.name)
  const partIndex = extractPartIndex(entry.name)
  const dedupeQueryKey = buildDedupeQueryKey(parsedIdentity)

  const binding: MediaBinding = {
    fileUid: entry.uid,
    sourceId: entry.sourceId,
    fileSnapshot: entryToFileSnapshot(entry),
    presence: 'present',
    parsedIdentity,
    qualityTags,
    ...(parsedIdentity.season !== undefined ? { season: parsedIdentity.season } : {}),
    ...(parsedIdentity.episode !== undefined ? { episode: parsedIdentity.episode } : {}),
    ...(edition ? { edition } : {}),
    ...(partIndex !== undefined ? { partIndex } : {}),
    status: 'pending',
    ...(dedupeQueryKey ? { dedupeQueryKey } : {}),
    policyVersion: options.policyVersion,
    retryCount: 0,
    updatedAtMs: options.nowMs,
  }

  if (options.override) {
    if (options.override.mode === 'pinned_media') {
      binding.status = 'matched'
      binding.mediaKey = options.override.mediaKey
      binding.matchedSource = 'Manual'
      binding.scrapedAtMs = options.override.lockedAtMs
    }
    else if (options.override.mode === 'ignored') {
      binding.status = 'unmatched'
      binding.failureReason = '已手动忽略'
    }
  }

  return binding
}

export function isSameCoreIdentity(a: ParsedMediaIdentity, b: ParsedMediaIdentity): boolean {
  if (a.category !== b.category)
    return false
  if (normalizeDedupeText(a.title) !== normalizeDedupeText(b.title))
    return false
  if (a.year !== b.year)
    return false
  if (a.season !== b.season)
    return false
  if (a.episode !== b.episode)
    return false
  if ((a.javCode ?? '').toUpperCase() !== (b.javCode ?? '').toUpperCase())
    return false
  if (JSON.stringify(a.explicitIds ?? {}) !== JSON.stringify(b.explicitIds ?? {}))
    return false
  return true
}

export function isBareEpisodeFilename(fileName: string): boolean {
  const identity = identifyLibraryFile({ filename: fileName })
  return (identity.parsed.episode !== undefined || identity.parsed.season !== undefined)
    && !identity.parsed.title?.trim()
    && !identity.parsed.javCode
}

export function isSameContentHash(a?: ContentHash, b?: ContentHash): boolean {
  if (!a && !b)
    return true
  if (!a || !b)
    return false
  return a.algo === b.algo && a.value === b.value
}

export function isContentReplaced(prev: BindingFileSnapshot, next: BindingFileSnapshot): boolean {
  if (prev.sizeBytes !== next.sizeBytes)
    return true
  if (prev.contentHash && next.contentHash)
    return !isSameContentHash(prev.contentHash, next.contentHash)
  return prev.modifiedAtMs !== next.modifiedAtMs
}

/** 自动重试次数是否仍在允许范围内（含达到上限的「最后一次已排程重试」） */
export function canScheduleAutoRetry(retryCount: number, maxAutoRetries: number): boolean {
  return retryCount <= maxAutoRetries
}

/** 失败且在库的绑定是否仍有一次已排程的自动重试（退避失败或全源冷却） */
export function isAutoRetryScheduled(
  binding: Pick<MediaBinding, 'presence' | 'status' | 'pendingRetry' | 'retryCount' | 'retryNotBeforeMs'>,
  maxAutoRetries: number,
): boolean {
  return binding.presence === 'present'
    && binding.status === 'failed'
    && !binding.pendingRetry
    && binding.retryNotBeforeMs !== undefined
    && canScheduleAutoRetry(binding.retryCount, maxAutoRetries)
}

function countsAsRetrying(binding: MediaBinding): boolean {
  return binding.presence === 'present'
    && binding.status === 'failed'
    && !binding.pendingRetry
    && binding.retryNotBeforeMs !== undefined
}

export function normalizeLibraryCounts(counts?: Partial<LibraryCounts> | null): LibraryCounts {
  return {
    totalFiles: counts?.totalFiles ?? 0,
    presentFiles: counts?.presentFiles ?? 0,
    missingFiles: counts?.missingFiles ?? 0,
    matched: counts?.matched ?? 0,
    unmatched: counts?.unmatched ?? 0,
    failed: counts?.failed ?? 0,
    pending: counts?.pending ?? 0,
    processed: counts?.processed ?? 0,
    pendingRetry: counts?.pendingRetry ?? 0,
    retrying: counts?.retrying ?? 0,
    ...(counts?.queuedFailed ? { queuedFailed: counts.queuedFailed } : {}),
    ...(counts?.ignored ? { ignored: counts.ignored } : {}),
  }
}

export function issueCounts(counts: LibraryCounts) {
  const total = counts.unmatched - (counts.ignored ?? 0) + counts.failed
  const automatic = (counts.retrying ?? 0) + (counts.queuedFailed ?? 0)
  return { total, automatic, manual: total - automatic }
}

function isIgnored(binding: MediaBinding) {
  return binding.status === 'unmatched' && binding.failureReason === '已手动忽略'
}

export function matchesQueue(binding: MediaBinding, queue: AuditQuery['queue']) {
  if (!queue)
    return true
  if (binding.status === 'unmatched')
    return queue !== 'automatic' && !isIgnored(binding)
  if (binding.status !== 'failed')
    return false
  const automatic = binding.pendingRetry || binding.retryNotBeforeMs !== undefined
  return queue === 'issues' || (queue === 'automatic') === automatic
}

export function adjustBindingCounts(counts: LibraryCounts, binding: MediaBinding, delta: 1 | -1): void {
  counts.totalFiles += delta
  if (binding.presence === 'missing') {
    counts.missingFiles += delta
    return
  }
  counts.presentFiles += delta
  counts[binding.status] += delta
  if (binding.status === 'failed' && binding.pendingRetry)
    counts.queuedFailed = (counts.queuedFailed ?? 0) + delta
  if (isIgnored(binding))
    counts.ignored = (counts.ignored ?? 0) + delta
  if (binding.status !== 'pending')
    counts.processed += delta
  if (binding.pendingRetry)
    counts.pendingRetry += delta
  if (countsAsRetrying(binding))
    counts.retrying += delta
}

export function computeCountsFromBindings(bindings: Iterable<MediaBinding>, sourceId?: string): LibraryCounts {
  const counts: LibraryCounts = normalizeLibraryCounts()
  for (const binding of bindings) {
    if (sourceId === undefined || binding.sourceId === sourceId)
      adjustBindingCounts(counts, binding, 1)
  }
  return counts
}

export function buildAuditRow(
  binding: MediaBinding,
  record: MediaRecordRow | undefined,
  override?: ManualOverride,
): AuditRow {
  return {
    fileUid: binding.fileUid,
    sourceId: binding.sourceId,
    parentNativeId: binding.fileSnapshot.parentNativeId,
    fileName: binding.fileSnapshot.name,
    ...(binding.fileSnapshot.path !== undefined ? { path: binding.fileSnapshot.path } : {}),
    presence: binding.presence,
    parsedIdentity: binding.parsedIdentity,
    status: binding.status,
    ...(record?.title ? { matchedTitle: record.title } : {}),
    ...(record?.year !== undefined ? { matchedYear: record.year } : {}),
    ...(binding.matchedSource ? { matchedSource: binding.matchedSource } : {}),
    ...(record?.ids ? { ids: record.ids } : {}),
    ...(binding.elapsedMs !== undefined ? { elapsedMs: binding.elapsedMs } : {}),
    ...(binding.failureReason ? { failureReason: binding.failureReason } : {}),
    ...(binding.scrapedAtMs !== undefined ? { scrapedAtMs: binding.scrapedAtMs } : {}),
    ...(binding.mediaKey ? { mediaKey: binding.mediaKey } : {}),
    ...(binding.edition ? { edition: binding.edition } : {}),
    ...(binding.partIndex !== undefined ? { partIndex: binding.partIndex } : {}),
    ...(binding.contentChangedWarning ? { contentChangedWarning: true } : {}),
    ...(override ? { overrideMode: override.mode } : {}),
    retryCount: binding.retryCount,
    ...(binding.waitingForSource && binding.sourceWaitAttempts ? { sourceWaitAttempts: binding.sourceWaitAttempts } : {}),
    ...(binding.waitingForSource ? { waitingForSource: true } : {}),
    ...(binding.retryNotBeforeMs !== undefined ? { retryNotBeforeMs: binding.retryNotBeforeMs } : {}),
    ...(binding.pendingRetry ? { pendingRetry: true } : {}),
  }
}

function appendSourceSearchTerms(terms: string[], raw: string | undefined): void {
  const source = raw?.trim()
  if (!source)
    return
  terms.push(source)
  if (isMovieSourceId(source)) {
    const displayName = getMovieSourceMeta(source).name
    if (displayName && displayName !== source)
      terms.push(displayName)
  }
}

export function buildAuditSearchText(
  binding: Pick<MediaBinding, 'fileSnapshot' | 'parsedIdentity' | 'failureReason' | 'edition' | 'matchedSource'>,
  record?: Pick<MediaRecordRow, 'title' | 'sources'>,
): string {
  const terms = [
    binding.fileSnapshot.name,
    binding.fileSnapshot.path ?? '',
    binding.parsedIdentity.title ?? '',
    binding.parsedIdentity.javCode ?? '',
    record?.title ?? '',
    binding.failureReason ?? '',
    binding.edition ?? '',
  ]
  appendSourceSearchTerms(terms, binding.matchedSource)
  for (const source of record?.sources ?? [])
    appendSourceSearchTerms(terms, source)
  return terms.join(' ').toLowerCase()
}

export function buildAuditRowsAndFilter(
  bindings: Iterable<MediaBinding>,
  recordLookup: (mediaKey: MediaBinding['mediaKey']) => MediaRecordRow | undefined,
  overrideLookup: (fileUid: MediaBinding['fileUid']) => ManualOverride | undefined,
  query: AuditQuery,
): { rows: AuditRow[], total: number, counts: LibraryCounts } {
  const bindingList = Array.isArray(bindings) ? bindings : [...bindings]
  const counts = computeCountsFromBindings(bindingList, query.sourceId)
  const keyword = query.keyword?.trim().toLowerCase() ?? ''
  const filtered: AuditRow[] = []

  for (const binding of bindingList) {
    if (query.sourceId !== undefined && binding.sourceId !== query.sourceId)
      continue
    if (query.presence && query.presence !== 'all' && binding.presence !== query.presence)
      continue
    if (query.status && query.status !== 'all' && binding.status !== query.status)
      continue
    if (!matchesQueue(binding, query.queue))
      continue
    if (query.mediaType && binding.parsedIdentity.category !== query.mediaType)
      continue
    if (query.contentChangedOnly && !binding.contentChangedWarning)
      continue

    const record = binding.mediaKey ? recordLookup(binding.mediaKey) : undefined
    const override = overrideLookup(binding.fileUid)

    if (keyword && !buildAuditSearchText(binding, record).includes(keyword))
      continue

    filtered.push(buildAuditRow(binding, record, override))
  }

  filtered.sort((a, b) =>
    (b.scrapedAtMs ?? 0) - (a.scrapedAtMs ?? 0)
    || a.fileName.localeCompare(b.fileName)
    || (a.fileUid < b.fileUid ? -1 : a.fileUid > b.fileUid ? 1 : 0),
  )

  const offset = Math.max(0, Math.floor(query.offset || 0))
  const limit = Math.max(1, Math.floor(query.limit || 50))
  return {
    rows: filtered.slice(offset, offset + limit),
    total: filtered.length,
    counts,
  }
}

export function buildRecentMatchedFromBindings(
  bindings: Iterable<MediaBinding>,
  recordLookup: (mediaKey: MediaBinding['mediaKey']) => MediaRecordRow | undefined,
  limit: number,
  sourceId?: string,
): RecentMatchedItem[] {
  const candidates: MediaBinding[] = []
  for (const binding of bindings) {
    if (sourceId !== undefined && binding.sourceId !== sourceId)
      continue
    if (binding.presence !== 'present' || binding.status !== 'matched' || !binding.mediaKey)
      continue
    candidates.push(binding)
  }
  candidates.sort((a, b) =>
    (b.scrapedAtMs ?? b.updatedAtMs) - (a.scrapedAtMs ?? a.updatedAtMs)
    || a.fileSnapshot.name.localeCompare(b.fileSnapshot.name)
    || a.fileUid.localeCompare(b.fileUid),
  )

  const seenKeys = new Set<string>()
  const result: RecentMatchedItem[] = []
  for (const binding of candidates) {
    if (!binding.mediaKey || seenKeys.has(binding.mediaKey))
      continue
    const record = recordLookup(binding.mediaKey)
    if (!record)
      continue
    seenKeys.add(binding.mediaKey)
    result.push({
      fileUid: binding.fileUid,
      sourceId: binding.sourceId,
      mediaKey: record.mediaKey,
      title: record.title,
      mediaType: record.mediaType,
      ...(record.year !== undefined ? { year: record.year } : {}),
      ...(record.poster ? { poster: record.poster } : {}),
      scrapedAtMs: binding.scrapedAtMs ?? record.scrapedAtMs,
    })
    if (result.length >= limit)
      break
  }
  return result
}

export function toMediaVersionItem(binding: MediaBinding): MediaVersionItem {
  return {
    fileUid: binding.fileUid,
    sourceId: binding.sourceId,
    fileName: binding.fileSnapshot.name,
    ...(binding.fileSnapshot.path !== undefined ? { path: binding.fileSnapshot.path } : {}),
    sizeBytes: binding.fileSnapshot.sizeBytes,
    presence: binding.presence,
    qualityTags: [...binding.qualityTags],
    ...(binding.season !== undefined ? { season: binding.season } : {}),
    ...(binding.episode !== undefined ? { episode: binding.episode } : {}),
    ...(binding.edition ? { edition: binding.edition } : {}),
    ...(binding.partIndex !== undefined ? { partIndex: binding.partIndex } : {}),
    ...(binding.matchedSource ? { matchedSource: binding.matchedSource } : {}),
    ...(binding.contentChangedWarning ? { contentChangedWarning: true } : {}),
  }
}

export function sortVersionItems(items: MediaVersionItem[]): MediaVersionItem[] {
  return items.sort((a, b) => {
    if (a.presence !== b.presence)
      return a.presence === 'present' ? -1 : 1
    if ((a.season ?? -1) !== (b.season ?? -1))
      return (a.season ?? -1) - (b.season ?? -1)
    if ((a.episode ?? -1) !== (b.episode ?? -1))
      return (a.episode ?? -1) - (b.episode ?? -1)
    if ((a.partIndex ?? -1) !== (b.partIndex ?? -1))
      return (a.partIndex ?? -1) - (b.partIndex ?? -1)
    return b.sizeBytes - a.sizeBytes || a.fileName.localeCompare(b.fileName)
  })
}

export function buildMediaVersionGroup(
  mediaKey: MediaVersionGroup['mediaKey'],
  bindings: readonly MediaBinding[],
  record?: MediaRecordRow,
): MediaVersionGroup {
  const versions = sortVersionItems(bindings.map(toMediaVersionItem))
  const presentCount = versions.filter(v => v.presence === 'present').length
  return {
    mediaKey,
    ...(record ? { record } : {}),
    versions,
    totalCount: versions.length,
    presentCount,
  }
}

export function collectReferencedMediaKeys(
  bindings: Iterable<MediaBinding>,
  overrides: Iterable<ManualOverrideRow>,
): Set<string> {
  const referenced = new Set<string>()
  for (const binding of bindings) {
    if (binding.mediaKey)
      referenced.add(binding.mediaKey)
  }
  for (const row of overrides) {
    if (row.override.mode === 'pinned_media')
      referenced.add(row.override.mediaKey)
  }
  return referenced
}
