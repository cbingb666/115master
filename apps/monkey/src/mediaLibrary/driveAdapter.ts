import type { Drive115, Share } from '@115master/drive115'
import type {
  EntryKind,
  FileSourceCapabilities,
  FileSourceDeltaEvent,
  FileSourceDeltaPage,
  FileSourceDeltaRequest,
  FileSourceListPage,
  FileSourceListRequest,
  FileSourcePort,
  IndexedEntry,
  SourceEntryInput,
  SourceId,
} from '@115master/file-index'
import type { FileCapabilitiesPort } from '@115master/media-library'
import type { DriveDirectoryEntry, DriveFolderInfo, LibraryErrorKind, LibraryScope } from './types'
import { Core } from '@115master/drive115'
import {
  classifyEntryKind,
  createFileUid,
  createSourceId,
} from '@115master/file-index'
import { getMemberFlowPolicy } from '@115master/movie-source'
import { calculateDriveOshash } from '@/adapters/movieSource/oshash'
import { createFavoriteTimePages } from '@/hooks/useDriveList/favoriteTimePages'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseResourceUrl } from '@/utils/resourceUrl'
import { normalizeLibraryScope } from './types'

export const DRIVE115_PAGE_LIMIT = 1150
export const DRIVE115_INCREMENTAL_OVERLAP_MS = 60_000
export const DRIVE115_FULL_RESCAN_INTERVAL_MS = 24 * 60 * 60 * 1000

export interface Drive115EntryExt {
  pickCode?: string
  durationSec?: number
  vdi?: number
  /** 115 `user_ptime`（毫秒），与 `o: 'user_ptime'` 倒序增量水位线严格同源 */
  ptimeMs?: number
  starred?: boolean
  labels?: DriveFolderFileLabels['labels']
}

export interface Drive115SourceErrorMeta {
  readonly retryable?: boolean
  readonly rateLimited?: boolean
  readonly captchaRequired?: boolean
  readonly code?: number | string
}

export class Drive115SourceError extends Error {
  readonly retryable: boolean
  readonly rateLimited: boolean
  readonly captchaRequired: boolean
  readonly code?: number | string

  constructor(
    readonly kind: LibraryErrorKind,
    message: string,
    readonly unavailableFolderIds?: string[],
    readonly retryAfterMs?: number,
    meta: Drive115SourceErrorMeta = {},
  ) {
    super(message)
    this.name = 'Drive115SourceError'
    this.retryable = meta.retryable ?? (kind === 'network')
    this.rateLimited = Boolean(meta.rateLimited)
    this.captchaRequired = Boolean(meta.captchaRequired)
    this.code = meta.code
  }
}

function clampDrive115RetryAfterMs(rawRetryAfterMs: number | undefined): number {
  const policy = getMemberFlowPolicy('drive115:list')
  const [minClamp, maxClamp] = policy.circuitBreaker.retryAfterClampMs
  if (typeof rawRetryAfterMs === 'number' && Number.isFinite(rawRetryAfterMs) && rawRetryAfterMs > 0)
    return Math.min(maxClamp, Math.max(minClamp, Math.round(rawRetryAfterMs)))
  return policy.circuitBreaker.baseCooldownMs
}

