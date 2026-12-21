const MAX_FILENAME_STEM_LENGTH = 80
// oxlint-disable-next-line no-control-regex -- Strip ASCII control characters from generated filenames.
const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1F]+/g

function pad2(value: number): string {
  return String(Math.floor(value)).padStart(2, '0')
}

function pad3(value: number): string {
  return String(Math.floor(value)).padStart(3, '0')
}

/** 清洗视频标题作为导出文件名主干，去除扩展名和非法路径字符。 */
export function sanitizeFilenameStem(rawTitle?: string): string {
  const input = (rawTitle ?? '').trim()
  if (!input)
    return 'video'

  const withoutExt = input.replace(/\.(?:mp4|mkv|mov|avi|rmvb|rm|wmv|asf|flv|webm|ts|m2ts|m4v|iso|m3u8)$/i, '')
  const cleaned = withoutExt
    .replace(UNSAFE_FILENAME_CHARS, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
    .slice(0, MAX_FILENAME_STEM_LENGTH)
    .replace(/[\s._-]+$/g, '')

  return cleaned || 'video'
}

/** 将秒数格式化为文件名时间戳 `HH-MM-SS`（可选毫秒 `-mmm`）。 */
export function formatFilenameTimestamp(seconds: number, milliseconds?: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const totalSeconds = Math.floor(safe)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  const base = `${pad2(hours)}-${pad2(minutes)}-${pad2(secs)}`
  if (milliseconds === undefined)
    return base
  const ms = Math.max(0, Math.min(999, Math.round(milliseconds)))
  return `${base}-${pad3(ms)}`
}

/** 将秒数格式化为带 0.1 秒精度的播放时间，如 `01:14.2` 或 `1:02:14.2`。 */
export function formatTimeWithTenths(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const totalTenths = Math.round(safe * 10)
  const tenths = totalTenths % 10
  const totalSeconds = Math.floor(totalTenths / 10)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  if (hours > 0)
    return `${hours}:${pad2(minutes)}:${pad2(secs)}.${tenths}`
  return `${pad2(minutes)}:${pad2(secs)}.${tenths}`
}

/** 将秒数格式化为常规分秒，如 `01:14` 或 `1:02:14`。 */
export function formatTimeShort(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const totalSeconds = Math.floor(safe)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  if (hours > 0)
    return `${hours}:${pad2(minutes)}:${pad2(secs)}`
  return `${pad2(minutes)}:${pad2(secs)}`
}

/** 格式化文件体积，便于预览卡和完成提示展示。 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return '0 B'
  if (bytes < 1024)
    return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface ScreenshotTimestampTracker {
  secondKey: string
  capturedAtMs: number
}

export function buildScreenshotFilename(
  rawTitle: string | undefined,
  mediaTime: number,
  previous?: ScreenshotTimestampTracker,
  nowMs = Date.now(),
): { filename: string, tracker: ScreenshotTimestampTracker } {
  const stem = sanitizeFilenameStem(rawTitle)
  const secondKey = formatFilenameTimestamp(mediaTime)
  const isSameSecondBurst = previous !== undefined
    && (previous.secondKey === secondKey || nowMs - previous.capturedAtMs < 1000)
  const ms = isSameSecondBurst ? nowMs % 1000 : undefined
  const stamp = formatFilenameTimestamp(mediaTime, ms)
  return {
    filename: `${stem}_${stamp}.png`,
    tracker: { secondKey, capturedAtMs: nowMs },
  }
}

export function buildGifFilename(
  rawTitle: string | undefined,
  startSeconds: number,
  endSeconds?: number,
): string {
  const stem = sanitizeFilenameStem(rawTitle)
  const startStamp = formatFilenameTimestamp(startSeconds)
  if (endSeconds !== undefined) {
    const endStamp = formatFilenameTimestamp(endSeconds)
    return `${stem}_${startStamp}-${endStamp}.gif`
  }
  return `${stem}_${startStamp}.gif`
}

export function buildClipFilename(
  rawTitle: string | undefined,
  startSeconds: number,
  endSeconds: number,
  extension: 'mp4' | 'gif',
): string {
  const stem = sanitizeFilenameStem(rawTitle)
  const startStamp = formatFilenameTimestamp(startSeconds)
  const endStamp = formatFilenameTimestamp(endSeconds)
  return `${stem}_${startStamp}-${endStamp}.${extension}`
}
