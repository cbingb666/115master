import type { AvPlayerRuntimeInfo } from '@115master/player-session'
import type AVPlayer from '@libmedia/avplayer'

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
