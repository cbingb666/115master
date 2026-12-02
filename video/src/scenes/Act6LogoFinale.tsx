import React from 'react'
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { LogoMark } from '../components/LogoMark'
import { COLORS, FONT_MONO, FONT_SANS } from '../theme'

/**
 * Act 6 (frames 780–900 = 00:26.0–00:30.0, 120 frames)
 * 极简无框、无圆点分隔符的留白落版，承接 780 帧终章重锤与清澈金属余韵
 */
export const Act6LogoFinale: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  const logoSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 190, mass: 0.8 },
  })

  const subSpring = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 18, stiffness: 170 },
  })

  const ctaSpring = spring({
    frame: Math.max(0, frame - 16),
    fps,
    config: { damping: 18, stiffness: 160 },
  })

  const endFade = interpolate(frame, [106, 119], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })

  const orbitSpin = interpolate(frame, [0, 120], [-18, 8], {
    easing: Easing.out(Easing.cubic),
  })

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: COLORS.bg,
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: FONT_SANS,
        opacity: endFade,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 34,
          transform: `scale(${interpolate(logoSpring, [0, 1], [0.78, 1])})`,
          opacity: logoSpring,
        }}
      >
        <LogoMark size={150} orbitAngle={orbitSpin} color={COLORS.text} />
        <div
          style={{
            fontSize: 122,
            fontWeight: 900,
            letterSpacing: '-0.04em',
            color: COLORS.text,
          }}
        >
          115Master
        </div>
      </div>

      <div
        style={{
          marginTop: 28,
          display: 'flex',
          alignItems: 'center',
          gap: 52,
          opacity: subSpring,
          transform: `translateY(${interpolate(subSpring, [0, 1], [16, 0])}px)`,
        }}
      >
        {['Space', 'XPlayer', 'MCP'].map(pillar => (
          <span
            key={pillar}
            style={{
              fontSize: 34,
              fontWeight: 700,
              letterSpacing: '0.06em',
              color: COLORS.text,
            }}
          >
            {pillar}
          </span>
        ))}
      </div>

      <div
        style={{
          position: 'absolute',
          bottom: 102,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          opacity: ctaSpring,
          transform: `translateY(${interpolate(ctaSpring, [0, 1], [14, 0])}px)`,
        }}
      >
        <div
          style={{
            color: COLORS.text,
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: '0.02em',
          }}
        >
          MIT 开源，支持篡改猴与脚本猫一键安装
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: 19, color: COLORS.blue, fontWeight: 700, letterSpacing: '0.04em' }}>
          github.com/cbingb666/115master
        </div>
      </div>
    </div>
  )
}
