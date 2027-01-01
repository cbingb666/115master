import type { IndexedEntry, ScopeState, SourceId } from '@115master/file-index'
import type {
  MediaBinding,
  MediaRecordRow,
} from '@115master/media-library'
import type { MovieSourceResult as ScraperMovieResult } from '@115master/movie-source'
import { createFileUid, createSourceId } from '@115master/file-index'
import { createIdbFileIndexStore } from '@115master/file-index/idb'
import {
  buildMediaBindingFromEntry,
  buildMediaRecordFromResult,
  DEFAULT_MAX_AUTO_RETRIES,
  MEDIA_LIBRARY_SCHEMA_VERSION,
} from '@115master/media-library'
import { createIdbMediaLibraryStore } from '@115master/media-library/idb'

const APP_NAMESPACE = '100000001'
const FILE_INDEX_DB_PREFIX = '115master_file_index'
const MEDIA_LIBRARY_DB_PREFIX = '115master_media_library'
const STORE_INCARNATION = 'bench-inc-v1'

interface SeedOptions {
  namespace?: string
  size: number
  crossSourceActors?: boolean
  overlappingCodePrefixes?: boolean
  longMovieGenres?: boolean
  longQuickGenres?: boolean
  pending?: number
  failed?: number
  failureReason?: string
}

interface SeedResult {
  namespace: string
  matched: number
  pending: number
  failed: number
  entries: number
  records: number
  bindings: number
  avgRecordBytes: number
  totalRecordBytes: number
  seedMs: number
}

interface IdbOpStat {
  calls: number
  rows: number
  ms: number
}

interface IdbCapture {
  active: boolean
  ops: Record<string, IdbOpStat>
}

const capture: IdbCapture = { active: false, ops: {} }
let idbPatched = false

function nowMs() {
  return Date.now()
}

function openDb(name: string, version: number, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onupgradeneeded = () => upgrade(req.result)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error(`open ${name} failed`))
  })
}

function openExistingDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error(`open ${name} failed`))
  })
}

function deleteDb(name: string): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    const done = () => resolve()
    req.onsuccess = done
    req.onerror = done
    req.onblocked = done
  })
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('idb request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('idb tx failed'))
    tx.onabort = () => reject(tx.error ?? new Error('idb tx aborted'))
  })
}

async function readAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  const tx = db.transaction([storeName], 'readonly')
  return await reqToPromise(tx.objectStore(storeName).getAll() as IDBRequest<T[]>)
}

function fileIndexDbName(namespace: string): string {
  return `${FILE_INDEX_DB_PREFIX}_${namespace}`
}

function mediaLibraryDbName(namespace: string): string {
  return `${MEDIA_LIBRARY_DB_PREFIX}_${namespace}`
}

function openFileIndexRawDb(namespace: string): Promise<IDBDatabase> {
  return openDb(fileIndexDbName(namespace), 1, (db) => {
    if (!db.objectStoreNames.contains('meta'))
      db.createObjectStore('meta', { keyPath: 'key' })
    if (!db.objectStoreNames.contains('entries')) {
      const entries = db.createObjectStore('entries', { keyPath: 'uid' })
      entries.createIndex('sourceId', 'sourceId', { unique: false })
      entries.createIndex('source_parent', ['sourceId', 'parentKey'], { unique: false })
      entries.createIndex('source_kind', ['sourceId', 'kind'], { unique: false })
      entries.createIndex('source_kind_uid', ['sourceId', 'kind', 'uid'], { unique: true })
    }
    if (!db.objectStoreNames.contains('scopes')) {
      const scopes = db.createObjectStore('scopes', { keyPath: ['sourceId', 'scopeId'] })
      scopes.createIndex('sourceId', 'sourceId', { unique: false })
    }
    if (!db.objectStoreNames.contains('change_log')) {
      const changeLog = db.createObjectStore('change_log', { keyPath: ['sourceId', 'seq'] })
      changeLog.createIndex('sourceId', 'sourceId', { unique: false })
    }
  })
}

