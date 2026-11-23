export const ganSize = 256
export const ganPlaneSize = ganSize * ganSize

export type GanRequest
  = | { kind: 'load' }
    | { kind: 'predict', rgb: Float32Array }

export type GanReply
  = | { kind: 'ready' }
    // Interleaved, signed RGB deltas in the input's normalized color space.
    | { kind: 'correction', pixels: Float32Array<ArrayBuffer>, inferenceMs: number }
    | { kind: 'error', message: string }
