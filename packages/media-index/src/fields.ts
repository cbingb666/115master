import type {
  Entry,
  ErrorCode,
  RawValue,
  StagingKind,
  TaskDisplayStatus,
  VersionTrust,
} from './types.ts'
import { Core } from '@115master/drive115'
import { isImageExtension, isNfoFilename } from '@115master/movie-source'

const POSITIVE_ID_RE = /^[1-9]\d*$/
const PARENT_ID_RE = /^(?:0|[1-9]\d*)$/
const DECIMAL_NONNEG_RE = /^(?:0|[1-9]\d*)$/
const SHA1_HEX_RE = /^[0-9a-f]{40}$/i
const VIDEO_EXT_RE = /\.(?:mkv|mp4|avi|mov|wmv|m4v|m2ts|ts|flv|webm|mpg|mpeg)$/i

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 严格校验正整数十进制 ID 字符串（不经 Number 转换，拒绝超安全整数 number）。 */
export function parsePositiveId(value: unknown, allowSafeNumber = false): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return POSITIVE_ID_RE.test(trimmed) ? trimmed : null
  }
  if (allowSafeNumber && typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    return String(value)
  return null
}

/** 严格校验父目录 ID（允许根 '0'；仅在来源明确允许时接受安全非负整数 number）。 */
export function parseParentId(value: unknown, allowSafeNumber = false): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return PARENT_ID_RE.test(trimmed) ? trimmed : null
  }
  if (allowSafeNumber && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    return String(value)
  return null
}

/** 校验无损非负十进制字节串。超安全整数 number 视为已失真。 */
export function parseSizeBytes(value: unknown): { value: string | null, distorted: boolean } {
  if (value === undefined || value === null || value === '')
    return { value: null, distorted: false }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed)
      return { value: null, distorted: false }
    if (DECIMAL_NONNEG_RE.test(trimmed))
      return { value: trimmed, distorted: false }
    return { value: null, distorted: true }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value))
      return { value: null, distorted: true }
    if (!Number.isSafeInteger(value))
      return { value: null, distorted: true }
    return { value: String(value), distorted: false }
  }
  return { value: null, distorted: true }
}

/** 校验 40 位十六进制 SHA-1，统一小写。 */
export function parseSha1(value: unknown): string | null {
  if (typeof value !== 'string')
    return null
  const trimmed = value.trim()
  return SHA1_HEX_RE.test(trimmed) ? trimmed.toLowerCase() : null
}

/** 保留无损时间原文并记录原类型标记，不做展示启发式换算。 */
export function parseRawTimestamp(value: unknown): { raw: string | null, type: 'str' | 'num' | 'null' | 'bad' } {
  if (value === undefined || value === null || value === '')
    return { raw: null, type: 'null' }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? { raw: trimmed, type: 'str' } : { raw: null, type: 'null' }
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value))
      return { raw: null, type: 'bad' }
    return { raw: String(value), type: 'num' }
  }
  return { raw: null, type: 'bad' }
}

/** 仅接受正安全整数秒，0 或无效留空。 */
export function parseDurationSec(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    return value
  return null
}

/** 仅 iv 为数字 1 或 0 可转布尔，其余返回 null。 */
export function parseVideoFlag(value: unknown): boolean | null {
  if (value === 1)
    return true
  if (value === 0)
    return false
  return null
}

export function hasVideoExtension(name: string): boolean {
  return VIDEO_EXT_RE.test(name)
}

export function classifyFileKind(name: string, videoFlag: boolean | null, ico?: unknown): Exclude<StagingKind, 'folder'> {
  if (isNfoFilename(name))
    return 'nfo'
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() ?? '' : ''
  if (ext && isImageExtension(ext))
    return 'image'
  const icoExt = typeof ico === 'string' ? ico.trim().toLowerCase() : ''
  const extLooksVideo = hasVideoExtension(name) || (icoExt.length > 0 && hasVideoExtension(`a.${icoExt}`))
  if (videoFlag === true)
    return 'video'
  if (videoFlag === false && extLooksVideo)
    return 'uncertain'
  if (videoFlag === null && extLooksVideo)
    return 'uncertain'
  return 'other'
}