function openMediaLibraryRawDb(namespace: string): Promise<IDBDatabase> {
  return openDb(mediaLibraryDbName(namespace), 2, (db) => {
    if (!db.objectStoreNames.contains('bindings')) {
      const bindings = db.createObjectStore('bindings', { keyPath: 'fileUid' })
      bindings.createIndex('sourceId', 'sourceId', { unique: false })
      bindings.createIndex('mediaKey', 'mediaKey', { unique: false })
      bindings.createIndex('status', 'status', { unique: false })
      bindings.createIndex('presence', 'presence', { unique: false })
    }
    if (!db.objectStoreNames.contains('manual_overrides')) {
      const overrides = db.createObjectStore('manual_overrides', { keyPath: 'fileUid' })
      overrides.createIndex('sourceId', 'sourceId', { unique: false })
      overrides.createIndex('mediaKey', 'mediaKey', { unique: false })
    }
    if (!db.objectStoreNames.contains('records')) {
      const records = db.createObjectStore('records', { keyPath: 'mediaKey' })
      records.createIndex('dedupeQueryKey', 'dedupeQueryKey', { unique: false })
    }
    if (!db.objectStoreNames.contains('cursors'))
      db.createObjectStore('cursors', { keyPath: 'sourceId' })
    if (!db.objectStoreNames.contains('settings'))
      db.createObjectStore('settings', { keyPath: 'key' })
  })
}

async function writeRowsInChunks<T>(db: IDBDatabase, storeName: string, rows: readonly T[], chunkSize = 400): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize)
    const tx = db.transaction([storeName], 'readwrite')
    const store = tx.objectStore(storeName)
    for (const row of chunk)
      store.put(row)
    await txDone(tx)
  }
}

function makeEntry(
  sourceId: SourceId,
  serial: number,
  name: string,
  path: string,
  kind: IndexedEntry['kind'] = 'video',
): IndexedEntry {
  const nativeId = String(800_000_000 + serial)
  return {
    uid: createFileUid(sourceId, nativeId),
    sourceId,
    nativeId,
    parentNativeId: '0',
    name,
    path,
    kind,
    sizeBytes: 1_500_000_000 + serial * 1024,
    modifiedAtMs: 1_760_000_000_000 + serial * 1000,
    ...(kind === 'video' ? { contentHash: { algo: 'sha1', value: `benchsha_${serial}` } } : {}),
    scanEpoch: 1,
  }
}

function makeResult(
  binding: MediaBinding,
  variant: MediaRecordRow['mediaType'],
  serial: number,
): ScraperMovieResult {
  const origin = typeof location === 'undefined' ? 'http://127.0.0.1:5262' : location.origin
  const parsed = binding.parsedIdentity
  const title = parsed.title || `测试影片${serial}`
  const year = parsed.year ?? 2020
  const uniqueIds = variant === 'jav'
    ? [{ type: 'jav', value: parsed.javCode || `TST-${String(serial).padStart(5, '0')}`, default: true }]
    : variant === 'tv'
      ? [{ type: 'tmdb', value: String(300_000 + serial), default: true }]
      : [{ type: 'douban', value: `bench-m-${serial}`, default: true }]
  const result = {
    provider: { id: 'bench', name: 'BenchSource', baseUrl: origin, detailUrl: `${origin}/mock-assets/` },
    sources: ['BenchSource'],
    movie: {
      title,
      originalTitle: `${title} Original`,
      year: String(year),
      premiered: `${year}-06-15`,
      runtime: 118,
      plot: `${title} 是一部用于性能基准的虚构影片，记录包含完整的简介、演职员、标签、评分与多张剧照。`
        + '这是一段刻意接近真实刮削结果长度的中文简介，用于模拟数千条影库记录在 IndexedDB 中的序列化与反序列化开销。'
        + '所有内容均为合成数据，不包含任何真实影片信息或第三方站点抓取结果。',
      genres: [{ name: '剧情' }, { name: '悬疑' }, { name: '科幻' }],
      tags: [
        { name: '接码' },
        { name: '高清' },
        { name: '中文字幕' },
        { name: '虚构标签 A' },
        { name: '虚构标签 B' },
        { name: '虚构标签 C' },
      ],
      countries: ['中国大陆', '日本'],
      studios: [{ name: '虚构制片厂' }],
      directors: [{ name: '导演甲' }, { name: '导演乙' }],
      actors: Array.from({ length: 8 }, (_, index) => ({
        name: `${title}演员${index + 1}`,
        role: `角色${index + 1}`,
        order: index,
        thumb: `${origin}/mock-assets/avatar.svg`,
      })),
      ratings: [
        { name: 'BenchSource', value: 7.8, max: 10, votes: 12345, default: true },
        { name: 'SecondSource', value: 7.2, max: 10, votes: 4567 },
      ],
      uniqueIds,
      art: {
        poster: { url: `${origin}/mock-assets/sample.jpg` },
        landscape: { url: `${origin}/mock-assets/sample.webp` },
        fanart: Array.from({ length: 12 }, (_, index) => ({
          url: `${origin}/mock-assets/sample.jpg?still=${index}`,
          preview: `${origin}/mock-assets/sample.webp?still=${index}`,
        })),
      },
    },
  }
  return result as unknown as ScraperMovieResult
}

