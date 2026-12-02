import React from 'react'
import { Easing, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { GlowBlade } from '../components/GlowBlade'
import { KineticTitle } from '../components/KineticTitle'
import { COLORS, FONT_SANS, RADIUS } from '../theme'
import { ACTS, EVENTS } from '../timeline'

/**
 * Act 2 (frames 90–240, local 0–150) — 全部切点直接对齐 cues.json：
 * - local 0–30 (global 90–120)：真实浅色 ↔ 深色双主题光刃对比
 * - local 30 (global 120)：3D 卡片空间起势
 * - local 90 (global 180)：精确踩点切列表视图
 * - local 120 (global 210)：精确踩点切根目录全景
 */
export const Act2SpaceHero: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  /** 30 */
  const start3d = EVENTS.space3dStart - ACTS.act2.from
  const listCut = EVENTS.spaceListCut - ACTS.act2.from /** 90 */
  /** 120 */
  const rootCut = EVENTS.spaceRootCut - ACTS.act2.from

  const wipeProgress = interpolate(frame, [0, start3d], [0.16, 1], {
    easing: Easing.inOut(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })

  const tiltSpring = spring({
    frame: Math.max(0, frame - start3d),
    fps,
    config: { damping: 18, stiffness: 130, mass: 0.9 },
  })

  let beatPunch = 1.0
  for (const hit of [start3d, listCut, rootCut]) {
    if (frame >= hit && frame < hit + 8) {
      beatPunch = interpolate(frame - hit, [0, 7], [1.045, 1.0], {
        easing: Easing.out(Easing.cubic),
      })
    }
  }

  const rotateX
    = interpolate(tiltSpring, [0, 1], [0, 14])
      - interpolate(frame, [start3d, 150], [0, 4], { extrapolateLeft: 'clamp' })
  const rotateY
    = interpolate(tiltSpring, [0, 1], [0, -12])
      + interpolate(frame, [start3d, 150], [0, 5], { extrapolateLeft: 'clamp' })
  const rotateZ = interpolate(tiltSpring, [0, 1], [0, 1.8])
  const scale
    = (interpolate(tiltSpring, [0, 1], [1.0, 0.9])
      + interpolate(frame, [start3d, 150], [0, 0.12], { extrapolateLeft: 'clamp' }))
    * beatPunch
  const translateX = interpolate(tiltSpring, [0, 1], [0, 115])
  const translateY = interpolate(tiltSpring, [0, 1], [0, 22])

  const activeCapture
    = frame < listCut
      ? 'captures/space-dark-video-card.png'
      : frame < rootCut
        ? 'captures/space-dark-video-list.png'
        : 'captures/space-dark-root-card.png'

  const activeSubtitle
    = frame < listCut
      ? '卡片网格视图，自动提取视频封面'
      : frame < rootCut
        ? '列表视图瞬切，标签与转码状态清晰呈现'
        : '根目录全景一览，侧栏快捷入口直达'

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: COLORS.bg,
        position: 'relative',
        overflow: 'hidden',
        fontFamily: FONT_SANS,
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          perspective: 1850,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            borderRadius: tiltSpring * RADIUS.card,
            overflow: 'hidden',
            transform: `translate3d(${translateX}px, ${translateY}px, 0) rotateX(${rotateX}deg) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg) scale(${scale})`,
            boxShadow:
              tiltSpring > 0.05 ? '0 48px 130px rgba(0,0,0,0.92)' : undefined,
          }}
        >
          {wipeProgress < 1 && (
            <img
              src={staticFile('captures/space-light-video-card.png')}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
            />
          )}

          <div
            style={{
              position: 'absolute',
              inset: 0,
              clipPath: `inset(0 ${Math.max(0, (1 - wipeProgress) * 100)}% 0 0)`,
            }}
          >
            <img
              src={staticFile(activeCapture)}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>

          <GlowBlade progress={wipeProgress} />
        </div>
      </div>

      {frame < start3d && (
        <>
          <div
            style={{
              position: 'absolute',
              bottom: 140,
              left: 420,
              padding: '10px 24px',
              borderRadius: RADIUS.pill,
              background: 'rgba(0,0,0,0.88)',
              boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
              color: COLORS.text,
              fontSize: 22,
              fontWeight: 700,
              opacity: interpolate(frame, [start3d - 8, start3d], [1, 0], { extrapolateLeft: 'clamp' }),
            }}
          >
            深色主题
          </div>
          <div
            style={{
              position: 'absolute',
              bottom: 140,
              right: 260,
              padding: '10px 24px',
              borderRadius: RADIUS.pill,
              background: '#ffffff',
              boxShadow: '0 10px 30px rgba(0,0,0,0.22)',
              color: '#000000',
              fontSize: 22,
              fontWeight: 700,
              opacity: interpolate(frame, [start3d - 10, start3d], [1, 0], { extrapolateLeft: 'clamp' }),
            }}
          >
            浅色主题
          </div>
        </>
      )}

      {frame >= start3d && (
        <>
          <div
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              width: 880,
              height: 420,
              background:
                'radial-gradient(ellipse at 14% 84%, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.8) 52%, rgba(0,0,0,0) 80%)',
              pointerEvents: 'none',
              zIndex: 30,
            }}
          />
          <div style={{ position: 'absolute', left: 76, bottom: 98, zIndex: 35, maxWidth: 700 }}>
            <KineticTitle
              eyebrow="Space"
              title="独立网盘空间"
              subtitle={activeSubtitle}
              delay={start3d}
            />
          </div>
        </>
      )}
    </div>
  )
}
