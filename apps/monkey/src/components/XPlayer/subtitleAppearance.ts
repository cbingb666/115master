import type { SubtitleAppearance } from './types'

export const DEFAULT_SUBTITLE_APPEARANCE = {
  size: 100,
  position: 24,
  style: 'background',
  backgroundTransparency: 0,
} satisfies SubtitleAppearance

export function subtitleBackgroundColor(transparency = 0) {
  const value = Number.isFinite(transparency) ? Math.min(100, Math.max(0, transparency)) : 0
  return `rgba(0, 0, 0, ${1 - value / 100})`
}