function buildFixture(options: SeedOptions) {
  const namespace = options.namespace ?? APP_NAMESPACE
  const size = Math.max(1, Math.floor(options.size))
  const pendingCount = Math.max(0, Math.floor(options.pending ?? Math.min(120, Math.max(24, Math.round(size * 0.04)))))
  const failedCount = Math.max(0, Math.floor(options.failed ?? Math.min(120, Math.max(24, Math.round(size * 0.04)))))
  const sourceId = createSourceId('115', namespace)
  const timestamp = nowMs()
  const entries: IndexedEntry[] = []
  const bindings: MediaBinding[] = []
  const records: MediaRecordRow[] = []
  let serial = 0
  let javCount = 0

  const addMatched = (
    name: string,
    path: string,
    variant: MediaRecordRow['mediaType'],
    recordSerial: number,
    scrapedAtMs: number,
  ) => {
    const entry = makeEntry(sourceId, serial, name, path)
    serial += 1
    const binding = buildMediaBindingFromEntry(entry, { policyVersion: 1, nowMs: timestamp })
    const result = makeResult(binding, variant, recordSerial)
    if (options.longQuickGenres) {
      result.movie.genres?.push({ name: `Genre ${recordSerial}` })
      result.movie.ratings = [{ name: 'BenchSource', value: 8.8, max: 10, votes: 12345, default: true }]
    }
    if (options.longMovieGenres && variant === 'movie') {
      result.movie.genres = [{ name: '4K' }, { name: `演示题材 ${recordSerial}` }]
      const covers = ['orbit', 'planet4', 'tide', 'dawn', 'planet5', 'planet3', 'planet6']
      result.movie.art = { poster: { url: `${location.origin}/mock-assets/films/${covers[recordSerial % covers.length]}.jpg` } }
    }
    if (options.crossSourceActors && variant === 'jav' && javCount < 3) {
      const db = javCount++ === 0
      const source = db ? 'JavDB' : 'JavBus'
      const baseUrl = db ? 'https://db.example' : 'https://bus.example'
      result.provider = { id: source, name: source, baseUrl }
      result.sources = [source]
      result.movie.actors = [{ name: '夏川', url: baseUrl + (db ? '/actors/a' : '/star/b') }]
    }
    const record = buildMediaRecordFromResult(binding, result, scrapedAtMs)
    binding.status = 'matched'
    binding.mediaKey = record.mediaKey
    binding.matchedSource = result.provider.name
    binding.elapsedMs = 120
    binding.scrapedAtMs = scrapedAtMs
    binding.updatedAtMs = timestamp
    entries.push(entry)
    bindings.push(binding)
    records.push(record)
    return { entry, binding, record }
  }

  const fallbackCount = Math.min(12, Math.max(4, Math.floor(pendingCount / 20)))
  for (let i = 0; i < size; i += 1) {
    const mod = i % 10
    const year = 2000 + (i % 20)
    if (options.longQuickGenres && mod === 4) {
      const name = `[SubsPlease] 测试动画${i} - 01 [1080p].mkv`
      addMatched(name, `/影库/动漫/${name}`, 'anime', i, timestamp - (i % 900) * 1000)
    }
    else if (mod <= 4) {
      addMatched(
        `测试影片${i}.${year}.1080p.BluRay.mkv`,
        `/影库/电影/测试影片${i} (${year})/测试影片${i}.${year}.1080p.BluRay.mkv`,
        'movie',
        i,
        timestamp - (i % 900) * 1000,
      )
    }
    else if (mod <= 6) {
      addMatched(
        `无年影片${i}.mkv`,
        `/影库/电影/无年影片${i}/无年影片${i}.mkv`,
        'movie',
        i,
        timestamp - (i % 900) * 1000,
      )
    }
    else if (mod <= 8) {
      addMatched(
        `测试剧集${i}.S01E0${1 + (i % 3)}.${year}.1080p.WEB-DL.mkv`,
        `/影库/剧集/测试剧集${i} (${year})/测试剧集${i}.S01E0${1 + (i % 3)}.${year}.1080p.WEB-DL.mkv`,
        'tv',
        i,
        timestamp - (i % 900) * 1000,
      )
    }
    else {
      const prefix = options.overlappingCodePrefixes && i % 20 === 9 ? 'TSTX' : 'TST'
      const code = `${prefix}-${String(i).padStart(5, '0')}`
      addMatched(
        `${code}.1080p.mp4`,
        `/影库/影片/${code}.1080p.mp4`,
        'jav',
        i,
        timestamp - (i % 900) * 1000,
      )
    }
  }

  /** 补一组“记录带年份、待刮绑定缺年份”的真实形态：触发本地记录兜底回查 */
  const fallbackTitles: string[] = []
  for (let j = 0; j < fallbackCount; j += 1) {
    const title = `复用影片${j}`
    fallbackTitles.push(title)
    const year = 2021
    addMatched(
      `${title}.${year}.1080p.BluRay.mkv`,
      `/影库/电影/${title} (${year})/${title}.${year}.1080p.BluRay.mkv`,
      'movie',
      10_000 + j,
      timestamp - (1000 + j) * 1000,
    )
  }

  for (let k = 0; k < pendingCount; k += 1) {
    const year = 2000 + (k % 20)
    let name: string
    let path: string
    if (k < fallbackTitles.length) {
      const title = fallbackTitles[k]!
      name = `${title}.mkv`
      path = `/影库/待刮/${name}`
    }
    else if (k % 4 === 0) {
      name = `待刮电影${k}.${year}.1080p.BluRay.mkv`
      path = `/影库/待刮/${name}`
    }
    else if (k % 4 === 1) {
      name = `待刮剧集${k}.S01E0${1 + (k % 3)}.${year}.1080p.WEB-DL.mkv`
      path = `/影库/待刮/${name}`
    }
    else if (k % 4 === 2) {
      const code = `PND-${String(k).padStart(5, '0')}`
      name = `${code}.1080p.mp4`
      path = `/影库/待刮/${name}`
    }
    else {
      name = `待刮电影${k}.${year}.1080p.HDTV.mkv`
      path = `/影库/待刮/${name}`
    }
    const entry = makeEntry(sourceId, serial, name, path)
    serial += 1
    const binding = buildMediaBindingFromEntry(entry, { policyVersion: 1, nowMs: timestamp })
    binding.status = 'pending'
    binding.updatedAtMs = timestamp
    entries.push(entry)
    bindings.push(binding)
  }

  for (let k = 0; k < failedCount; k += 1) {
    const year = 2000 + (k % 20)
    const name = `失败电影${k}.${year}.1080p.WEB-DL.mkv`
    const path = `/影库/失败/${name}`
    const entry = makeEntry(sourceId, serial, name, path)
    serial += 1
    const binding = buildMediaBindingFromEntry(entry, { policyVersion: 1, nowMs: timestamp })
    binding.status = 'failed'
    binding.failureReason = options.failureReason ?? '模拟刮削失败'
    binding.matchedSource = 'BenchSource'
    binding.elapsedMs = 92
    binding.retryCount = 1
    binding.scrapedAtMs = timestamp - k * 1000
    binding.updatedAtMs = timestamp
    entries.push(entry)
    bindings.push(binding)
  }

  const recordBytes = records.map(record => JSON.stringify(record).length)
  const totalRecordBytes = recordBytes.reduce((sum, bytes) => sum + bytes, 0)
  return {
    namespace,
    sourceId,
    entries,
    bindings,
    records,
    avgRecordBytes: records.length ? Math.round(totalRecordBytes / records.length) : 0,
    totalRecordBytes,
    pending: pendingCount,
    failed: failedCount,
  }
}

