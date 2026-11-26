import type { CSSProperties } from 'vue'
import type { SubtitleAppearance } from './types'

export const DEFAULT_SUBTITLE_APPEARANCE = {
  unifiedStyle: true,
  size: 100,
  position: 48,
  style: 'outline',
  backgroundEnabled: false,
  outlineEnabled: true,
  outlineStyle: 'classic',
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

export const SUBTITLE_TEXT_COLORS = [
  { value: '#ffffff', label: '白色' },
  { value: '#ffda44', label: '黄色' },
  { value: '#45d6e8', label: '青色' },
  { value: '#70d65b', label: '绿色' },
  { value: '#f06b65', label: '红色' },
  { value: '#b58ae8', label: '紫色' },
] as const

export const SUBTITLE_OUTLINE_STYLES = [
  { value: 'classic', label: '经典' },
  { value: 'soft', label: '柔和' },
  { value: 'comic', label: '漫画' },
  { value: 'raised', label: '立体' },
] as const satisfies readonly { value: NonNullable<SubtitleAppearance['outlineStyle']>, label: string }[]

export function subtitleBackgroundEnabled(appearance: SubtitleAppearance) {
  return appearance.backgroundEnabled ?? appearance.style === 'background'
}

export function subtitleOutlineEnabled(appearance: SubtitleAppearance) {
  return appearance.outlineEnabled ?? appearance.style === 'outline'
}

/** 缺少风格的旧描边沿用柔和效果。 */
export function subtitleOutlineStyle(appearance: SubtitleAppearance) {
  if (!appearance.outlineStyle)
    return appearance.style === 'outline' ? 'soft' : 'classic'
  return SUBTITLE_OUTLINE_STYLES.some(option => option.value === appearance.outlineStyle) ? appearance.outlineStyle : 'classic'
}

/** 使用 em 让固定预设随字幕字号缩放，预览与播放共用。 */
const outlineEffects = {
  classic: { WebkitTextStroke: '0.09em #000' },
  soft: { textShadow: '0 0.04em 0.12em #000, 0.04em 0 0.08em #000, -0.04em 0 0.08em #000, 0 -0.04em 0.08em #000' },
  comic: { WebkitTextStroke: '0.11em #000' },
  raised: { WebkitTextStroke: '0.07em #000', textShadow: '0.03em 0.03em #000, 0.06em 0.06em #000, 0.09em 0.09em #000, 0.12em 0.12em #000' },
} satisfies Record<NonNullable<SubtitleAppearance['outlineStyle']>, CSSProperties>

export function subtitleTextStyle(appearance: SubtitleAppearance = DEFAULT_SUBTITLE_APPEARANCE): CSSProperties {
  return {
    color: appearance.textColor ?? DEFAULT_SUBTITLE_APPEARANCE.textColor,
    backgroundColor: subtitleBackgroundEnabled(appearance) ? subtitleBackgroundColor(appearance.backgroundTransparency, appearance.backgroundColor) : 'transparent',
    paintOrder: 'stroke fill',
    ...(subtitleOutlineEnabled(appearance) ? outlineEffects[subtitleOutlineStyle(appearance)] ?? outlineEffects.classic : {}),
  }
}