export interface NormalizedListRow {
  entityKey: string
  fc: 0 | 1
  id: string
  parentId: string
  kind: StagingKind
  entry: Entry | null
  shape: string
  versionTrust: VersionTrust
  pickCode?: string
}

export interface NormalizeListRowResult {
  ok: true
  row: NormalizedListRow
}

export interface NormalizeListRowFailure {
  ok: false
  errorCode: ErrorCode
}

/** 严格规范化 Web 列表原始行（fc=0 目录 / fc=1 文件），绝不使用 ns 展示字段。 */
export function normalizeListRow(raw: unknown): NormalizeListRowResult | NormalizeListRowFailure {
  if (!isRecord(raw))
    return { ok: false, errorCode: 'invalidPage' }

  const fc = raw.fc
  if (fc !== 0 && fc !== 1)
    return { ok: false, errorCode: 'identityConflict' }

  const rawN = typeof raw.n === 'string' && raw.n.trim() ? raw.n : null
  const rawFileName = typeof raw.file_name === 'string' && raw.file_name.trim() ? raw.file_name : null
  if (rawN && rawFileName && rawN !== rawFileName)
    return { ok: false, errorCode: 'identityConflict' }
  const name = rawN ?? rawFileName
  if (!name)
    return { ok: false, errorCode: 'invalidPage' }
  const nameSource = rawN ? 'n' : 'file_name'

  if (fc === 0) {
    const cid = parsePositiveId(raw.cid)
    if (!cid)
      return { ok: false, errorCode: 'identityConflict' }
    const hasPid = raw.pid !== undefined && raw.pid !== null && raw.pid !== ''
    const pid = parseParentId(raw.pid)
    if (hasPid && !pid)
      return { ok: false, errorCode: 'identityConflict' }
    if (!pid)
      return { ok: false, errorCode: 'identityConflict' }

    const created = parseRawTimestamp(raw.t)
    const updated = parseRawTimestamp(raw.tu)
    return {
      ok: true,
      row: {
        entityKey: `d/${cid}`,
        fc: 0,
        id: cid,
        parentId: pid,
        kind: 'folder',
        entry: {
          name,
          sizeBytes: null,
          sha1: null,
          createdRaw: created.raw,
          updatedRaw: updated.raw,
          durationSec: null,
          videoFlag: null,
        },
        shape: `fc:0|name:${nameSource}|t:${created.type}|tu:${updated.type}`,
        versionTrust: 'comparable',
      },
    }
  }

  /** fc === 1 文件行 */
  const fid = parsePositiveId(raw.fid)
  if (!fid)
    return { ok: false, errorCode: 'identityConflict' }

  const hasCid = raw.cid !== undefined && raw.cid !== null && raw.cid !== ''
  const hasPid = raw.pid !== undefined && raw.pid !== null && raw.pid !== ''
  const cid = hasCid ? parseParentId(raw.cid) : null
  const pid = hasPid ? parseParentId(raw.pid) : null
  if ((hasCid && !cid) || (hasPid && !pid))
    return { ok: false, errorCode: 'identityConflict' }
  if (cid && pid && cid !== pid)
    return { ok: false, errorCode: 'identityConflict' }
  const parentId = cid ?? pid
  if (!parentId)
    return { ok: false, errorCode: 'identityConflict' }

  const size = parseSizeBytes(raw.s)
  const sha1 = parseSha1(raw.sha)
  const created = parseRawTimestamp(raw.t)
  const updated = parseRawTimestamp(raw.tu)
  const durationSec = parseDurationSec(raw.play_long)
  const videoFlag = parseVideoFlag(raw.iv)
  const kind = classifyFileKind(name, videoFlag, raw.ico)
  const pickCode = typeof raw.pc === 'string' && raw.pc.trim() && raw.pc.trim() !== '0'
    ? raw.pc.trim()
    : undefined

  let versionTrust: VersionTrust = 'comparable'
  if (size.distorted || updated.type === 'bad')
    versionTrust = 'conflict'
  else if (!sha1 && !updated.raw && !size.value)
    versionTrust = 'weak'

  const entry: Entry | null = kind === 'other'
    ? null
    : {
        name,
        sizeBytes: size.value,
        sha1,
        createdRaw: created.raw,
        updatedRaw: updated.raw,
        durationSec,
        videoFlag,
      }

  return {
    ok: true,
    row: {
      entityKey: `f/${fid}`,
      fc: 1,
      id: fid,
      parentId,
      kind,
      entry,
      shape: `fc:1|name:${nameSource}|s:${typeof raw.s}|t:${created.type}|tu:${updated.type}|iv:${typeof raw.iv}`,
      versionTrust,
      pickCode,
    },
  }
}

