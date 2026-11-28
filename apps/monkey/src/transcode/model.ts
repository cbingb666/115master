import type { Api, Drive115 } from '@115master/drive115'
import { Api as Drive115Api, Share } from '@115master/drive115'

export const MAPLE_COIN_COST = 100
export const MAPLE_COIN_RECHARGE_URL = 'https://pay.115.com/?p=video_turn'
export const TRANSCODE_BATCH_LIMIT = Drive115Api.VideoApi.CONSTANT.TRANSCODE_BATCH_LIMIT

export type TranscodeApi = Pick<
  Drive115['video'],
  'accelerateTranscode' | 'batchAccelerateTranscode' | 'getTranscodeCandidates' | 'getFilesVideo'
>

export type TranscodePaymentMode = Api.VideoApi.Req.AccelerateTranscode['op']
export type TranscodeSubmissionOutcome = Api.VideoApi.TranscodeSubmissionOutcome

export interface TranscodeTargetIdentity {
  fileId?: string
  pickcode?: string
}

export interface TranscodeSingleTarget {
  fileId: string
  pickcode: string
  sha1: string
  name: string
  alreadyPushing?: boolean
  alreadyTranscoded?: boolean
}

export interface TranscodeBatchItem {
  fileId: string
  pickcode: string
  name: string
}

export interface TranscodeSkippedCounts {
  transcoded: number
  pushing: number
  nonVideo: number
  invalid: number
}

export interface TranscodeBatchPlan {
  eligible: readonly TranscodeBatchItem[]
  chunks: readonly (readonly TranscodeBatchItem[])[]
  skipped: TranscodeSkippedCounts
}

export type TranscodeBatchChunkState
  = | { kind: 'pending' }
    | { kind: 'running' }
    | { kind: 'succeeded' }
    | { kind: 'failed', message: string }

export type SameDirCandidatesState
  = | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'ready', totalCount: number, fileIds: readonly string[] }
    | { kind: 'error', message: string }

export interface TranscodeFeedback {
  kind: 'insufficient-coins' | 'error' | 'partial-batch-error'
  message: string
}

export function isDecimalFileId(value: string): boolean {
  return /^\d+$/.test(value)
}

export function isTranscodedVideo(item: Pick<Share.Entity.FilesItem, 'fc' | 'iv' | 'vdi'>): boolean {
  return item.fc === 1 && item.iv === 1 && Share.CONSTANT.VIDEO_QUALITY_BY_VDI.has(item.vdi ?? 0)
}

export function isUntranscodedVideo(item: Pick<Share.Entity.FilesItem, 'fc' | 'iv' | 'pc' | 'vdi'>): boolean {
  return item.fc === 1 && item.iv === 1 && Boolean(item.pc) && !isTranscodedVideo(item)
}

export function isSingleAcceleratableVideo(item: Share.Entity.FilesItem): item is Share.Entity.FileItem {
  return item.fc === 1 && item.iv === 1 && Boolean(item.pc)
}

export function chunkItems<T>(items: readonly T[], limit = TRANSCODE_BATCH_LIMIT): readonly (readonly T[])[] {
  if (items.length === 0)
    return []
  const size = Math.max(1, Math.floor(limit))
  const chunks: T[][] = []
  for (let offset = 0; offset < items.length; offset += size)
    chunks.push(items.slice(offset, offset + size))
  return chunks
}

export function planTranscodeBatch(
  items: readonly Share.Entity.FilesItem[],
  isPushed: (target: TranscodeTargetIdentity) => boolean,
): TranscodeBatchPlan {
  const seenIds = new Set<string>()
  const eligible: TranscodeBatchItem[] = []
  const skipped: TranscodeSkippedCounts = {
    transcoded: 0,
    pushing: 0,
    nonVideo: 0,
    invalid: 0,
  }

  for (const item of items) {
    if (item.fc !== 1 || item.iv !== 1) {
      skipped.nonVideo += 1
      continue
    }

    if (item.fid) {
      if (seenIds.has(item.fid))
        continue
      seenIds.add(item.fid)
    }

    if (isTranscodedVideo(item)) {
      skipped.transcoded += 1
      continue
    }

    if (!isDecimalFileId(item.fid) || !item.pc) {
      skipped.invalid += 1
      continue
    }

    if (isPushed({ fileId: item.fid, pickcode: item.pc })) {
      skipped.pushing += 1
      continue
    }

    eligible.push({
      fileId: item.fid,
      pickcode: item.pc,
      name: item.n,
    })
  }

  return {
    eligible,
    chunks: chunkItems(eligible, TRANSCODE_BATCH_LIMIT),
    skipped,
  }
}

export function classifySubmissionResponse(
  response: Parameters<typeof Drive115Api.VideoApi.classifyTranscodeSubmission>[0],
): TranscodeSubmissionOutcome {
  return Drive115Api.VideoApi.classifyTranscodeSubmission(response)
}

export function filterOtherDirectoryCandidates(
  data: readonly string[] | null | undefined,
  totalCount: number,
  excludeFileId?: string,
): { totalCount: number, fileIds: readonly string[] } {
  const seen = new Set<string>()
  const fileIds: string[] = []
  let excludedPresent = false

  for (const rawId of data ?? []) {
    const id = rawId.trim()
    if (!isDecimalFileId(id))
      continue
    if (excludeFileId && id === excludeFileId) {
      excludedPresent = true
      continue
    }
    if (seen.has(id))
      continue
    seen.add(id)
    fileIds.push(id)
  }

  if (fileIds.length === 0)
    return { totalCount: 0, fileIds: [] }

  const normalizedTotal = Number.isFinite(totalCount) ? Math.max(0, Math.floor(totalCount)) : 0
  const adjustedTotal = excludedPresent ? Math.max(0, normalizedTotal - 1) : normalizedTotal

  return {
    totalCount: Math.max(adjustedTotal, fileIds.length),
    fileIds,
  }
}

export function getSameDirBatchIds(
  candidates: SameDirCandidatesState,
  includeSameDir: boolean,
): readonly string[] {
  if (!includeSameDir || candidates.kind !== 'ready')
    return []
  return candidates.fileIds.slice(0, TRANSCODE_BATCH_LIMIT)
}

export function formatSkippedSummary(skipped: TranscodeSkippedCounts): string {
  const parts: string[] = []
  if (skipped.transcoded > 0)
    parts.push(`${skipped.transcoded} 个已转码`)
  if (skipped.pushing > 0)
    parts.push(`${skipped.pushing} 个加速中`)
  if (skipped.nonVideo > 0)
    parts.push(`${skipped.nonVideo} 个非视频`)
  if (skipped.invalid > 0)
    parts.push(`${skipped.invalid} 个不可提交`)
  return parts.join('、')
}

export function isAbortError(cause: unknown, signal: AbortSignal): boolean {
  if (signal.aborted)
    return true
  return (cause instanceof DOMException || cause instanceof Error) && cause.name === 'AbortError'
}

export function toErrorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message.trim())
    return cause.message.trim()
  if (typeof cause === 'string' && cause.trim())
    return cause.trim()
  return fallback
}
