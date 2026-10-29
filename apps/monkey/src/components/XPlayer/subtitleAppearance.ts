import type { SubtitleAppearance } from './types'

export const DEFAULT_SUBTITLE_APPEARANCE = {
  size: 100,
  position: 24,
  style: 'background',
  backgroundTransparency: 50,
  textColor: '#ffffff',
  backgroundColor: '#000000',
} satisfies SubtitleAppearance

export function subtitleBackgroundColor(transparency = DEFAULT_SUBTITLE_APPEARANCE.backgroundTransparency, color = DEFAULT_SUBTITLE_APPEARANCE.backgroundColor) {
  const value = Number.isFinite(transparency) ? Math.min(100, Math.max(0, transparency)) : DEFAULT_SUBTITLE_APPEARANCE.backgroundTransparency
  const hex = /^#[\da-f]{6}$/i.test(color) ? color : DEFAULT_SUBTITLE_APPEARANCE.backgroundColor
  const channels = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return `rgba(${channels.join(', ')}, ${1 - value / 100})`
}