export interface NormalizedListPage {
  count: number
  offset: number
  limit: number | null
  orderKey: string
  rawLength: number
  rows: NormalizedListRow[]
}

export type NormalizeListPageResult
  = | { ok: true, page: NormalizedListPage }
    | { ok: false, errorCode: ErrorCode }

function buildOrderKey(raw: Record<string, unknown>): string {
  const order = raw.order === undefined || raw.order === null ? '<absent>' : String(raw.order)
  const isAsc = raw.is_asc === undefined || raw.is_asc === null ? '<absent>' : String(raw.is_asc)
  const fcMix = raw.fc_mix === undefined || raw.fc_mix === null ? '<absent>' : String(raw.fc_mix)
  return `order=${order}|asc=${isAsc}|fc_mix=${fcMix}`
}

/** 严格页级校验：核原始状态、code=0、count、offset 回显、原始行数、坏行和页内重复实体。 */
export function normalizeListPage(
  raw: unknown,
  expectedOffset: number,
): NormalizeListPageResult {
  if (!isRecord(raw))
    return { ok: false, errorCode: 'invalidPage' }

  const rawState = Core.getRawResponseState(raw)
  if (raw.state !== true || (rawState !== undefined && rawState !== true && rawState !== 1))
    return { ok: false, errorCode: 'invalidPage' }

  const code = raw.code === undefined ? 0 : raw.code
  if (code !== 0)
    return { ok: false, errorCode: 'invalidPage' }

  const rawCount = raw.count
  const count = typeof rawCount === 'number' && Number.isSafeInteger(rawCount) && rawCount >= 0
    ? rawCount
    : (typeof rawCount === 'string' && DECIMAL_NONNEG_RE.test(rawCount.trim()) && Number.isSafeInteger(Number(rawCount.trim()))
        ? Number(rawCount.trim())
        : null)
  if (count === null)
    return { ok: false, errorCode: 'invalidPage' }

  const rawOffset = raw.offset
  const offset = typeof rawOffset === 'number' && Number.isSafeInteger(rawOffset) && rawOffset >= 0
    ? rawOffset
    : (typeof rawOffset === 'string' && DECIMAL_NONNEG_RE.test(rawOffset.trim()) && Number.isSafeInteger(Number(rawOffset.trim()))
        ? Number(rawOffset.trim())
        : null)
  if (offset === null || offset !== expectedOffset)
    return { ok: false, errorCode: 'invalidPage' }

  if (!Array.isArray(raw.data))
    return { ok: false, errorCode: 'invalidPage' }

  const rawLimit = raw.limit
  const limit = typeof rawLimit === 'number' && Number.isSafeInteger(rawLimit) && rawLimit > 0
    ? rawLimit
    : null

  const seen = new Set<string>()
  const rows: NormalizedListRow[] = []
  for (const item of raw.data) {
    const parsed = normalizeListRow(item)
    if (!parsed.ok)
      return { ok: false, errorCode: parsed.errorCode }
    if (seen.has(parsed.row.entityKey))
      return { ok: false, errorCode: 'invalidPage' }
    seen.add(parsed.row.entityKey)
    rows.push(parsed.row)
  }

  return {
    ok: true,
    page: {
      count,
      offset,
      limit,
      orderKey: buildOrderKey(raw),
      rawLength: raw.data.length,
      rows,
    },
  }
}

export interface NormalizedFileInfo {
  fileId: string | null
  fileCategory: 0 | 1 | null
  parentId: string | null
  pathParentId: string | null
  availabilityState: 0 | 1 | 2 | 3 | null
  explicitAvailability: boolean
  fileName: string | null
  pickCode: string | null
  sizeBytes: string | null
  sha1: string | null
  utimeRaw: string | null
  privateOrShared: boolean
  conflict: boolean
}

