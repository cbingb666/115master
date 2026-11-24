export const VIDEO_COLOR_LAYER_ATTR = 'data-video-color-layer' as const

export type VideoColorLayerRole = 'output' | 'seek-cover'

export type VideoColorUnavailableReason
  = | 'no-webgl2'
    | 'context-lost'
    | 'cross-origin'
    | 'texture-too-large'
    | 'render-error'

export type ActiveRenderMode
  = | 'sdr-passthrough'
    | 'color-grading'
    | 'beauty-guided'
    | 'beauty-gan'

export type VideoColorStatus
  = | { readonly kind: 'passthrough' }
    | { readonly kind: 'active', readonly mode: ActiveRenderMode }
    | { readonly kind: 'recovering' }
    | { readonly kind: 'unavailable', readonly reason: VideoColorUnavailableReason, readonly message: string }

export type TelemetryStage = 'submissionMs' | 'segmentationMs' | 'ganInferenceMs' | 'ganFrameMs'

export interface VideoColorTelemetry {
  readonly width: number
  readonly height: number
  readonly paused: boolean
  readonly playbackFps?: number
  readonly processedFps?: number
  readonly droppedFrames?: number
  readonly submissionMs?: number
  readonly segmentationMs?: number
  readonly ganInferenceMs?: number
  readonly ganFrameMs?: number
}
