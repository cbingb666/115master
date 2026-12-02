import React from 'react'
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { COLORS, FONT_SANS } from '../theme'

interface KineticTitleProps {
  eyebrow?: string
  title: string
  subtitle?: string
  delay?: number
  align?: 'left' | 'center' | 'right'
  size?: 'md' | 'lg' | 'xl'
}

/**
 * 极简无框高对比动效字幕块（无边框、无圆点，靠字阶、留白与克制蓝色眉标建立层级）
 */
export const KineticTitle: React.FC<KineticTitleProps> = ({
  eyebrow,
  title,
  subtitle,
  delay = 0,
  align = 'left',
  size = 'lg',
}) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  const progress = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 20, stiffness: 220, mass: 0.65 },
  })

  const translateY = interpolate(progress, [0, 1], [24, 0])
  const opacity = interpolate(progress, [0, 0.35, 1], [0, 0.92, 1])
  const alignItems
    = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'

  const fontSize = size === 'xl' ? 84 : size === 'md' ? 52 : 64

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems,
        textAlign: align,
        gap: 8,
        transform: `translateY(${translateY}px)`,
        opacity,
        fontFamily: FONT_SANS,
      }}
    >
      {eyebrow && (
        <div
          style={{
            color: COLORS.blue,
            fontSize: 20,
            fontWeight: 800,
            letterSpacing: '0.06em',
            textShadow: '0 2px 14px rgba(0,0,0,0.95)',
          }}
        >
          {eyebrow}
        </div>
      )}

      <div
        style={{
          fontSize,
          fontWeight: 900,
          lineHeight: 1.08,
          letterSpacing: '-0.03em',
          color: COLORS.text,
          textShadow: '0 6px 28px rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,0.9)',
        }}
      >
        {title}
      </div>

      {subtitle && (
        <div
          style={{
            fontSize: 25,
            fontWeight: 600,
            color: COLORS.muted,
            letterSpacing: '0.01em',
            textShadow: '0 4px 18px rgba(0,0,0,0.98), 0 1px 6px rgba(0,0,0,0.95)',
          }}
        >
          {subtitle}
        </div>
      )}
    </div>
  )
}