async function seedApp(options: SeedOptions): Promise<SeedResult> {
  const startedAt = performance.now()
  const fixture = buildFixture(options)
  const { namespace, sourceId } = fixture
  await deleteDb(fileIndexDbName(namespace))
  await deleteDb(mediaLibraryDbName(namespace))

  const fileDb = await openFileIndexRawDb(namespace)
  const mediaDb = await openMediaLibraryRawDb(namespace)
  try {
    const entryRows = fixture.entries.map(entry => ({
      ...entry,
      parentKey: entry.parentNativeId === null ? 'r' : `p:${entry.parentNativeId}`,
    }))
    const scopeState: ScopeState = {
      scopeId: 'all',
      sourceId,
      rootNativeId: '0',
      label: '全部文件',
      committedEpoch: 1,
      deltaCursor: JSON.stringify({
        v: 1,
        maxTimeMs: nowMs() + 365 * 24 * 60 * 60 * 1000,
        lastFullAtMs: nowMs(),
      }),
      updatedAtMs: nowMs(),
    }
    await writeRowsInChunks(fileDb, 'meta', [
      { key: 'storeIncarnation', value: STORE_INCARNATION },
      { key: `seq:${sourceId}`, headSeq: 0, minAvailableSeq: 0 },
    ])
    await writeRowsInChunks(fileDb, 'scopes', [scopeState])
    await writeRowsInChunks(fileDb, 'entries', entryRows)
    await writeRowsInChunks(fileDb, 'change_log', [])

    await writeRowsInChunks(mediaDb, 'settings', [{
      key: 'config',
      enabled: true,
      backgroundPaused: false,
      policyVersion: 1,
      updatedAtMs: nowMs(),
    }])
    await writeRowsInChunks(mediaDb, 'cursors', [{
      sourceId,
      storeIncarnation: STORE_INCARNATION,
      lastSeq: 0,
      updatedAtMs: nowMs(),
    }])
    await writeRowsInChunks(mediaDb, 'bindings', fixture.bindings)
    await writeRowsInChunks(mediaDb, 'records', fixture.records)
    await writeRowsInChunks(mediaDb, 'manual_overrides', [])
  }
  finally {
    fileDb.close()
    mediaDb.close()
  }

  return {
    namespace,
    matched: fixture.records.length,
    pending: fixture.pending,
    failed: fixture.failed,
    entries: fixture.entries.length,
    records: fixture.records.length,
    bindings: fixture.bindings.length,
    avgRecordBytes: fixture.avgRecordBytes,
    totalRecordBytes: fixture.totalRecordBytes,
    seedMs: Math.round(performance.now() - startedAt),
  }
}

