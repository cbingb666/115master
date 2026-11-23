export const skinMaskLifetime = 0.52
export type BeautyDelegate = 'GPU' | 'CPU'

export interface BeautyFrameIdentity {
  /** Revision of the playback session's current analysis state. */
  id: number
  /** Sequence number of the captured source frame. */
  sequence: number
  mediaTime: number
}

export interface BeautyFrame extends BeautyFrameIdentity {
  image: ImageBitmap
  playbackRate: number
  reset: boolean
  skin: boolean
  debugSegmentation: boolean
  measurePerformance: boolean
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

export interface SemanticSkin {
  mask: ImageBitmap
  bounds: [left: number, top: number, right: number, bottom: number]
}

export interface RawSegmentation {
  mask: ImageBitmap
  reference: ImageBitmap
}
