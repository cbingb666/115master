import type { Share } from '@115master/drive115'
import { loadAvPlayerModule, supportsHls, supportsMp4, supportsNativeHls } from '@115master/player-drivers'
import { getPlayerCandidates, ORIGINAL_VIDEO_QUALITY, PlayerCoreType } from '@115master/player-session'
import { warmVideoPage } from '@/app/routes'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { videoDriverOptions } from '../driverOptions'
import { preferredVideoSourceKind, prefetchVideoSource, prepareVideoSourceOpen } from './useVideoSource'

let avPlayerWarmupStarted = false

export function prepareVideoIntent(item: Pick<Share.Entity.FilesItem, 'pc' | 'n' | 'ico'>, mode: 'hover' | 'open') {
  if (!item.pc)
    return

  const { quality, preferredCore } = usePlayerPreferences().value
  warmVideoPage()
  if (mode === 'open')
    prepareVideoSourceOpen(item.pc, quality)
  else
    prefetchVideoSource(item.pc, quality)

  if (avPlayerWarmupStarted || preferredVideoSourceKind(quality) !== 'original')
    return
  const candidates = getPlayerCandidates({ supportsHls, supportsMp4, supportsNativeHls }, {
    name: item.n,
    url: '',
    type: 'auto',
    extension: item.ico,
    quality: ORIGINAL_VIDEO_QUALITY,
  }, undefined, preferredCore)
  if (candidates[0]?.type === PlayerCoreType.AvPlayer) {
    avPlayerWarmupStarted = true
    void loadAvPlayerModule(videoDriverOptions).catch(() => {})
  }
}