function labelForStore(store: IDBObjectStore) {
  return store.name
}

function wrapIdbRequest<T>(req: IDBRequest<T>, label: string, method: string, startedAt: number): IDBRequest<T> {
  req.addEventListener('success', () => {
    if (!capture.active)
      return
    let rows = 0
    const result = req.result as unknown
    if (Array.isArray(result))
      rows = result.length
    else if (result !== undefined && result !== null)
      rows = 1
    const key = `${label}.${method}`
    const stat = capture.ops[key] ?? (capture.ops[key] = { calls: 0, rows: 0, ms: 0 })
    stat.calls += 1
    stat.rows += rows
    stat.ms += performance.now() - startedAt
  })
  return req
}

function instrumentIdb(): void {
  if (idbPatched)
    return
  idbPatched = true
  const protoStore = IDBObjectStore.prototype
  const protoIndex = IDBIndex.prototype
  const wrap = (
    proto: object,
    method: 'get' | 'getAll' | 'getAllKeys' | 'count',
    labelOf: (thisArg: IDBObjectStore | IDBIndex) => string,
  ) => {
    const original = (proto as Record<string, unknown>)[method]
    if (typeof original !== 'function')
      return
    (proto as Record<string, unknown>)[method] = function (this: IDBObjectStore | IDBIndex, ...args: unknown[]) {
      const startedAt = performance.now()
      const req = (original as (...a: unknown[]) => IDBRequest).apply(this, args) as IDBRequest
      if (capture.active)
        return wrapIdbRequest(req, labelOf(this), method, startedAt)
      return req
    }
  }
  wrap(protoStore, 'get', store => labelForStore(store as IDBObjectStore))
  wrap(protoStore, 'getAll', store => labelForStore(store as IDBObjectStore))
  wrap(protoStore, 'getAllKeys', store => labelForStore(store as IDBObjectStore))
  wrap(protoStore, 'count', store => labelForStore(store as IDBObjectStore))
  wrap(protoIndex, 'get', index => `${(index as IDBIndex).objectStore.name}.${(index as IDBIndex).name}`)
  wrap(protoIndex, 'getAll', index => `${(index as IDBIndex).objectStore.name}.${(index as IDBIndex).name}`)
  wrap(protoIndex, 'getAllKeys', index => `${(index as IDBIndex).objectStore.name}.${(index as IDBIndex).name}`)
  wrap(protoIndex, 'count', index => `${(index as IDBIndex).objectStore.name}.${(index as IDBIndex).name}`)
}

