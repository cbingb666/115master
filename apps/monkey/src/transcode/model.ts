import type { Api, Drive115 } from '@115master/drive115'
import { Api as Drive115Api, Share } from '@115master/drive115'

export const MAPLE_COIN_COST = 100
export const MAPLE_COIN_RECHARGE_URL = 'https://pay.115.com/?p=video_turn'

export type TranscodeApi = Pick<
  Drive115['video'],
  'accelerateTranscode' | 'getFilesVideo'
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
  size?: number
  extension?: string
  alreadyPushing?: boolean
  alreadyTranscoded?: boolean
}

export interface TranscodeFeedback {
  kind: 'insufficient-coins' | 'error'
  message: string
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

export function classifySubmissionResponse(
  response: Parameters<typeof Drive115Api.VideoApi.classifyTranscodeSubmission>[0],
): TranscodeSubmissionOutcome {
  return Drive115Api.VideoApi.classifyTranscodeSubmission(response)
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
