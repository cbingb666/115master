import type { PreferredPlayerCore } from './coreType.js'
import type { VideoSource } from './videoSource.js'
import { PlayerCoreType } from './coreType.js'
import { AVPLAYER_ENABLED_EXTENSIONS } from './videoSource.js'

export interface DriverSupport {
  supportsHls: () => boolean
  supportsMp4: () => boolean
  supportsNativeHls: () => boolean
}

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
  support: DriverSupport,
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
    if (support.supportsHls())
      add(target, PlayerCoreType.Hls)
    if (support.supportsNativeHls())
      add(target, PlayerCoreType.Native)
  }

  if (source.type === 'hls') {
    addHls(source)
    return candidates
  }

  const extension = source.extension.toLowerCase()
  const isMp4 = ['mp4', 'mov'].includes(extension)
  const isMp4Supported = isMp4 && support.supportsMp4()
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

export type BufferingStep = { kind: 'same-source' } | { kind: 'lower-quality', candidates: PlayerCandidate[] }

export function bufferingSteps(support: DriverSupport, candidates: PlayerCandidate[], index: number, sources: VideoSource[]) {
  const current = candidates[index]!
  const steps: BufferingStep[] = []
  if (index === 0 && candidates[1]?.source.url === current.source.url)
    steps.push({ kind: 'same-source' })

  const tried = new Set(candidates.slice(0, index + 1).map(item => item.source.url))
  const lower = sources.filter(source => source.type === 'hls' && source.quality < current.source.quality && !tried.has(source.url))
    .sort((a, b) => b.quality - a.quality)
  for (const source of [lower[0], lower[lower.length - 1]]) {
    if (!source || tried.has(source.url))
      continue
    tried.add(source.url)
    const cores = getPlayerCandidates(support, source, undefined)
    if (cores.length)
      steps.push({ kind: 'lower-quality', candidates: cores })
  }
  return steps
}
