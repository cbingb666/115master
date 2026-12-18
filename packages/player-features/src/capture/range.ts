import type { VideoSource } from '@115master/player-session'
import type {
  CaptureClipCapabilities,
  CaptureClipFormat,
  CaptureClipRange,
  CaptureRangeValidation,
  CaptureVideoSourceOption,
} from './types.js'
import {
  CLIP_DEFAULT_DURATION_SECONDS,
  CLIP_GIF_MAX_DURATION_SECONDS,
  CLIP_MIN_DURATION_SECONDS,
  CLIP_NEAR_END_THRESHOLD_SECONDS,
  CLIP_VIDEO_MAX_DURATION_SECONDS,
  CLIP_VIDEO_WARN_DURATION_SECONDS,
} from './types.js'

const MP4_DIRECT_EXTENSIONS = new Set(['mp4', 'mov', 'm4v'])

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value))
    return min
  return Math.min(max, Math.max(min, value))
}

export function roundToTenth(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0)
    return 0
  return Math.round(seconds * 10) / 10
}

export function getMinClipGap(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0)
    return 0
  return Math.min(CLIP_MIN_DURATION_SECONDS, duration)
}

/** 进入 A-B 选区模式时的默认合法选区（零空白态）。 */
export function computeDefaultClipRange(currentTime: number, duration: number): CaptureClipRange {
  if (!Number.isFinite(duration) || duration <= 0)
    return { start: 0, end: 0 }

  const minGap = getMinClipGap(duration)
  const current = clamp(currentTime, 0, duration)
  let start: number
  let end: number

  if (duration - current < CLIP_NEAR_END_THRESHOLD_SECONDS) {
    if (current >= minGap) {
      end = current
      start = Math.max(0, current - CLIP_DEFAULT_DURATION_SECONDS)
    }
    else {
      start = 0
      end = Math.min(duration, CLIP_DEFAULT_DURATION_SECONDS)
    }
  }
  else {
    start = current
    end = Math.min(duration, current + CLIP_DEFAULT_DURATION_SECONDS)
  }

  if (end - start < minGap) {
    end = Math.min(duration, start + minGap)
    start = Math.max(0, end - minGap)
  }

  return {
    start: roundToTenth(start),
    end: Math.min(duration, roundToTenth(end)),
  }
}

/** 拖动或调整 A 点时保持不越过 `B - minGap`（不翻转）。 */
export function clampClipRangeStart(range: CaptureClipRange, nextStart: number, duration: number): CaptureClipRange {
  if (!Number.isFinite(duration) || duration <= 0)
    return { start: 0, end: 0 }
  const minGap = getMinClipGap(duration)
  const end = clamp(range.end, minGap, duration)
  const start = clamp(nextStart, 0, Math.max(0, end - minGap))
  return {
    start: roundToTenth(start),
    end: Math.min(duration, roundToTenth(end)),
  }
}

/** 拖动或调整 B 点时保持不越过 `A + minGap`（不翻转）。 */
export function clampClipRangeEnd(range: CaptureClipRange, nextEnd: number, duration: number): CaptureClipRange {
  if (!Number.isFinite(duration) || duration <= 0)
    return { start: 0, end: 0 }
  const minGap = getMinClipGap(duration)
  const start = clamp(range.start, 0, Math.max(0, duration - minGap))
  const end = clamp(nextEnd, Math.min(duration, start + minGap), duration)
  return {
    start: roundToTenth(start),
    end: Math.min(duration, roundToTenth(end)),
  }
}

/** 按 `I` 或双击 A 点将当前播放头设为 A 点，若超过原 B 点则顺延 B 点保持合法区间。 */
export function setClipStartFromPlayhead(range: CaptureClipRange, currentTime: number, duration: number): CaptureClipRange {
  if (!Number.isFinite(duration) || duration <= 0)
    return { start: 0, end: 0 }
  const minGap = getMinClipGap(duration)
  const target = clamp(currentTime, 0, duration)
  if (target <= range.end - minGap)
    return clampClipRangeStart(range, target, duration)

  const end = Math.min(duration, Math.max(target + CLIP_DEFAULT_DURATION_SECONDS, minGap))
  const start = Math.max(0, Math.min(target, end - minGap))
  return {
    start: roundToTenth(start),
    end: Math.min(duration, roundToTenth(end)),
  }
}

/** 按 `O` 或双击 B 点将当前播放头设为 B 点，若早于原 A 点则回退 A 点保持合法区间。 */
export function setClipEndFromPlayhead(range: CaptureClipRange, currentTime: number, duration: number): CaptureClipRange {
  if (!Number.isFinite(duration) || duration <= 0)
    return { start: 0, end: 0 }
  const minGap = getMinClipGap(duration)
  const target = clamp(currentTime, 0, duration)
  if (target >= range.start + minGap)
    return clampClipRangeEnd(range, target, duration)

  const end = Math.max(minGap, target)
  const start = Math.max(0, Math.min(end - minGap, end - CLIP_DEFAULT_DURATION_SECONDS))
  return {
    start: roundToTenth(start),
    end: Math.min(duration, roundToTenth(end)),
  }
}

