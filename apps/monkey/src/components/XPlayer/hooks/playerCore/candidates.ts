import type { VideoSource } from '../../types'
import type { PreferredPlayerCore } from './types'
import Hls from 'hls.js'
import MP4Plugin from 'xgplayer-mp4'
import { AVPLAYER_ENABLED_EXTENSIONS } from '@/constants/videoSource'
import { PlayerCoreType } from './types'

export interface PlayerCandidate {
  source: VideoSource
  type: PlayerCoreType
}

function getDefaultCores(isMp4: boolean, isAvPlayerEnabled: boolean): PlayerCoreType[] {
  if (isMp4)
    return [PlayerCoreType.AvPlayer, PlayerCoreType.Mp4, PlayerCoreType.Native]
  if (isAvPlayerEnabled)
    return [PlayerCoreType.AvPlayer]
  return [PlayerCoreType.Native]
}

/** 一次加载生成一次快照；偏好变化不会改变正在执行的回退链。 */
export function getPlayerCandidates(
  source: VideoSource,
  hlsSource: VideoSource | undefined,
  preferred: PreferredPlayerCore = 'auto',
  override?: PlayerCoreType,
): PlayerCandidate[] {
  const candidates: PlayerCandidate[] = []

  function add(target: VideoSource, type: PlayerCoreType): void {
    if (!candidates.some(item => item.source.url === target.url && item.source.type === target.type && item.type === type))
      candidates.push({ source: target, type })
  }

  function addHls(target: VideoSource): void {
    if (Hls.isSupported())
      add(target, PlayerCoreType.Hls)
    const video = document.createElement('video')
    if (video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL'))
      add(target, PlayerCoreType.Native)
  }

  if (source.type === 'hls') {
    addHls(source)
    return candidates
  }

  const extension = source.extension.toLowerCase()
  const isMp4 = ['mp4', 'mov'].includes(extension)
  const isMp4Supported = isMp4 && MP4Plugin.MP4.isSupported()
  const isAvPlayerEnabled = AVPLAYER_ENABLED_EXTENSIONS.includes(extension)

  function isApplicable(type: PlayerCoreType): boolean {
    if (type === PlayerCoreType.Native)
      return true
    if (type === PlayerCoreType.Mp4)
      return isMp4Supported
    if (type === PlayerCoreType.AvPlayer)
      return isAvPlayerEnabled
    return false
  }

  const first = override ?? preferred
  if (first !== 'auto' && isApplicable(first))
    add(source, first)

  for (const type of getDefaultCores(isMp4, isAvPlayerEnabled)) {
    if (isApplicable(type))
      add(source, type)
  }

  if (hlsSource)
    addHls(hlsSource)
  return candidates
}
