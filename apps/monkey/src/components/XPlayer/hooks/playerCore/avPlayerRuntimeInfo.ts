import type AVPlayer from '@libmedia/avplayer'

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

/** 本地 libmedia getRuntimeInfo() 的公开契约；npm 1.3.1 的类型尚未包含此接口。 */
export interface AvPlayerRuntimeInfo {
  mode: 'mse' | 'custom' | 'unknown'
  videoDecoder?: VideoDecoderInfo
  audioDecoder?: DecoderInfo
  videoRenderer?: 'webgpu' | 'webgl' | 'canvas2d' | 'browser' | 'writable-stream' | 'unknown'
  workers?: { videoDecoder?: boolean, audioDecoder?: boolean, videoRenderer?: boolean }
}

type RuntimeSource = Pick<AVPlayer, 'isMSE' | 'hasVideo'> & {
  hasAudio?: () => boolean
  getRuntimeInfo?: (options?: { timeoutMs?: number }) => Promise<AvPlayerRuntimeInfo>
}

/** 正式接口自行判断生命周期；旧内核的 isMSE() 仅在 play() 完成后可信。 */
export async function readAvPlayerRuntimeInfo(player: RuntimeSource, allowLegacyFallback = true): Promise<AvPlayerRuntimeInfo> {
  if (typeof player.getRuntimeInfo === 'function')
    return player.getRuntimeInfo()

  if (!allowLegacyFallback)
    return { mode: 'unknown' }

  /** 兼容尚未重新构建的内核，仅展示公开接口能确认的信息。 */
  const mse = player.isMSE()
  const info: AvPlayerRuntimeInfo = { mode: mse ? 'mse' : 'custom' }
  if (player.hasVideo()) {
    info.videoDecoder = { backend: mse ? 'browser' : 'unknown' }
    info.videoRenderer = mse ? 'browser' : 'unknown'
  }
  if (player.hasAudio?.())
    info.audioDecoder = { backend: mse ? 'browser' : 'unknown' }
  return info
}

/** 仅展开字段路径并转换为文本，保留内核的原始枚举、布尔值和数值。 */
export function getAvPlayerRuntimeItems(info: AvPlayerRuntimeInfo): Record<string, string> {
  const items: Record<string, string> = {}
  function append(path: string, value: unknown) {
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value)
      if (entries.length) {
        for (const [key, child] of entries)
          append(`${path}.${key}`, child)
      }
      else {
        items[path] = Array.isArray(value) ? '[]' : '{}'
      }
    }
    else {
      items[path] = String(value)
    }
  }
  for (const [key, value] of Object.entries(info))
    append(key, value)
  return items
}