/** 严格解析 getFileInfo (/category/get) 响应：区分缺省与显式状态，不回填缺失 ID，不误判删除。 */
export function normalizeFileInfo(
  raw: unknown,
  expectedFid: string,
  expectedFc: 0 | 1 = 1,
): { ok: true, info: NormalizedFileInfo } | { ok: false, errorCode: ErrorCode } {
  if (!isRecord(raw))
    return { ok: false, errorCode: 'invalidPage' }
  const rawState = Core.getRawResponseState(raw)
  if (raw.state !== true || (rawState !== undefined && rawState !== true && rawState !== 1))
    return { ok: false, errorCode: 'invalidPage' }

  const data = isRecord(raw.data) ? raw.data : raw
  const privateOrShared = Boolean(
    data.is_private === 1 || data.is_private === true
    || data.is_hidden === 1 || data.is_hidden === true
    || data.hidden === 1 || data.hidden === true
    || (data.share_id !== undefined && data.share_id !== null && String(data.share_id) !== '' && String(data.share_id) !== '0')
    || (data.aid !== undefined && data.aid !== null && String(data.aid) !== '1'),
  )

  const fileId = parsePositiveId(data.file_id, true)
  const rawFc = data.file_category
  const fileCategory: 0 | 1 | null = rawFc === 0 || rawFc === '0'
    ? 0
    : rawFc === 1 || rawFc === '1'
      ? 1
      : null

  const parentId = parseParentId(data.parent_id, true)
  let pathParentId: string | null = null
  if (Array.isArray(data.paths) && data.paths.length > 0 && expectedFc === 1) {
    const last = data.paths[data.paths.length - 1]
    if (isRecord(last))
      pathParentId = parseParentId(last.file_id, true)
  }

  let availabilityState: 0 | 1 | 2 | 3 | null = null
  let explicitAvailability = false
  if (data.availability_state !== undefined && data.availability_state !== null && data.availability_state !== '') {
    const parsedAvail = Number(data.availability_state)
    if (parsedAvail === 0 || parsedAvail === 1 || parsedAvail === 2 || parsedAvail === 3) {
      availabilityState = parsedAvail
      explicitAvailability = true
    }
  }

  let conflict = false
  if (fileId !== null && fileId !== expectedFid)
    conflict = true
  if (fileCategory !== null && fileCategory !== expectedFc)
    conflict = true
  if (parentId !== null && pathParentId !== null && parentId !== pathParentId)
    conflict = true

  const fileName = typeof data.file_name === 'string' && data.file_name.trim() ? data.file_name : null
  const pickCode = typeof data.pick_code === 'string' && data.pick_code.trim() && data.pick_code.trim() !== '0'
    ? data.pick_code.trim()
    : null
  const size = parseSizeBytes(data.file_size)
  const sha1 = parseSha1(data.sha1) ?? parseSha1(data.sha)
  const utime = parseRawTimestamp(data.utime)

  return {
    ok: true,
    info: {
      fileId,
      fileCategory,
      parentId,
      pathParentId,
      availabilityState,
      explicitAvailability,
      fileName,
      pickCode,
      sizeBytes: size.value,
      sha1,
      utimeRaw: utime.raw,
      privateOrShared,
      conflict,
    },
  }
}

export interface NormalizedOfflineTask {
  taskKey: string
  cid: string | null
  addedRaw: RawValue | null
  updatedRaw: RawValue | null
  status: number | null
  move: number | null
  moveCount: number | null
  displayStatus: TaskDisplayStatus | null
  category: 'active' | 'pending-save' | 'completed' | 'failed' | 'unknown'
}

export interface NormalizedOfflinePage {
  page: number
  pageCount: number | null
  count: number | null
  tasks: NormalizedOfflineTask[]
}

function normalizeDisplayStatus(raw: unknown): TaskDisplayStatus | null {
  if (typeof raw !== 'string' || !raw.trim())
    return null
  const v = raw.trim().toLowerCase()
  if (v === 'finished' || v === 'failed' || v === 'forbidden')
    return v
  return 'other'
}

