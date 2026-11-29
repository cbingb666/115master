type DecoderInfo = {
  backend: 'wasm'
  wasm: {
    variant: 'baseline' | 'atomic' | 'simd' | '64' | 'unknown'
    variantSource: 'metadata' | 'filename' | 'unknown'
    /** 当前执行线程与存活的解码子线程，不含空闲预热线程。 */
    threadCount: number
  }
} | { backend: 'webcodecs' } | { backend: 'browser' | 'unknown' }

type VideoDecoderInfo = Exclude<DecoderInfo, { backend: 'webcodecs' }>
  | { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' | 'prefer-software' | 'no-preference' }

/** Fork 内核 getRuntimeInfo() 的公开契约；上游 1.3.1 的类型尚未包含此接口。 */
export interface AvPlayerRuntimeInfo {
  mode: 'mse' | 'custom' | 'unknown'
  videoDecoder?: VideoDecoderInfo
  audioDecoder?: DecoderInfo
  videoRenderer?: 'webgpu' | 'webgl' | 'canvas2d' | 'browser' | 'writable-stream' | 'unknown'
  workers?: { videoDecoder?: boolean, audioDecoder?: boolean, videoRenderer?: boolean }
}

export interface Mp4PlaybackDetails {
  media: {
    videoCodec?: string
    audioCodec?: string
    width?: number
    height?: number
    duration?: number
    sampleRate?: number
    channels?: number
    averageFramerate?: number
    videoBitrate?: number
    audioBitrate?: number
    keyframeInterval?: number
  }
  streams: { id: number, mediaType: 'Video' | 'Audio', codec?: string, language?: string, channels?: number, sampleRate?: number }[]
  playback: {
    currentTime?: number
    bufferedSeconds?: number
    bufferedRanges?: [number, number][]
    totalFrames?: number
    droppedFrames?: number
    estimatedFramerate?: number
  }
  network: { bytes?: number, durationMs?: number, bytesPerSecond?: number }
}