interface OpResult {
  iterations: number
  totalMs: number
  avgMs: number
  idbCallsPerIteration: number
  idbRowsPerIteration: number
  idbOps: Record<string, IdbOpStat>
}

async function measureOperation(
  name: string,
  iterations: number,
  fn: (iteration: number) => Promise<unknown>,
): Promise<[string, OpResult]> {
  const ops: Record<string, IdbOpStat> = {}
  let totalMs = 0
  for (let i = 0; i < iterations; i += 1) {
    capture.ops = {}
    capture.active = true
    const startedAt = performance.now()
    try {
      await fn(i)
    }
    finally {
      totalMs += performance.now() - startedAt
      capture.active = false
    }
    for (const [key, stat] of Object.entries(capture.ops)) {
      const existing = ops[key] ?? (ops[key] = { calls: 0, rows: 0, ms: 0 })
      existing.calls += stat.calls
      existing.rows += stat.rows
      existing.ms += stat.ms
    }
  }
  let calls = 0
  let rows = 0
  for (const stat of Object.values(ops)) {
    calls += stat.calls
    rows += stat.rows
  }
  return [name, {
    iterations,
    totalMs: Math.round(totalMs * 100) / 100,
    avgMs: Math.round((totalMs / iterations) * 100) / 100,
    idbCallsPerIteration: Math.round((calls / iterations) * 100) / 100,
    idbRowsPerIteration: Math.round((rows / iterations) * 100) / 100,
    idbOps: Object.fromEntries(Object.entries(ops).map(([key, stat]) => [key, {
      calls: Math.round((stat.calls / iterations) * 100) / 100,
      rows: Math.round((stat.rows / iterations) * 100) / 100,
      ms: Math.round((stat.ms / iterations) * 100) / 100,
    }] as [string, IdbOpStat])),
  }]
}

