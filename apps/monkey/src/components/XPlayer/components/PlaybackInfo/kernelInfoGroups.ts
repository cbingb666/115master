import type { AvPlayerRuntimeInfo } from '@/components/XPlayer/hooks/playerCore/avPlayerRuntimeInfo'
import type { Mp4PlaybackDetails } from '@/components/XPlayer/hooks/playerCore/mp4PlaybackDetails'
import { getAvPlayerRuntimeItems } from '@/components/XPlayer/hooks/playerCore/avPlayerRuntimeInfo'

export type KernelInfoEntry = readonly [key: string, value: unknown]

export interface KernelInfoGroup {
  id: string
  title: string
  entries: KernelInfoEntry[]
}

export interface KernelInfoSource {
  playbackDetails?: Mp4PlaybackDetails
  runtimeInfo?: AvPlayerRuntimeInfo
  stats?: Record<string, unknown>
}

interface StatGroupDefinition {
  id: string
  title: string
  keys: readonly string[]
}

const AVPLAYER_STAT_GROUPS: readonly StatGroupDefinition[] = [
  {
    id: 'video',
    title: '视频',
    keys: [
      'videocodec',
      'width',
      'height',
      'videoBitrate',
      'keyFrameInterval',
      'videoPacketQueueLength',
      'videoEncodeFramerate',
      'videoDecodeFramerate',
      'videoRenderFramerate',
      'videoFrameDecodeIntervalMax',
      'videoFrameRenderIntervalMax',
      'videoStutter',
    ],
  },
  {
    id: 'audio',
    title: '音频',
    keys: [
      'audiocodec',
      'channels',
      'sampleRate',
      'audioBitrate',
      'audioPacketQueueLength',
      'audioEncodeFramerate',
      'audioDecodeFramerate',
      'audioRenderFramerate',
      'audioFrameDecodeIntervalMax',
      'audioFrameRenderIntervalMax',
      'audioStutter',
    ],
  },
  {
    id: 'networkSync',
    title: '网络与同步',
    keys: [
      'bandwidth',
      'jitter',
      'A-V',
    ],
  },
]

const KNOWN_AVPLAYER_STAT_KEYS = new Set(
  AVPLAYER_STAT_GROUPS.flatMap(group => group.keys),
)

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function nonnegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function pushNumberEntry(entries: KernelInfoEntry[], key: string, value: unknown, allowZero = false) {
  const number = allowZero ? nonnegativeNumber(value) : positiveNumber(value)
  if (number !== undefined)
    entries.push([key, number])
}

function pushGroup(groups: KernelInfoGroup[], id: string, title: string, entries: KernelInfoEntry[]) {
  if (entries.length > 0)
    groups.push({ id, title, entries })
}

function buildMp4KernelInfoGroups(details: Mp4PlaybackDetails): KernelInfoGroup[] {
  const groups: KernelInfoGroup[] = []
  const { media, playback, network } = details

  const mediaEntries: KernelInfoEntry[] = []
  if (typeof media.audioCodec === 'string' && media.audioCodec.trim())
    mediaEntries.push(['audioCodec', media.audioCodec])
  if (typeof media.videoCodec === 'string' && media.videoCodec.trim())
    mediaEntries.push(['videoCodec', media.videoCodec])
  pushNumberEntry(mediaEntries, 'width', media.width)
  pushNumberEntry(mediaEntries, 'height', media.height)
  pushNumberEntry(mediaEntries, 'channels', media.channels)
  pushNumberEntry(mediaEntries, 'sampleRate', media.sampleRate)
  pushNumberEntry(mediaEntries, 'audioBitrate', media.audioBitrate, true)
  pushNumberEntry(mediaEntries, 'videoBitrate', media.videoBitrate, true)
  pushNumberEntry(mediaEntries, 'averageFramerate', media.averageFramerate)
  pushNumberEntry(mediaEntries, 'keyframeInterval', media.keyframeInterval)
  pushNumberEntry(mediaEntries, 'duration', media.duration)
  pushGroup(groups, 'media', '媒体', mediaEntries)

  const playbackEntries: KernelInfoEntry[] = []
  pushNumberEntry(playbackEntries, 'currentTime', playback.currentTime, true)
  pushNumberEntry(playbackEntries, 'bufferedSeconds', playback.bufferedSeconds, true)
  const ranges = playback.bufferedRanges?.filter(([start, end]) =>
    nonnegativeNumber(start) !== undefined && positiveNumber(end) !== undefined && end > start,
  )
  if (ranges?.length)
    playbackEntries.push(['bufferedRanges', ranges.map(([start, end]) => `[${start}, ${end}]`).join(', ')])
  pushNumberEntry(playbackEntries, 'totalFrames', playback.totalFrames, true)
  pushNumberEntry(playbackEntries, 'droppedFrames', playback.droppedFrames, true)
  pushNumberEntry(playbackEntries, 'estimatedFramerate', playback.estimatedFramerate, true)
  pushGroup(groups, 'playback', '播放', playbackEntries)

  const networkEntries: KernelInfoEntry[] = []
  pushNumberEntry(networkEntries, 'bytes', network.bytes, true)
  pushNumberEntry(networkEntries, 'durationMs', network.durationMs)
  pushNumberEntry(networkEntries, 'bytesPerSecond', network.bytesPerSecond, true)
  pushGroup(groups, 'network', '网络', networkEntries)

  return groups
}

function normalizeStats(stats: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!stats)
    return {}

  const normalized: Record<string, unknown> = {}
  for (const key in stats) {
    if (key !== 'audioCurrentTime' && key !== 'videoCurrentTime') {
      normalized[key] = stats[key]
    }
  }
  if ('audioCurrentTime' in stats && 'videoCurrentTime' in stats) {
    normalized['A-V'] = Number(stats.audioCurrentTime) - Number(stats.videoCurrentTime)
  }
  return normalized
}

export function buildKernelInfoGroups(source: KernelInfoSource): KernelInfoGroup[] {
  if (source.playbackDetails)
    return buildMp4KernelInfoGroups(source.playbackDetails)

  const groups: KernelInfoGroup[] = []

  if (source.runtimeInfo) {
    pushGroup(groups, 'runtime', '运行环境', Object.entries(getAvPlayerRuntimeItems(source.runtimeInfo)))
  }

  const normalizedStats = normalizeStats(source.stats)

  for (const group of AVPLAYER_STAT_GROUPS) {
    const entries: KernelInfoEntry[] = []
    for (const key of group.keys) {
      if (Object.prototype.hasOwnProperty.call(normalizedStats, key)) {
        entries.push([key, normalizedStats[key]])
      }
    }
    pushGroup(groups, group.id, group.title, entries)
  }

  const otherEntries: KernelInfoEntry[] = []
  for (const [key, value] of Object.entries(normalizedStats)) {
    if (!KNOWN_AVPLAYER_STAT_KEYS.has(key)) {
      otherEntries.push([key, value])
    }
  }
  pushGroup(groups, 'other', '其他', otherEntries)

  return groups
}