/** 将 115 专有错误码（99/990001/911/590075/404/405/429）按声明表全部收口在宿主适配层。 */
export function classifyDrive115Error(error: unknown): Drive115SourceError {
  if (error instanceof Drive115SourceError)
    return error

  const policy = getMemberFlowPolicy('drive115:list')
  const err = error as {
    code?: string | number
    errNo?: string | number
    status?: number
    statusCode?: number
    action?: string
    retryAfterMs?: number
    message?: string
  } | undefined

  const status = typeof err?.statusCode === 'number'
    ? err.statusCode
    : (typeof err?.status === 'number' ? err.status : undefined)
  const rawCode = err?.code ?? err?.errNo
  const numericCode = typeof rawCode === 'number'
    ? rawCode
    : (typeof rawCode === 'string' && /^-?\d+$/.test(rawCode.trim()) ? Number(rawCode) : Number.NaN)

  if (
    err?.action === 'relogin'
    || status === 401
    || rawCode === 'SESSION_EXPIRED'
    || numericCode === 99
    || numericCode === 990001
  ) {
    return new Drive115SourceError('auth', '登录状态已失效，请重新登录后重试。', undefined, undefined, {
      retryable: false,
      code: Number.isNaN(numericCode) ? rawCode : numericCode,
    })
  }

  const isCaptcha = err?.action === 'verify'
    || (rawCode !== undefined && policy.errorSignals.challengeCodes?.includes(rawCode))
    || (!Number.isNaN(numericCode) && Boolean(policy.errorSignals.challengeCodes?.includes(numericCode)))
  if (isCaptcha) {
    return new Drive115SourceError(
      'captcha',
      err?.message || '网盘操作过于频繁，请完成人机验证后重试。',
      undefined,
      undefined,
      {
        retryable: false,
        captchaRequired: true,
        code: Number.isNaN(numericCode) ? (rawCode ?? 911) : numericCode,
      },
    )
  }

  if (status === 404 || rawCode === 'NOT_FOUND') {
    return new Drive115SourceError('folder_unavailable', '所选目录已不可用，请重新选择目录。', undefined, undefined, {
      retryable: false,
      code: Number.isNaN(numericCode) ? rawCode : numericCode,
    })
  }

  const isRateLimited = (status !== undefined && policy.errorSignals.rateLimitStatuses.includes(status))
    || (rawCode !== undefined && policy.errorSignals.rateLimitCodes?.includes(rawCode))
    || (!Number.isNaN(numericCode) && (
      numericCode === Core.Drive115ErrorCode.RateLimited
      || policy.errorSignals.rateLimitCodes?.includes(numericCode)
    ))
  if (isRateLimited) {
    return new Drive115SourceError(
      'rate_limit',
      '网盘请求过于频繁，请稍后重试。',
      undefined,
      clampDrive115RetryAfterMs(err?.retryAfterMs),
      {
        retryable: true,
        rateLimited: true,
        code: Number.isNaN(numericCode) ? rawCode : numericCode,
      },
    )
  }

  return new Drive115SourceError('network', err?.message || '暂时无法连接网盘，请检查网络后重试。')
}

function toTimestampMs(raw: unknown): number {
  const num = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : 0
  if (!Number.isFinite(num) || num <= 0)
    return 0
  return num > 10_000_000_000 ? Math.floor(num) : Math.floor(num * 1000)
}

export function extractDrive115Ext(entry: Pick<IndexedEntry, 'ext'>): Drive115EntryExt {
  const raw = entry.ext
  if (!raw || typeof raw !== 'object')
    return {}
  return {
    ...(typeof raw.pickCode === 'string' ? { pickCode: raw.pickCode } : {}),
    ...(typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? { durationSec: raw.durationSec } : {}),
    ...(typeof raw.vdi === 'number' && Number.isFinite(raw.vdi) ? { vdi: raw.vdi } : {}),
    ...(typeof raw.ptimeMs === 'number' && Number.isFinite(raw.ptimeMs) && raw.ptimeMs > 0 ? { ptimeMs: raw.ptimeMs } : {}),
    ...(typeof raw.starred === 'boolean' ? { starred: raw.starred } : {}),
    ...(Array.isArray(raw.labels) ? { labels: raw.labels } : {}),
  }
}

function fileLabels(tags: Share.Entity.FileItem['fl']): DriveFolderFileLabels['labels'] {
  return (Array.isArray(tags) ? tags : []).map(tag => ({
    id: String(tag.id ?? ''),
    name: String(tag.name ?? ''),
    color: String(tag.color ?? ''),
  })).filter(tag => tag.id && tag.name)
}

export function filesItemToSourceEntryInput(item: Share.Entity.FilesItem): SourceEntryInput {
  const isDirectory = item.fc === 0
  const name = item.n || ''
  const kind: EntryKind = isDirectory
    ? 'directory'
    : item.iv === 1
      ? 'video'
      : classifyEntryKind(name)

  const ptimeMs = toTimestampMs(item.t)
  const utimeMs = toTimestampMs(item.tu)
  const ext: Drive115EntryExt | undefined = isDirectory
    ? undefined
    : {
        ...(item.pc ? { pickCode: item.pc } : {}),
        ...(typeof item.play_long === 'number' && item.play_long > 0 ? { durationSec: item.play_long } : {}),
        ...(typeof item.vdi === 'number' ? { vdi: item.vdi } : {}),
        ...(ptimeMs > 0 ? { ptimeMs } : {}),
        starred: Number(item.m) === 1,
        labels: fileLabels(item.fl),
      }

  const modifiedAtMs = Math.max(ptimeMs, utimeMs)
  return {
    nativeId: getFilesItemId(item),
    parentNativeId: getFilesItemParent(item) || '0',
    name,
    kind,
    sizeBytes: isDirectory ? 0 : (Number(item.s) || 0),
    modifiedAtMs,
    ...(!isDirectory && item.sha ? { contentHash: { algo: 'sha1' as const, value: item.sha } } : {}),
    ...(ext && Object.keys(ext).length > 0 ? { ext: Object.freeze(ext) } : {}),
  }
}

