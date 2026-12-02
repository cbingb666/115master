import React from 'react'
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { LogoMark } from '../components/LogoMark'
import { COLORS, FONT_SANS } from '../theme'
import { EVENTS } from '../timeline'

const PILLARS = [
  { title: '独立现代空间', sub: '卡片网格、列表视图与原生拖拽移动' },
  { title: 'Ultra 原画播放', sub: '原画直出、色彩美颜与实时字幕' },
  { title: 'AI 助手管网盘', sub: '82 个 MCP 工具覆盖日常网盘操作' },
]

/**
 * Act 1 (00:00.0 – 00:03.0, frames 0–90)
 * - 0–30 帧：115Master Logo + 「115网盘还能这么用？」
 * - 30–45 帧：「115网盘还能这么用？」极速放大穿屏作为转场！(精准同步 whip_rise 音效)
 * - 45–90 帧：三记 15 帧/拍强卡点核心能力直给 (45 / 60 / 75 帧精准对齐 cues.json)
 */
export const Act1PainHook: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  /** 30 */
  const zoomStart = EVENTS.introZoomStart
  /** 45 */
  const p1 = EVENTS.pillar1

  // 0–45 帧：主品牌 + 「115网盘还能这么用？」-> 30-45 帧极速放大穿屏转场！
  if (frame < p1) {
    const enter = spring({
      frame,
      fps,
      config: { damping: 16, stiffness: 220, mass: 0.7 },
    })

    const isZooming = frame >= zoomStart
    const zoomP = interpolate(frame, [zoomStart, p1], [0, 1], {
      easing: Easing.in(Easing.exp),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })

    /** Logo 在穿屏开始时迅速淡出，只留「115网盘还能这么用？」猛烈冲向镜头！ */
    const logoOpacity = interpolate(frame, [zoomStart, zoomStart + 5], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })

    const headlineScale = isZooming
      ? interpolate(zoomP, [0, 1], [1, 14])
      : interpolate(enter, [0, 1], [0.88, 1])

    const headlineOpacity = interpolate(zoomP, [0, 0.72, 1], [1, 0.9, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: COLORS.bg,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 34,
          fontFamily: FONT_SANS,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 24,
            opacity: logoOpacity * enter,
            transform: `scale(${interpolate(enter, [0, 1], [0.85, 1])})`,
          }}
        >
          <LogoMark size={92} orbitAngle={interpolate(frame, [0, 30], [-16, 0])} />
          <div
            style={{
              fontSize: 82,
              fontWeight: 900,
              color: COLORS.text,
              letterSpacing: '-0.04em',
            }}
          >
            115Master
          </div>
        </div>

        {/* 主钩子句：30-45 帧极速放大穿屏作为转场 */}
        <div
          style={{
            fontSize: 92,
            fontWeight: 900,
            color: COLORS.text,
            letterSpacing: '-0.03em',
            lineHeight: 1.08,
            transform: `scale(${headlineScale})`,
            opacity: headlineOpacity,
            transformOrigin: '50% 50%',
            whiteSpace: 'nowrap',
          }}
        >
          115网盘还能这么用
          <span style={{ color: COLORS.blue }}>？</span>
        </div>
      </div>
    )
  }

  /** 45–90 帧：三记精准踩在 45 / 60 / 75 帧的强卡点能力宣告 */
  const idx = Math.min(2, Math.floor((frame - p1) / 15))
  const local = frame - (p1 + idx * 15)
  const item = PILLARS[idx]
  const scale = interpolate(local, [0, 4, 14], [1.14, 1.0, 0.99], {
    easing: Easing.out(Easing.cubic),
    extrapolateRight: 'clamp',
  })

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: COLORS.bg,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        fontFamily: FONT_SANS,
        transform: `scale(${scale})`,
      }}
    >
      <div
        style={{
          fontSize: 108,
          fontWeight: 900,
          color: COLORS.text,
          letterSpacing: '-0.04em',
          lineHeight: 1.05,
        }}
      >
        {item.title}
      </div>
      <div style={{ fontSize: 30, fontWeight: 600, color: COLORS.muted, letterSpacing: '0.02em' }}>
        {item.sub}
      </div>
    </div>
  )
}