function classifyOfflineCategory(
  status: number | null,
  move: number | null,
  displayStatus: TaskDisplayStatus | null,
): NormalizedOfflineTask['category'] {
  if (displayStatus === 'failed' || displayStatus === 'forbidden' || status === -1 || (status === 2 && move === -1))
    return 'failed'
  if ((status === 0 || status === 1 || status === 4) && (!displayStatus || displayStatus !== 'finished'))
    return 'active'
  if (displayStatus && (displayStatus !== 'finished' || status !== 2))
    return 'unknown'
  if (status === 2)
    return move === 1 ? 'completed' : 'pending-save'
  return 'unknown'
}

function toSafeIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

function toRawValueOrNull(value: unknown): RawValue | null {
  if (typeof value === 'string' && value.trim())
    return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value))
    return value
  return null
}

/** 严格解析离线任务列表响应（保留 last_update 原值，不按文案或进度成功）。 */
export function normalizeOfflinePage(
  raw: unknown,
  expectedPage: number,
): { ok: true, page: NormalizedOfflinePage } | { ok: false, errorCode: ErrorCode } {
  if (!isRecord(raw))
    return { ok: false, errorCode: 'invalidPage' }
  const rawState = Core.getRawResponseState(raw)
  if (raw.state !== true || (rawState !== undefined && rawState !== true && rawState !== 1))
    return { ok: false, errorCode: 'invalidPage' }

  const page = toSafeIntOrNull(raw.page)
  if (page === null || page < 1 || page !== expectedPage || !Array.isArray(raw.tasks))
    return { ok: false, errorCode: 'invalidPage' }

  const pageCount = raw.page_count === undefined || raw.page_count === null
    ? null
    : toSafeIntOrNull(raw.page_count)
  if ((raw.page_count !== undefined && raw.page_count !== null && pageCount === null) || (pageCount !== null && pageCount < 0))
    return { ok: false, errorCode: 'invalidPage' }

  const count = raw.count === undefined || raw.count === null ? null : toSafeIntOrNull(raw.count)
  if ((raw.count !== undefined && raw.count !== null && count === null) || (count !== null && count < 0))
    return { ok: false, errorCode: 'invalidPage' }

  const seen = new Set<string>()
  const tasks: NormalizedOfflineTask[] = []
  for (const item of raw.tasks) {
    if (!isRecord(item))
      return { ok: false, errorCode: 'invalidPage' }
    const hash = typeof item.info_hash === 'string' && item.info_hash.trim() ? item.info_hash.trim() : null
    if (!hash || seen.has(hash))
      return { ok: false, errorCode: 'invalidPage' }
    seen.add(hash)

    const status = toSafeIntOrNull(item.status)
    const move = toSafeIntOrNull(item.move)
    const rawMoveCount = toSafeIntOrNull(item.move_count)
    const moveCount = rawMoveCount !== null && rawMoveCount >= 0 ? rawMoveCount : null
    const displayStatus = normalizeDisplayStatus(item.display_status)
    const cid = parseParentId(item.file_id, true)
    tasks.push({
      taskKey: hash,
      cid,
      addedRaw: toRawValueOrNull(item.add_time),
      updatedRaw: toRawValueOrNull(item.last_update),
      status,
      move,
      moveCount,
      displayStatus,
      category: classifyOfflineCategory(status, move, displayStatus),
    })
  }

  if (pageCount === 0 && tasks.length > 0)
    return { ok: false, errorCode: 'invalidPage' }
  if (tasks.length === 0 && count !== null && count > 0 && (pageCount === null || page <= Math.max(1, pageCount)))
    return { ok: false, errorCode: 'invalidPage' }

  return {
    ok: true,
    page: {
      page,
      pageCount: pageCount === 0 && page === 1 ? 1 : pageCount,
      count,
      tasks,
    },
  }
}

