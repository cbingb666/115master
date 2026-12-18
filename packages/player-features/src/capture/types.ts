import type { VideoSource } from '@115master/player-session'

export type GifQualityPreset = 'smooth' | 'standard' | 'clear'

export interface GifQualitySpec {
  readonly key: GifQualityPreset
  readonly label: string
  readonly detail: string
  readonly maxWidth: number
  readonly fps: number
}

export const GIF_QUALITY_PRESETS = {
  smooth: {
    key: 'smooth',
    label: '流畅',
    detail: '360p · 15fps',
    maxWidth: 360,
    fps: 15,
  },
  standard: {
    key: 'standard',
    label: '标准',
    detail: '480p · 12fps',
    maxWidth: 480,
    fps: 12,
  },
  clear: {
    key: 'clear',
    label: '清晰',
    detail: '640p · 10fps',
    maxWidth: 640,
    fps: 10,
  },
} as const satisfies Record<GifQualityPreset, GifQualitySpec>

export const GIF_QUALITY_PRESET_LIST: readonly GifQualitySpec[] = [
  GIF_QUALITY_PRESETS.smooth,
  GIF_QUALITY_PRESETS.standard,
  GIF_QUALITY_PRESETS.clear,
]

export type CaptureClipFormat = 'video' | 'gif'

export interface CaptureClipRange {
  readonly start: number
  readonly end: number
}

export interface CaptureTransformState {
  readonly rotate: number
  readonly flipX: boolean
  readonly flipY: boolean
}

export interface CaptureSubtitleSample {
  readonly text: string
  readonly isOriginalAss: boolean
}

export interface CapturePreferences {
  autoSaveScreenshot: boolean
  includeSubtitle: boolean
  gifPreset: GifQualityPreset
}

export const DEFAULT_CAPTURE_PREFERENCES: Readonly<CapturePreferences> = {
  autoSaveScreenshot: false,
  includeSubtitle: true,
  gifPreset: 'standard',
}

export function normalizeGifQualityPreset(value: unknown): GifQualityPreset {
  if (value === 'smooth' || value === 'standard' || value === 'clear')
    return value
  return DEFAULT_CAPTURE_PREFERENCES.gifPreset
}

export const QUICK_GIF_MIN_DURATION_MS = 500
export const QUICK_GIF_MAX_DURATION_MS = 10_000
export const CLIP_MIN_DURATION_SECONDS = 1
export const CLIP_DEFAULT_DURATION_SECONDS = 10
export const CLIP_NEAR_END_THRESHOLD_SECONDS = 5
export const CLIP_GIF_MAX_DURATION_SECONDS = 15
export const CLIP_VIDEO_WARN_DURATION_SECONDS = 180
export const CLIP_VIDEO_MAX_DURATION_SECONDS = 600
export const SHUTTER_FLASH_DURATION_MS = 120
export const SCREENSHOT_CARD_AUTO_HIDE_MS = 4000
export const GIF_CARD_AUTO_HIDE_MS = 8000
export const RESULT_CARD_LEAVE_DELAY_MS = 1500
export const CLIP_DONE_DOCK_AUTO_HIDE_MS = 4000

export type CaptureVideoSourceOption = {
  readonly kind: 'hls'
  readonly source: VideoSource
  readonly label: string
  readonly detail: string
  readonly fallbackFromOriginal: boolean
} | {
  readonly kind: 'mp4-range'
  readonly source: VideoSource
  readonly label: string
  readonly detail: string
  readonly fallbackFromOriginal: false
}

export type CaptureVideoClipCapability = CaptureVideoSourceOption | {
  readonly kind: 'unsupported'
  readonly reason: string
}

export interface CaptureClipCapabilities {
  readonly active: CaptureVideoClipCapability
  readonly options: readonly CaptureVideoSourceOption[]
}

export interface CaptureRangeValidation {
  readonly valid: boolean
  readonly severity: 'ok' | 'warning' | 'error'
  readonly message?: string
}

export type CaptureTaskState
  = | { readonly kind: 'idle' }
    | {
      readonly kind: 'recording-gif'
      readonly startedAt: number
      readonly startMediaTime: number
      readonly elapsedMs: number
      readonly maxDurationMs: number
      readonly frameCount: number
      readonly preset: GifQualityPreset
    }
    | {
      readonly kind: 'encoding-gif'
      readonly progress: number
      readonly origin: 'quick' | 'clip'
      readonly stage: 'extracting' | 'encoding'
      readonly message: string
    }
    | {
      readonly kind: 'exporting-clip'
      readonly progress: number
      readonly stage: 'downloading' | 'muxing'
      readonly completedSegments?: number
      readonly totalSegments?: number
      readonly message: string
    }
    | {
      readonly kind: 'clip-done'
      readonly filename: string
      readonly duration: number
      readonly sizeBytes: number
      readonly blobUrl: string
    }

export type CaptureResultItem
  = | {
    readonly kind: 'screenshot'
    readonly id: number
    readonly blob: Blob
    readonly blobUrl: string
    readonly filename: string
    readonly width: number
    readonly height: number
    readonly mediaTime: number
    readonly autoSaved: boolean
    readonly note?: string
  }
  | {
    readonly kind: 'gif'
    readonly id: number
    readonly blob: Blob
    readonly blobUrl: string
    readonly filename: string
    readonly width: number
    readonly height: number
    readonly duration: number
    readonly sizeBytes: number
    readonly preset: GifQualityPreset
    readonly note?: string
  }

export interface CaptureDecodedFrame {
  readonly image: CanvasImageSource
  readonly width: number
  readonly height: number
  readonly time: number
  release: () => void
}

export interface CaptureVideoExportProgress {
  readonly stage: 'downloading' | 'muxing'
  readonly progress: number
  readonly completedSegments?: number
  readonly totalSegments?: number
}

export interface CaptureVideoExportParams {
  readonly mode: 'hls' | 'mp4-range'
  readonly source: VideoSource
  readonly start: number
  readonly end: number
  readonly signal: AbortSignal
  readonly onProgress: (info: CaptureVideoExportProgress) => void
}

export interface CaptureVideoExportResult {
  readonly blob: Blob
  readonly actualStart: number
  readonly actualEnd: number
}

export interface CaptureClipFrameExtractParams {
  readonly source: VideoSource
  readonly start: number
  readonly end: number
  readonly fps: number
  readonly signal: AbortSignal
  readonly onProgress: (progress: number) => void
}

export interface CaptureAdapter {
  exportVideoClip?: (params: CaptureVideoExportParams) => Promise<CaptureVideoExportResult>
  extractClipFrames?: (params: CaptureClipFrameExtractParams) => AsyncIterable<CaptureDecodedFrame>
  decodeFrameAt?: (params: {
    readonly sources: readonly VideoSource[]
    readonly time: number
    readonly signal: AbortSignal
  }) => Promise<CaptureDecodedFrame | undefined>
  canAccelerateTranscode?: () => boolean
  accelerateTranscode?: () => Promise<void> | void
}