async function runStoreMicro(options: { namespace?: string } = {}) {
  instrumentIdb()
  const namespace = options.namespace ?? APP_NAMESPACE
  const sourceId = createSourceId('115', namespace)
  const store = createIdbMediaLibraryStore({ namespace })
  const indexStore = createIdbFileIndexStore({ namespace })
  const operations: Record<string, OpResult> = {}
  const firstUid = createFileUid(sourceId, '800000000')
  const firstMediaKey = 'douban:bench-m-0' as MediaRecordRow['mediaKey']
  /** 预热连接/一次性 schema 升级，避免把首次迁移耗时摊入单次查询均值 */
  const storeWarmStartedAt = performance.now()
  await store.getSettings()
  const storeWarmUpMs = Math.round((performance.now() - storeWarmStartedAt) * 100) / 100
  const indexWarmStartedAt = performance.now()
  await indexStore.getStoreIncarnation()
  const indexWarmUpMs = Math.round((performance.now() - indexWarmStartedAt) * 100) / 100

  const record = async (name: string, iterations: number, fn: (i: number) => Promise<unknown>) => {
    const [key, result] = await measureOperation(name, iterations, fn)
    operations[key] = result
  }
  try {
    await record('getCountsAll', 5, () => store.getCounts())
    await record('getRecentMatched', 5, () => store.getRecentMatched(3, sourceId))
    await record('queryAuditMatchedPage', 3, () => store.queryAudit({
      status: 'matched',
      presence: 'present',
      offset: 0,
      limit: 200,
    }))
    await record('listAllRecords', 1, () => store.listAllRecords())
    await record('listAllBindings', 1, () => store.listAllBindings())
    await record('listPendingBindings', 1, () => store.listPendingBindings())
    await record('listSiblingsRootVideoNfo', 1, () => indexStore.listSiblings(
      { sourceId, parentNativeId: '0' },
      ['video', 'nfo'],
    ))
    await record('getBinding', 100, () => store.getBinding(firstUid))
    await record('getRecord', 100, () => store.getRecord(firstMediaKey))
  }
  finally {
    store.close()
    indexStore.close()
  }
  const db = await openExistingDb(mediaLibraryDbName(namespace))
  let bindingCount = 0
  let recordCount = 0
  try {
    bindingCount = (await readAll<MediaBinding>(db, 'bindings')).length
    recordCount = (await readAll<MediaRecordRow>(db, 'records')).length
  }
  finally {
    db.close()
  }
  return { namespace, bindingCount, recordCount, storeWarmUpMs, indexWarmUpMs, operations }
}

async function clearApp(options: { namespace?: string } = {}) {
  const namespace = options.namespace ?? APP_NAMESPACE
  await deleteDb(fileIndexDbName(namespace))
  await deleteDb(mediaLibraryDbName(namespace))
  return { cleared: namespace }
}

declare global {
  interface Window {
    __guiBench: {
      exhaustMockRetry: () => Promise<void>
      seedApp: (options: SeedOptions) => Promise<SeedResult>
      runStoreMicro: (options?: { namespace?: string }) => Promise<unknown>
      clearApp: (options?: { namespace?: string }) => Promise<unknown>
      resetIdbCapture: () => void
      getIdbOps: () => Record<string, IdbOpStat>
      startIdbCapture: () => void
      stopIdbCapture: () => void
    }
  }
}

window.__guiBench = {
  seedApp,
  async exhaustMockRetry() {
    const store = createIdbMediaLibraryStore({ namespace: APP_NAMESPACE })
    try {
      const uid = createFileUid(createSourceId('115', APP_NAMESPACE), '265')
      const row = await store.getBinding(uid)
      if (row?.status !== 'failed' || row.fileSnapshot.name !== '雪夜列车.mkv')
        throw new Error('找不到模拟失败记录')
      await store.upsertBindings([{ ...row, retryCount: DEFAULT_MAX_AUTO_RETRIES, retryNotBeforeMs: undefined }])
    }
    finally {
      store.close()
    }
  },
  runStoreMicro,
  clearApp,
  resetIdbCapture() {
    capture.ops = {}
  },
  getIdbOps() {
    return capture.ops
  },
  startIdbCapture() {
    instrumentIdb()
    capture.ops = {}
    capture.active = true
  },
  stopIdbCapture() {
    capture.active = false
    return capture.ops
  },
}

const output = document.getElementById('bench-output')
if (output)
  output.textContent = 'bench api ready'
void MEDIA_LIBRARY_SCHEMA_VERSION
