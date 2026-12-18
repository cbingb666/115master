declare module 'gifenc' {
  export type GifRgb = [number, number, number]
  export type GifRgba = [number, number, number, number]
  export type GifPalette = Array<GifRgb | GifRgba>

  export interface QuantizeOptions {
    format?: 'rgb565' | 'rgb444' | 'rgba4444'
    oneBitAlpha?: boolean | number
    clearAlpha?: boolean
    clearAlphaColor?: number
    clearAlphaThreshold?: number
    useSqrt?: boolean
  }

  export interface WriteFrameOptions {
    palette?: GifPalette | null
    first?: boolean
    transparent?: boolean
    transparentIndex?: number
    delay?: number
    repeat?: number
    colorDepth?: number
    dispose?: number
  }

  export interface GifEncoderInstance {
    reset: () => void
    finish: () => void
    bytes: () => Uint8Array
    bytesView: () => Uint8Array
    writeHeader: () => void
    writeFrame: (
      index: Uint8Array,
      width: number,
      height: number,
      options?: WriteFrameOptions,
    ) => void
  }

  export function GIFEncoder(options?: { initialCapacity?: number, auto?: boolean }): GifEncoderInstance
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, options?: QuantizeOptions): GifPalette
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: GifPalette, format?: 'rgb565' | 'rgb444' | 'rgba4444'): Uint8Array
}
