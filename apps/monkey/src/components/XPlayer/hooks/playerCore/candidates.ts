import type { VideoSource } from '../../types'
import type { PreferredPlayerCore } from './types'
import Hls from 'hls.js'
import MP4Plugin from 'xgplayer-mp4'
import { AVPLAYER_ENABLED_EXTENSIONS } from '../../index.const'
import { PlayerCoreType } from './types'

export interface PlayerCandidate {
  source: VideoSource
  type: PlayerCoreType
}

/** 一次加载生成一次快照；偏好变化不会改变正在执行的回退链。 */
export function getPlayerCandidates(
  source: VideoSource,
  hlsSource: VideoSource | undefined,
  preferred: PreferredPlayerCore = 'auto',
  override?: PlayerCoreType,
): PlayerCandidate[] {
  const candidates: PlayerCandidate[] = []
  const add = (source: VideoSource, type: PlayerCoreType) => {
    if (!candidates.some(item => item.source.url === source.url && item.source.type === source.type && item.type === type))
      candidates.push({ source, type })
  }
  const addHls = (source: VideoSource) => {
    if (Hls.isSupported())
      add(source, PlayerCoreType.Hls)
    const video = document.createElement('video')
    if (video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL'))
      add(source, PlayerCoreType.Native)
  }
  if (source.type === 'hls') {
    addHls(source)
    return candidates
  }

  const extension = source.extension.toLowerCase()
  const mp4 = ['mp4', 'mov'].includes(extension)
  const mp4Supported = mp4 && MP4Plugin.MP4.isSupported()
  const av = AVPLAYER_ENABLED_EXTENSIONS.includes(extension)
  const applicable = (type: PlayerCoreType) => type === PlayerCoreType.Native
    || (type === PlayerCoreType.Mp4 && mp4Supported)
    || (type === PlayerCoreType.AvPlayer && av)
  const first = override ?? preferred
  if (first !== 'auto' && applicable(first))
    add(source, first)
  const defaults = mp4Supported
    ? [PlayerCoreType.Mp4, PlayerCoreType.AvPlayer, PlayerCoreType.Native]
    : !mp4 && av ? [PlayerCoreType.AvPlayer] : [PlayerCoreType.Native]
  for (const type of defaults) {
    if (applicable(type))
      add(source, type)
  }
  if (hlsSource)
    addHls(hlsSource)
  return candidates
}
