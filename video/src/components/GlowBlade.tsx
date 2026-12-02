import React from 'react'
import { COLORS } from '../theme'

interface GlowBladeProps {
  progress: number
  tiltDeg?: number
}

/**
 * 极简克制的单色锋利切屏线（纯白芯 + 微量 115 蓝边晕）
 */
export const GlowBlade: React.FC<GlowBladeProps> = ({ progress, tiltDeg = 0 }) => {
  if (progress <= 0 || progress >= 1)
    return null
  return (
    <div
      style={{
        position: 'absolute',
        top: '-15%',
        bottom: '-15%',
        left: `${progress * 100}%`,
        width: 3,
        transform: `translateX(-50%) rotate(${tiltDeg}deg)`,
        background: '#ffffff',
        boxShadow: `0 0 14px ${COLORS.blue}`,
        pointerEvents: 'none',
        zIndex: 40,
      }}
    />
  )
}
