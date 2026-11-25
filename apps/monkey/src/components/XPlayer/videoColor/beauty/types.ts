import type { SkinMaskInput } from '../engine/types'

export const SKIN_MASK_LIFETIME_SEC = 0.52

export type BeautyDelegate = 'GPU' | 'CPU'
export type BeautySmoothingMode = 'guided' | 'gan'
export type BeautyStatus = 'off' | 'loading' | 'searching' | 'active' | 'unavailable'
export type BeautyGanStatus = 'idle' | 'loading' | 'ready' | 'fallback'

export interface BeautyFrameIdentity {
  id: number
  sequence: number
  mediaTime: number
  maskPresentationTime?: number
}

export interface BeautyFrame extends BeautyFrameIdentity {
  image: ImageBitmap
  playbackRate: number
  reset: boolean
  immediate?: boolean
  skin: boolean
  debugSegmentation: boolean
  measurePerformance: boolean
}

export type SemanticSkin = SkinMaskInput

export interface RawSegmentation {
  readonly mask: ImageBitmap
  readonly reference: ImageBitmap
}

export interface SegmentationDebugInfo {
  readonly mediaTime: number
  readonly elapsedMs?: number
}

export type BeautyAnalysis
  = | { kind: 'ready' }
    | { kind: 'error', message: string }
    | { kind: 'delegate', delegate: BeautyDelegate }
    | { kind: 'accepted', sequence: number }
    | ({
      kind: 'mask'
      elapsedMs?: number
      skin?: SemanticSkin
      segmentation?: RawSegmentation
    } & BeautyFrameIdentity)