export function filesItemToIndexedEntry(
  item: Share.Entity.FilesItem,
  sourceId: SourceId,
  scanEpoch = 0,
): IndexedEntry {
  const input = filesItemToSourceEntryInput(item)
  return {
    ...input,
    uid: createFileUid(sourceId, input.nativeId),
    sourceId,
    scanEpoch,
  }
}

interface Drive115ListCursor {
  phase: 'video' | 'nfo' | 'direct'
  offset: number
}

function encodeListCursor(cursor: Drive115ListCursor): string {
  return `${cursor.phase}:${cursor.offset}`
}

function decodeListCursor(raw: string | undefined, defaultPhase: Drive115ListCursor['phase']): Drive115ListCursor {
  if (!raw)
    return { phase: defaultPhase, offset: 0 }
  const sep = raw.indexOf(':')
  if (sep <= 0) {
    const parsed = Number(raw)
    return { phase: defaultPhase, offset: Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0 }
  }
  const phase = raw.slice(0, sep) as Drive115ListCursor['phase']
  const offset = Number(raw.slice(sep + 1))
  if ((phase !== 'video' && phase !== 'nfo' && phase !== 'direct') || !Number.isFinite(offset) || offset < 0)
    return { phase: defaultPhase, offset: 0 }
  return { phase, offset: Math.floor(offset) }
}

interface Drive115DeltaCursor {
  v: 1
  maxTimeMs: number
  lastFullAtMs: number
  offset?: number
  maxSeenMs?: number
}

export function encodeDrive115DeltaCursor(maxTimeMs: number, lastFullAtMs: number): string {
  const payload: Drive115DeltaCursor = {
    v: 1,
    maxTimeMs: Math.max(0, Math.floor(maxTimeMs)),
    lastFullAtMs: Math.max(0, Math.floor(lastFullAtMs)),
  }
  return JSON.stringify(payload)
}

function decodeDrive115DeltaCursor(raw: string | undefined): Drive115DeltaCursor | undefined {
  if (!raw)
    return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<Drive115DeltaCursor>
    if (
      parsed.v === 1
      && typeof parsed.maxTimeMs === 'number'
      && Number.isFinite(parsed.maxTimeMs)
      && typeof parsed.lastFullAtMs === 'number'
      && Number.isFinite(parsed.lastFullAtMs)
    ) {
      return {
        v: 1,
        maxTimeMs: parsed.maxTimeMs,
        lastFullAtMs: parsed.lastFullAtMs,
        ...(typeof parsed.offset === 'number' && Number.isFinite(parsed.offset) ? { offset: parsed.offset } : {}),
        ...(typeof parsed.maxSeenMs === 'number' && Number.isFinite(parsed.maxSeenMs) ? { maxSeenMs: parsed.maxSeenMs } : {}),
      }
    }
  }
  catch {}
  return undefined
}

async function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0)
    return
  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export interface DriveFolderFileLabels {
  fid: string
  starred: boolean
  labels: Array<{ id: string, name: string, color: string }>
}

export interface Drive115FileSource extends FileSourcePort {
  listSubfolders: (cid: string, signal: AbortSignal) => Promise<DriveDirectoryEntry[]>
  getFolderInfo: (cid: string, signal: AbortSignal) => Promise<DriveFolderInfo | undefined>
  getFavoriteVideoUids: (signal: AbortSignal) => Promise<string[]>
  getFolderFileLabels: (cid: string, signal: AbortSignal) => Promise<DriveFolderFileLabels[]>
  invalidateFolderLabels: (cid?: string) => void
  validateAndDedupeFolders: (scope: LibraryScope, signal: AbortSignal) => Promise<string[]>
  clearCaches: () => void
}

export interface CreateDrive115FileSourceOptions {
  now?: () => number
  fullRescanIntervalMs?: number
  /** 页间节流最小间隔（毫秒），默认读取声明表 `drive115:list` 配置 */
  pageIntervalMs?: number
}

/**
 * 115 网盘文件来源适配器：
 * 实现 `@115master/file-index` 的 `FileSourcePort`，将所有 115 专有参数
 * （`cid`/`fid`/`offset`/`limit=1150`/`cur`/`user_ptime`/`code===99`/侧车 `.nfo` 拉取）完全收口在宿主层。
 */