/** 将未知错误收敛为受控脱敏 ErrorCode，禁止持久化原始报错正文。 */
export function mapErrorToCode(error: unknown): { code: ErrorCode, retryAfterMs?: number } {
  if (error instanceof Core.Drive115Error) {
    switch (error.code) {
      case Core.Drive115ErrorCode.SessionExpired:
        return { code: 'auth' }
      case Core.Drive115ErrorCode.CaptchaRequired:
        return { code: 'challenge', retryAfterMs: error.retryAfterMs }
      case Core.Drive115ErrorCode.RateLimited:
        return { code: 'rateLimit', retryAfterMs: error.retryAfterMs }
      case Core.Drive115ErrorCode.NetworkError:
        return { code: 'offline' }
      default:
        return { code: 'unknown' }
    }
  }
  if (error && typeof error === 'object') {
    const candidate = error as { name?: unknown, code?: unknown, status?: unknown, retryAfterMs?: unknown, kind?: unknown }
    if (candidate.name === 'QuotaExceededError' || candidate.code === 22 || candidate.code === 1014 || candidate.code === 'quota')
      return { code: 'quota' }
    if (candidate.code === 'storage')
      return { code: 'storage' }
    if (candidate.code === 'rate_limited' || candidate.status === 429)
      return { code: 'rateLimit', retryAfterMs: typeof candidate.retryAfterMs === 'number' ? candidate.retryAfterMs : undefined }
    if (candidate.code === 'challenge' || candidate.kind === 'verification')
      return { code: 'challenge', retryAfterMs: typeof candidate.retryAfterMs === 'number' ? candidate.retryAfterMs : undefined }
    if (candidate.code === 'auth' || candidate.status === 401)
      return { code: 'auth' }
    if (candidate.code === 'permission' || candidate.status === 403)
      return { code: 'permission' }
    if (candidate.code === 'ambiguous')
      return { code: 'ambiguous' }
    if (candidate.code === 'not_found')
      return { code: 'notFound' }
    if (candidate.code === 'timeout' || candidate.name === 'TimeoutError')
      return { code: 'timeout' }
    if (candidate.code === 'network' || candidate.code === 'offline')
      return { code: 'offline' }
  }
  return { code: 'unknown' }
}

/** 构造同源、同语义、无歧义的成员投影键（用于目录静止复读与 membersRev 比较）。 */
export function buildDirectoryProjectionKey(
  rows: ReadonlyArray<{ entityKey: string, parentId: string, kind: StagingKind, entry: Entry | null }>,
): string {
  const sorted = [...rows]
    .filter(r => r.kind === 'video' || r.kind === 'nfo' || r.kind === 'image' || r.kind === 'folder' || r.kind === 'uncertain')
    .sort((a, b) => a.entityKey.localeCompare(b.entityKey))
  return JSON.stringify(sorted.map(r => [
    r.entityKey,
    r.parentId,
    r.kind,
    r.entry?.name ?? null,
    r.entry?.sizeBytes ?? null,
    r.entry?.sha1 ?? null,
    r.entry?.updatedRaw ?? null,
    r.entry?.videoFlag ?? null,
  ]))
}

/** 比较两个同源 Entry 是否发生影响识别或配对的版本变化（未知不覆盖已知）。 */
export function hasEntryVersionChanged(prev: Entry, next: Entry): boolean {
  if (prev.name !== next.name)
    return true
  if (next.sizeBytes !== null && prev.sizeBytes !== null && prev.sizeBytes !== next.sizeBytes)
    return true
  if (next.sha1 !== null && prev.sha1 !== null && prev.sha1 !== next.sha1)
    return true
  if (next.updatedRaw !== null && prev.updatedRaw !== null && prev.updatedRaw !== next.updatedRaw)
    return true
  if (next.durationSec !== null && prev.durationSec !== null && prev.durationSec !== next.durationSec)
    return true
  if (next.videoFlag !== null && prev.videoFlag !== null && prev.videoFlag !== next.videoFlag)
    return true
  return false
}

/** 合并同源 Entry：保留已有已知字段，不以缺失 null 覆盖已知有效值。 */
export function mergeEntryPreservingKnown(prev: Entry | undefined, next: Entry): Entry {
  if (!prev)
    return { ...next }
  return {
    name: next.name,
    sizeBytes: next.sizeBytes ?? prev.sizeBytes,
    sha1: next.sha1 ?? prev.sha1,
    createdRaw: next.createdRaw ?? prev.createdRaw,
    updatedRaw: next.updatedRaw ?? prev.updatedRaw,
    durationSec: next.durationSec ?? prev.durationSec,
    videoFlag: next.videoFlag ?? prev.videoFlag,
  }
}

export function buildEntryVersionSignature(parentId: string, entry: Entry): string {
  return JSON.stringify([
    parentId,
    entry.name,
    entry.sizeBytes,
    entry.sha1,
    entry.updatedRaw,
    entry.durationSec,
    entry.videoFlag,
  ])
}
