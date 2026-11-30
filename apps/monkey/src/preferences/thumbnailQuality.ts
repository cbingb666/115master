export const THUMBNAIL_QUALITY_OPTIONS = [
  { value: 'auto', label: '自动' },
  { value: 'high', label: '高（1080p）' },
  { value: 'medium', label: '中（720p）' },
  { value: 'low', label: '低（360p）' },
] as const

export type ThumbnailQuality = typeof THUMBNAIL_QUALITY_OPTIONS[number]['value']

export interface ThumbnailProfile {
  maxWidth: number
  maxHeight: number
  /** RGBA 位图缓存预算；显示中的已淘汰帧和解码器另计。 */
  cacheBytes: number
}

const THUMBNAIL_PROFILES = {
  high: { maxWidth: 1920, maxHeight: 1080, cacheBytes: 512 * 1024 * 1024 },
  medium: { maxWidth: 1280, maxHeight: 720, cacheBytes: 256 * 1024 * 1024 },
  low: { maxWidth: 640, maxHeight: 360, cacheBytes: 128 * 1024 * 1024 },
} as const satisfies Record<Exclude<ThumbnailQuality, 'auto'>, ThumbnailProfile>

export function normalizeThumbnailQuality(value: unknown): ThumbnailQuality {
  return THUMBNAIL_QUALITY_OPTIONS.find(option => option.value === value)?.value ?? 'auto'
}

export function resolveThumbnailProfile(quality: ThumbnailQuality, windowWidth: number) {
  const tier = quality === 'auto'
    ? windowWidth <= 640 ? 'low' : windowWidth <= 1280 ? 'medium' : 'high'
    : quality
  return THUMBNAIL_PROFILES[tier]
}
