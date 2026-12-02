/**
 * 115Master 极简三色视觉 Token（严格克制：纯黑 + 纯白 + 唯一品牌蓝）。
 * 提高副标题描述字亮度 (#d8d8e2)，彻底解决深色画面上灰字对比度不足的问题。
 */
export const COLORS = {
  bg: '#000000',
  surface: '#141416',
  text: '#ffffff',
  /** 高对比亮银灰描述字（相对纯黑对比度 > 14:1） */
  muted: '#d8d8e2',
  blue: '#2589ff',
} as const

export const FONT_SANS
  = '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Inter", -apple-system, BlinkMacSystemFont, sans-serif'

export const FONT_MONO
  = '"JetBrains Mono", "Fira Code", "SFMono-Regular", ui-monospace, monospace'

export const RADIUS = {
  pill: 9999,
  card: 22,
  frame: 20,
} as const
