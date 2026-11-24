export const ganSize = 256
export const ganPlaneSize = ganSize * ganSize

export type GanRequest
  = | { kind: 'load' }
    | { kind: 'predict', rgb: Float32Array }

export type GanReply
  = | { kind: 'ready' }
    | { kind: 'correction', rgbDeltas: Float32Array<ArrayBuffer>, inferenceMs: number }
    | { kind: 'error', message: string }
