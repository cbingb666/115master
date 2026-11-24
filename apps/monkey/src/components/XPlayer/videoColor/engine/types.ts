import type { CompiledColorGrade } from './colorGrading'

export type NormalizedBounds = readonly [left: number, top: number, right: number, bottom: number]

export interface SkinMaskInput {
  readonly mask: ImageBitmap
  readonly bounds: NormalizedBounds
}

export interface GanResidualInput {
  readonly roi: readonly [x: number, y: number, edge: number]
  readonly rgbDeltas: Float32Array
  readonly size: number
}

export type BeautyPassInput
  = | { readonly kind: 'guided', readonly strength: number }
    | { readonly kind: 'gan', readonly strength: number, readonly residual: GanResidualInput }

export interface RenderFrameInput {
  readonly source: CanvasImageSource
  readonly width: number
  readonly height: number
  readonly colorGrade: CompiledColorGrade
  readonly matchMacVideoOverlay?: boolean
  readonly beauty?: BeautyPassInput
}

export interface RenderViewport {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface VideoColorRenderer {
  setSkin: (skin?: SkinMaskInput) => void
  draw: (frame: RenderFrameInput) => RenderViewport
  trimMemory: () => void
  restore: () => void
  dispose: () => void
}