export function createDrive115FileSource(
  drive: Drive115,
  uid: string,
  options: CreateDrive115FileSourceOptions = {},
): Drive115FileSource {
  const sourceId = createSourceId('115', uid)
  const now = options.now ?? (() => Date.now())
  const fullRescanIntervalMs = options.fullRescanIntervalMs ?? DRIVE115_FULL_RESCAN_INTERVAL_MS
  const listPolicy = getMemberFlowPolicy('drive115:list')
  const basePageIntervalMs = Math.max(0, options.pageIntervalMs ?? listPolicy.pacing.backgroundMinIntervalMs)
  const maxPageIntervalMs = Math.max(basePageIntervalMs, 2_000)
  const capabilities: Readonly<FileSourceCapabilities> = Object.freeze({
    incrementalDelta: true,
    recursiveListing: true,
    stableNativeId: true,
  })
  const ancestorCache = new Map<string, string[] | null>()
  const ancestorInFlight = new Map<string, {
    controller: AbortController
    subscribers: Set<AbortSignal>
    promise: Promise<readonly string[]>
  }>()
  const fileLabelCache = new Map<string, DriveFolderFileLabels[]>()

  let lastPageRequestAt = 0
  let currentPageIntervalMs = basePageIntervalMs
  let paceQueue: Promise<void> = Promise.resolve()

  async function pacePageRequest(signal: AbortSignal, minimumIntervalMs = 0): Promise<void> {
    const previous = paceQueue
    let release!: () => void
    paceQueue = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      await previous
      signal.throwIfAborted()
      if (lastPageRequestAt > 0) {
        const remaining = lastPageRequestAt + Math.max(minimumIntervalMs, currentPageIntervalMs) - now()
        if (remaining > 0)
          await sleepAbortable(remaining, signal)
      }
      lastPageRequestAt = now()
    }
    finally {
      release()
    }
  }

  async function callWithRetry<T>(
    signal: AbortSignal,
    fn: () => Promise<T>,
  ): Promise<T> {
    let attempt = 0
    while (true) {
      signal.throwIfAborted()
      try {
        const result = await fn()
        if (currentPageIntervalMs > basePageIntervalMs)
          currentPageIntervalMs = Math.max(basePageIntervalMs, Math.floor(currentPageIntervalMs * 0.85))
        return result
      }
      catch (error) {
        if (signal.aborted)
          throw error
        const classified = classifyDrive115Error(error)
        if (classified.rateLimited && currentPageIntervalMs > 0)
          currentPageIntervalMs = Math.min(maxPageIntervalMs, currentPageIntervalMs * 2)
        if (
          classified.kind === 'auth'
          || classified.kind === 'folder_unavailable'
          || classified.captchaRequired
          || !classified.retryable
          || attempt >= 2
        ) {
          throw classified
        }
        attempt += 1
        const waitMs = classified.retryAfterMs ?? (attempt * 400)
        await sleepAbortable(waitMs, signal)
      }
    }
  }

  function assertDriveResponseOk(response: { state?: boolean, error?: string, errNo?: number | string } | undefined, fallback: string) {
    if (!response?.state) {
      const err = new Error(response?.error || fallback) as Error & { code?: number, errNo?: number | string }
      if (response?.errNo !== undefined) {
        err.errNo = response.errNo
        err.code = Number(response.errNo)
      }
      throw classifyDrive115Error(err)
    }
  }

  async function listEntries(req: FileSourceListRequest): Promise<FileSourceListPage> {
    const limit = Math.max(1, Math.min(DRIVE115_PAGE_LIMIT, Math.floor(req.pageSize ?? DRIVE115_PAGE_LIMIT)))
    const kindSet = req.kinds && req.kinds.length > 0 ? new Set<EntryKind>(req.kinds) : undefined
    const wantVideos = !kindSet || kindSet.has('video')
    const wantNfo = !kindSet || kindSet.has('nfo')

    if (!req.recursive) {
      const { offset } = decodeListCursor(req.cursor, 'direct')
      const response = await callWithRetry(req.signal, async () => {
        await pacePageRequest(req.signal)
        const res = await drive.file.getFiles({
          aid: 1,
          cid: req.rootNativeId,
          offset,
          limit,
          show_dir: 1,
          cur: 1,
          fc_mix: 1,
          o: 'user_ptime',
          asc: 0,
          custom_order: 1,
        }, req.signal)
        assertDriveResponseOk(res, '暂时无法连接网盘')
        return res
      })

      const rawItems = response.data ?? []
      const items: SourceEntryInput[] = []
      for (const raw of rawItems) {
        const entry = filesItemToSourceEntryInput(raw)
        if (kindSet && !kindSet.has(entry.kind))
          continue
        items.push(entry)
      }
      const totalCount = typeof response.count === 'number' && Number.isFinite(response.count)
        ? response.count
        : undefined
      const nextOffset = offset + rawItems.length
      const hasMore = rawItems.length > 0 && (
        totalCount !== undefined ? nextOffset < totalCount : rawItems.length >= limit
      )
      return {
        items,
        ...(hasMore ? { nextCursor: encodeListCursor({ phase: 'direct', offset: nextOffset }) } : {}),
        ...(totalCount !== undefined ? { totalHint: totalCount } : {}),
      }
    }

    const defaultPhase: Drive115ListCursor['phase'] = wantVideos ? 'video' : 'nfo'
    const cursor = decodeListCursor(req.cursor, defaultPhase)

    if (cursor.phase === 'video' && wantVideos) {
      const response = await callWithRetry(req.signal, async () => {
        await pacePageRequest(req.signal)
        const res = await drive.file.getFiles({
          aid: 1,
          cid: req.rootNativeId,
          offset: cursor.offset,
          limit,
          type: 4,
          show_dir: 0,
          cur: 0,
          o: 'user_ptime',
          asc: 0,
          custom_order: 1,
        }, req.signal)
        assertDriveResponseOk(res, '暂时无法连接网盘')
        return res
      })

      const rawItems = response.data ?? []
      const items: SourceEntryInput[] = []
      for (const raw of rawItems) {
        if (raw.fc !== 1)
          continue
        items.push(filesItemToSourceEntryInput(raw))
      }

      const totalCount = typeof response.count === 'number' && Number.isFinite(response.count)
        ? response.count
        : undefined
      const nextOffset = cursor.offset + rawItems.length
      const hasMoreVideos = rawItems.length > 0 && (
        totalCount !== undefined ? nextOffset < totalCount : rawItems.length >= limit
      )

      const nextCursor = hasMoreVideos
        ? encodeListCursor({ phase: 'video', offset: nextOffset })
        : wantNfo
          ? encodeListCursor({ phase: 'nfo', offset: 0 })
          : undefined

      return {
        items,
        ...(nextCursor ? { nextCursor } : {}),
        ...(cursor.offset === 0 && totalCount !== undefined ? { totalHint: totalCount } : {}),
      }
    }

    if (cursor.phase === 'nfo' && wantNfo) {
      if (typeof drive.file.searchFiles !== 'function')
        return { items: [] }

      try {
        await pacePageRequest(req.signal)
        const response = await drive.file.searchFiles({
          aid: 1,
          cid: req.rootNativeId,
          offset: cursor.offset,
          limit,
          search_value: '.nfo',
          suffix: 'nfo',
          show_dir: 0,
          fc: 2,
          o: 'user_ptime',
          asc: 0,
        }, req.signal)
        if (!response?.state)
          return { items: [] }

        const rawItems = response.data ?? []
        const items: SourceEntryInput[] = []
        for (const raw of rawItems) {
          if (raw.fc !== 1)
            continue
          const entry = filesItemToSourceEntryInput(raw)
          if (entry.kind === 'nfo')
            items.push(entry)
        }
        const totalCount = typeof response.count === 'number' && Number.isFinite(response.count)
          ? response.count
          : undefined
        const nextOffset = cursor.offset + rawItems.length
        const hasMore = rawItems.length > 0 && (
          totalCount !== undefined ? nextOffset < totalCount : rawItems.length >= limit
        )
        return {
          items,
          ...(hasMore ? { nextCursor: encodeListCursor({ phase: 'nfo', offset: nextOffset }) } : {}),
        }
      }
      catch (error) {
        if (req.signal.aborted)
          throw error
        return { items: [] }
      }
    }

    return { items: [] }
  }

  async function listDelta(req: FileSourceDeltaRequest): Promise<FileSourceDeltaPage> {
    const parsed = decodeDrive115DeltaCursor(req.cursor)
    const currentMs = now()
    if (!parsed || (currentMs - parsed.lastFullAtMs) >= fullRescanIntervalMs) {
      return {
        events: [],
        nextCursor: '',
        hasMore: false,
        resetRequired: true,
      }
    }

    const watermarkMs = Math.max(0, parsed.maxTimeMs - DRIVE115_INCREMENTAL_OVERLAP_MS)
    const offset = parsed.offset ?? 0
    const response = await callWithRetry(req.signal, async () => {
      await pacePageRequest(req.signal)
      const res = await drive.file.getFiles({
        aid: 1,
        cid: req.rootNativeId,
        offset,
        limit: DRIVE115_PAGE_LIMIT,
        type: 4,
        show_dir: 0,
        cur: 0,
        o: 'user_ptime',
        asc: 0,
        custom_order: 1,
      }, req.signal)
      assertDriveResponseOk(res, '暂时无法连接网盘')
      return res
    })

    const rawItems = response.data ?? []
    let maxSeenMs = parsed.maxSeenMs ?? parsed.maxTimeMs
    const events: FileSourceDeltaEvent[] = []
    let lastValidPtimeMs: number | undefined

    for (const raw of rawItems) {
      if (raw.fc !== 1)
        continue
      const entry = filesItemToSourceEntryInput(raw)
      /** 提前终止与水位线推进严格与排序字段 o='user_ptime'（raw.t）对齐，跳过 0 时间戳防止误截断，不与 tu 混比 */
      const ptimeMs = toTimestampMs(raw.t)
      if (ptimeMs > 0) {
        lastValidPtimeMs = ptimeMs
        if (ptimeMs > maxSeenMs)
          maxSeenMs = ptimeMs
        if (ptimeMs >= watermarkMs) {
          events.push({
            type: 'upsert',
            nativeId: entry.nativeId,
            entry,
          })
        }
      }
    }

    const totalCount = typeof response.count === 'number' && Number.isFinite(response.count)
      ? response.count
      : undefined
    const nextOffset = offset + rawItems.length
    const hitWatermark = rawItems.length === 0
      || (lastValidPtimeMs !== undefined && lastValidPtimeMs < watermarkMs)
    const exhausted = hitWatermark
      || (totalCount !== undefined && nextOffset >= totalCount)
      || (totalCount === undefined && rawItems.length < DRIVE115_PAGE_LIMIT)

    if (exhausted) {
      return {
        events,
        nextCursor: encodeDrive115DeltaCursor(maxSeenMs, parsed.lastFullAtMs),
        hasMore: false,
      }
    }

    const continuation: Drive115DeltaCursor = {
      v: 1,
      maxTimeMs: parsed.maxTimeMs,
      lastFullAtMs: parsed.lastFullAtMs,
      offset: nextOffset,
      maxSeenMs,
    }
    return {
      events,
      nextCursor: JSON.stringify(continuation),
      hasMore: true,
    }
  }

  async function listSubfolders(cid: string, signal: AbortSignal): Promise<DriveDirectoryEntry[]> {
    const result: DriveDirectoryEntry[] = []
    let offset = 0

    while (true) {
      signal.throwIfAborted()
      await pacePageRequest(signal)
      const response = await drive.file.getFiles({
        aid: 1,
        cid,
        offset,
        limit: DRIVE115_PAGE_LIMIT,
        show_dir: 1,
        cur: 1,
        fc_mix: 0,
        o: 'file_name',
        asc: 1,
        custom_order: 1,
      }, signal)
      assertDriveResponseOk(response, '无法加载目录列表')

      const pageItems = response.data ?? []
      for (const item of pageItems) {
        if (item.fc === 0) {
          result.push({
            cid: item.cid,
            parentId: item.pid || cid,
            name: item.n,
          })
        }
      }
      offset += pageItems.length
      const total = typeof response.count === 'number' ? response.count : undefined
      if (!pageItems.length || (total !== undefined && offset >= total) || pageItems.length < DRIVE115_PAGE_LIMIT)
        break
    }

    return result
  }

  async function getFolderInfo(cid: string, signal: AbortSignal): Promise<DriveFolderInfo | undefined> {
    if (!cid || cid === '0') {
      return { cid: '0', name: '全部文件', parentId: '0', ancestorIds: [], parentNames: [], available: true }
    }
    const response = await drive.file.getFileInfo({ cid }, signal)
    if (!response?.state || !response.data)
      return { cid, name: cid, available: false }
    const data = response.data
    const resolvedCid = String(data.file_id || cid)
    const available = data.availability_state !== 1 && data.file_category === 0
    const paths = Array.isArray(data.paths) ? data.paths : []
    const parentNames = [...paths]
      .reverse()
      .map(node => node.file_name)
      .filter((name): name is string => Boolean(name && name !== '全部文件'))
    const ancestorSet = new Set<string>()
    for (const node of paths) {
      const nodeId = node?.file_id !== undefined && node?.file_id !== null ? String(node.file_id).trim() : ''
      if (nodeId && nodeId !== '0' && nodeId !== resolvedCid)
        ancestorSet.add(nodeId)
    }
    const parentId = data.parent_id ? String(data.parent_id).trim() : undefined
    if (parentId && parentId !== '0' && parentId !== resolvedCid)
      ancestorSet.add(parentId)
    return {
      cid: resolvedCid,
      name: data.file_name || cid,
      parentId,
      ancestorIds: [...ancestorSet],
      parentNames,
      available,
    }
  }

  async function getAncestorNames(nativeId: string, signal: AbortSignal): Promise<readonly string[]> {
    signal.throwIfAborted()
    if (!nativeId || nativeId === '0')
      return []
    if (ancestorCache.has(nativeId))
      return ancestorCache.get(nativeId) ?? []

    let shared = ancestorInFlight.get(nativeId)
    if (!shared || shared.controller.signal.aborted) {
      const controller = new AbortController()
      const entry = {
        controller,
        subscribers: new Set<AbortSignal>(),
        promise: (async (): Promise<readonly string[]> => {
          try {
            const info = await getFolderInfo(nativeId, controller.signal)
            controller.signal.throwIfAborted()
            if (!info || !info.available) {
              ancestorCache.set(nativeId, null)
              return []
            }
            const names = [info.name, ...(info.parentNames ?? [])].map(s => s.trim()).filter(Boolean)
            ancestorCache.set(nativeId, names.length ? names : null)
            return names
          }
          catch (error) {
            if (controller.signal.aborted)
              throw error
            return []
          }
        })().finally(() => {
          if (ancestorInFlight.get(nativeId) === entry)
            ancestorInFlight.delete(nativeId)
        }),
      }
      void entry.promise.catch(() => {})
      ancestorInFlight.set(nativeId, entry)
      shared = entry
    }

    const active = shared
    active.subscribers.add(signal)
    return new Promise<readonly string[]>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort)
        active.subscribers.delete(signal)
      }
      function onAbort() {
        cleanup()
        if (active.subscribers.size === 0)
          active.controller.abort(signal.reason)
        reject(signal.reason)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      active.promise.then(
        (names) => {
          cleanup()
          if (signal.aborted) {
            reject(signal.reason)
            return
          }
          resolve(names)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  async function getFavoriteVideoUids(signal: AbortSignal): Promise<string[]> {
    const size = DRIVE115_PAGE_LIMIT
    /** 收藏页默认按 star_time 排序，显式指定 o 会切换到普通文件排序。 */
    const read = createFavoriteTimePages(size, 0, 1, async (page, signal) => {
      await pacePageRequest(signal, 1000)
      signal.throwIfAborted()
      const response = await drive.file.getFiles({
        aid: 1,
        cid: '0',
        star: 1,
        type: 4,
        show_dir: 1,
        fc_mix: 1,
        asc: 0,
        natsort: 1,
        format: 'json',
        offset: (page - 1) * size,
        limit: size,
      }, signal)
      assertDriveResponseOk(response, '无法加载收藏影片')
      if (!Number.isSafeInteger(response.count) || response.count < 0 || !Array.isArray(response.data))
        throw new Error('收藏列表响应不完整')
      return {
        items: response.data,
        total: response.count,
        order: response.order,
        asc: response.is_asc,
        fcMix: response.fc_mix,
        path: [],
        page,
        size,
      }
    })
    const uids: string[] = []
    for (let page = 1; ; page++) {
      const { items, total } = await read(page, signal)
      for (const item of items) {
        if (item.fc === 1 && item.fid)
          uids.push(createFileUid(sourceId, String(item.fid)))
      }
      if (page * size >= total)
        return uids
    }
  }

  async function getFolderFileLabels(cid: string, signal: AbortSignal): Promise<DriveFolderFileLabels[]> {
    signal.throwIfAborted()
    if (!cid)
      return []
    const cached = fileLabelCache.get(cid)
    if (cached)
      return cached
    const labels: DriveFolderFileLabels[] = []
    let offset = 0
    while (true) {
      await pacePageRequest(signal)
      signal.throwIfAborted()
      const response = await drive.file.getFiles({
        aid: 1,
        cid,
        offset,
        limit: DRIVE115_PAGE_LIMIT,
        show_dir: 0,
        cur: 1,
        fc_mix: 1,
        o: 'file_name',
        asc: 1,
        custom_order: 1,
      }, signal)
      assertDriveResponseOk(response, '无法加载目录标签')
      const items = response.data ?? []
      for (const item of items) {
        if (item.fc === 1 && item.fid !== undefined)
          labels.push({ fid: String(item.fid), labels: fileLabels(item.fl), starred: Number(item.m) === 1 })
      }
      offset += items.length
      const total = response.count == null ? undefined : Number(response.count)
      if (!items.length || (Number.isFinite(total) ? offset >= total! : items.length < DRIVE115_PAGE_LIMIT))
        break
    }
    fileLabelCache.set(cid, labels)
    return labels
  }

  async function validateAndDedupeFolders(scope: LibraryScope, signal: AbortSignal): Promise<string[]> {
    const normalized = normalizeLibraryScope(scope)
    const folderIds = normalized.folders.map(item => item.cid)
    if (!folderIds.length)
      return []

    const unavailable: string[] = []
    const ancestorsByCid = new Map<string, Set<string>>()

    for (const cid of folderIds) {
      signal.throwIfAborted()
      try {
        const info = await getFolderInfo(cid, signal)
        if (!info || !info.available) {
          unavailable.push(cid)
          continue
        }
        const set = new Set<string>()
        if (info.parentId)
          set.add(info.parentId)
        for (const ancestorId of info.ancestorIds ?? [])
          set.add(ancestorId)
        ancestorsByCid.set(cid, set)
      }
      catch (error) {
        if (signal.aborted)
          throw error
        const classified = classifyDrive115Error(error)
        if (classified.kind === 'folder_unavailable')
          unavailable.push(cid)
        else
          throw classified
      }
    }

    if (unavailable.length) {
      throw new Drive115SourceError(
        'folder_unavailable',
        '所选目录已不可用，请重新选择目录。',
        unavailable,
      )
    }

    const selectedSet = new Set(folderIds)
    return folderIds.filter((cid) => {
      const ancestors = ancestorsByCid.get(cid)
      if (!ancestors)
        return true
      for (const ancestor of ancestors) {
        if (selectedSet.has(ancestor))
          return false
      }
      return true
    })
  }

  return {
    sourceId,
    provider: '115',
    capabilities,
    listEntries,
    listDelta,
    getAncestorNames,
    listSubfolders,
    getFolderInfo,
    getFavoriteVideoUids,
    getFolderFileLabels,
    invalidateFolderLabels(cid?: string) {
      if (cid)
        fileLabelCache.delete(cid)
      else
        fileLabelCache.clear()
    },
    validateAndDedupeFolders,
    clearCaches() {
      fileLabelCache.clear()
      ancestorCache.clear()
      for (const shared of ancestorInFlight.values())
        shared.controller.abort(new DOMException('Cleared', 'AbortError'))
      ancestorInFlight.clear()
    },
  }
}

/**
 * 115 扩展能力端口（侧车 `.nfo` 读取 + HTTP Range OSHASH）：
 * 仅由宿主根据 `entry.ext.pickCode` 消费 115 私有字段，核心包零感知。
 */
export function createDrive115Capabilities(drive: Drive115): FileCapabilitiesPort {
  return {
    sidecar: {
      async readBytes(entry, maxBytes, signal) {
        signal.throwIfAborted()
        const { pickCode } = extractDrive115Ext(entry)
        if (!pickCode?.trim())
          return null
        if (entry.sizeBytes > maxBytes)
          return null

        const result = await drive.video.getFileDownloadUrl(pickCode, signal)
        signal.throwIfAborted()
        if (result.file_size !== undefined && Number(result.file_size) > maxBytes)
          return null

        const parsedUrl = parseResourceUrl(result.url.url)
        const isSameOrigin = typeof location !== 'undefined' && parsedUrl.origin === location.origin
        const response = isSameOrigin
          ? await fetch(parsedUrl.href, { signal })
          : await GMRequestInstance.get(parsedUrl.href, {
              signal,
              responseType: 'arraybuffer',
              redirect: 'follow',
              maxResponseBytes: maxBytes,
            })
        signal.throwIfAborted()
        if (!response.ok)
          return null
        const contentLength = Number(response.headers.get('content-length'))
        if (Number.isFinite(contentLength) && contentLength > maxBytes)
          return null
        const buffer = await response.arrayBuffer()
        signal.throwIfAborted()
        if (buffer.byteLength > maxBytes)
          return null
        return new Uint8Array(buffer)
      },
    },

    oshash: {
      async computeOshash(entry, signal) {
        signal.throwIfAborted()
        const { pickCode } = extractDrive115Ext(entry)
        if (!pickCode?.trim() || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes <= 8)
          return null
        return await calculateDriveOshash({ pickCode, size: entry.sizeBytes }, signal, { mode: 'background' })
      },
    },
  }
}
