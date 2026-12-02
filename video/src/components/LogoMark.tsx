import React from 'react'
import { COLORS } from '../theme'

interface LogoMarkProps {
  size?: number
  orbitAngle?: number
  color?: string
}

/**
 * 115Master 官方立方体星环 Logo（纯白几何 + 轨道卫星单蓝点，克制无彩虹外发光）
 */
export const LogoMark: React.FC<LogoMarkProps> = ({
  size = 120,
  orbitAngle = 0,
  color = '#ffffff',
}) => {
  return (
    <svg width={size} height={size} viewBox="0 0 112 108" fill="none" style={{ overflow: 'visible' }}>
      <g transform="translate(4 4)">
        <g transform={`rotate(${-22 + orbitAngle} 52 50)`}>
          <path
            d="M4 50 A48 17.5 0 0 1 100 50"
            fill="none"
            stroke={color}
            strokeWidth="2.6"
            strokeOpacity="0.26"
            strokeLinecap="round"
          />
        </g>
        <path
          d="M52 50 L17.75 29.43 Q18.5 28.1 20 27.2 L49 9.8 Q52 8 55 9.8 L84 27.2 Q85.5 28.1 86.25 29.43 Z"
          fill={color}
          fillOpacity="0.96"
        />
        <path
          d="M52 50 L86.25 29.43 Q87 30.75 87 32.5 L87 67.5 Q87 71 84 72.8 L55 90.2 Q53.5 91.1 52 91.1 Z"
          fill={color}
          fillOpacity="0.52"
        />
        <path
          d="M52 50 L52 91.1 Q50.5 91.1 49 90.2 L20 72.8 Q17 71 17 67.5 L17 32.5 Q17 30.75 17.75 29.43 Z"
          fill={color}
          fillOpacity="0.22"
        />
        <g transform={`rotate(${-22 + orbitAngle} 52 50)`}>
          <path
            d="M98.2 53.5 A48 17.5 0 0 1 4 50"
            fill="none"
            stroke={color}
            strokeWidth="3.3"
            strokeOpacity="0.92"
            strokeLinecap="round"
          />
          <circle cx="98.8" cy="46.2" r="8.2" fill={COLORS.blue} fillOpacity="0.28" />
          <circle cx="98.8" cy="46.2" r="4.4" fill={COLORS.blue} />
        </g>
      </g>
    </svg>
  )
}