export function getClipDuration(range: CaptureClipRange): number {
  return Math.max(0, roundToTenth(range.end - range.start))
}

export function validateClipRange(range: CaptureClipRange, format: CaptureClipFormat): CaptureRangeValidation {
  const duration = getClipDuration(range)
  if (!Number.isFinite(duration) || duration < 0.5) {
    return {
      valid: false,
      severity: 'error',
      message: '截取区间过短，请至少选择 0.5 秒',
    }
  }

  if (format === 'gif') {
    if (duration > CLIP_GIF_MAX_DURATION_SECONDS) {
      return {
        valid: false,
        severity: 'error',
        message: `GIF 最长支持 ${CLIP_GIF_MAX_DURATION_SECONDS} 秒，请缩短区间或改存视频`,
      }
    }
    return { valid: true, severity: 'ok' }
  }

  if (duration > CLIP_VIDEO_MAX_DURATION_SECONDS) {
    return {
      valid: false,
      severity: 'error',
      message: '视频片段超过 10 分钟，建议直接下载完整原文件',
    }
  }
  if (duration > CLIP_VIDEO_WARN_DURATION_SECONDS) {
    return {
      valid: true,
      severity: 'warning',
      message: '片段较长，导出将占用较多内存与流量',
    }
  }
  return { valid: true, severity: 'ok' }
}

function getSourceExtension(source: VideoSource): string {
  const raw = (source.extension ?? '').trim().toLowerCase().replace(/^\./, '')
  if (raw)
    return raw
  const pathname = source.url.split('?')[0]?.split('#')[0] ?? ''
  const dot = pathname.lastIndexOf('.')
  return dot >= 0 ? pathname.slice(dot + 1).toLowerCase() : ''
}

export function isHlsSource(source: VideoSource): boolean {
  return source.type === 'hls' || getSourceExtension(source) === 'm3u8'
}

export function isDirectMp4Source(source: VideoSource): boolean {
  return !isHlsSource(source) && MP4_DIRECT_EXTENSIONS.has(getSourceExtension(source))
}

function formatSourceQuality(source: VideoSource): string {
  if (source.displayQuality !== undefined && String(source.displayQuality).trim())
    return String(source.displayQuality)
  if (source.name.trim())
    return source.name
  return source.quality ? `${source.quality}P` : '默认画质'
}

export function resolveVideoClipCapabilities(
  currentSource: VideoSource | null | undefined,
  sources: readonly VideoSource[],
  preferredSourceUrl?: string,
): CaptureClipCapabilities {
  const hlsSources = sources
    .filter(isHlsSource)
    .slice()
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0))

  const mp4Sources = sources.filter(isDirectMp4Source)
  const options: CaptureVideoSourceOption[] = []

  const currentIsUnsupportedOriginal = Boolean(
    currentSource && !isHlsSource(currentSource) && !isDirectMp4Source(currentSource),
  )

  for (const source of mp4Sources) {
    const quality = formatSourceQuality(source)
    options.push({
      kind: 'mp4-range',
      source,
      label: `MP4 无损快切 · ${quality}`,
      detail: '按关键帧对齐直切原画 MP4，无需重编码',
      fallbackFromOriginal: false,
    })
  }

  for (const source of hlsSources) {
    const quality = formatSourceQuality(source)
    const fallbackFromOriginal = currentIsUnsupportedOriginal
    options.push({
      kind: 'hls',
      source,
      label: `HLS 无损快切 · ${quality}`,
      detail: fallbackFromOriginal
        ? '当前原画封装暂不支持直切，已选用同片转码流无损快切'
        : '按关键帧对齐秒级封装为标准 MP4',
      fallbackFromOriginal,
    })
  }

  if (preferredSourceUrl) {
    const preferred = options.find(option => option.source.url === preferredSourceUrl)
    if (preferred)
      return { active: preferred, options }
  }

  if (currentSource) {
    const matchingCurrent = options.find(option => option.source.url === currentSource.url)
    if (matchingCurrent)
      return { active: matchingCurrent, options }
  }

  if (hlsSources.length > 0) {
    const bestHls = options.find(option => option.kind === 'hls')!
    return { active: bestHls, options }
  }

  if (options.length > 0)
    return { active: options[0]!, options }

  return {
    active: {
      kind: 'unsupported',
      reason: '当前封装格式暂不支持直接切片，请待云端转码完成后截取',
    },
    options: [],
  }
}
