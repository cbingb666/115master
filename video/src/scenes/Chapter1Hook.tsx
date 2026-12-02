import React from 'react'
import { Easing, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { GlowBlade } from '../components/GlowBlade'
import { LogoMark } from '../components/LogoMark'
import { COLORS, FONT_MONO, FONT_SANS, RADIUS } from '../theme'
import { EVENTS } from '../timeline'

/** 4 拍 4 形态：全部保持 100% 完整真机视口不裁切，文字精准落在无 UI 干扰的安全空区！ */
const MORPH_STEPS = [
  { img: 'captures/space-dark-video-card.png', word: '卡片视图', sub: '自动提取视频封面', pos: 'center-bottom' as const },
  { img: 'captures/space-dark-video-list.png', word: '列表视图', sub: '标签与状态清晰呈现', pos: 'center-bottom' as const },
  { img: 'captures/space-drag-move.png', word: '文件拖拽', sub: '悬停目标文件夹即时高亮', pos: 'center-bottom' as const },
  { img: 'captures/space-drag-done.png', word: '一步移动', sub: '松手确认批量归档', pos: 'low-bottom' as const },
]

/** 6–8s 欢快 8 连快切：8 张全不与 4–6s 重复的真机画面，为后半程正片埋下高能预告！ */
const FAST_CUTS = [
  { img: 'captures/space-dark-root-card.png', label: 'SPACE' },
  { img: 'captures/space-multiformat.png', label: 'MULTI FORMAT' },
  { img: 'captures/space-offline.png', label: 'OFFLINE' },
  { img: 'captures/gallery-view-1.png', label: 'GALLERY' },
  { img: 'captures/gallery-view-2.png', label: 'SWITCH' },
  { img: 'captures/gallery-zoom.png', label: 'ZOOM' },
  { img: 'captures/xplayer-color.png', label: 'COLOR' },
  { img: 'captures/xplayer-main.png', label: 'ULTRA 4K' },
]

/**
 * Chapter 1 (Bar 1–4: frames 0–240 = 00:00–00:08)
 * 修复全部 5 处穿帮：
 * 1. 0–60f：整句「115网盘还能这么用？」严格居中，绝不偏左
 * 2. 60–90f：浅/深光刃不压跨刃劈裂文字，双色标签各安其位
 * 3. 90–120f：完整 3D 推镜展示 Space 4K 电影库，绝不裁切人像头顶与星环
 * 4. 120–180f：4 拍 4 形态保持完整真机视口不裁烂侧栏，文字避开弹窗与卡片
 * 5. 180–240f：8 连快切全部换用不重复真机画面预告正片高潮
 */
export const Chapter1Hook: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  // 1. 0–60f: 严格居中的片头钩子 + 穿屏放大转场
  if (frame < EVENTS.themeSplit) {
    /** 45 */
    const zoomStart = EVENTS.introZoomStart
    const logoEnter = spring({ frame, fps, config: { damping: 16, stiffness: 220, mass: 0.7 } })
    const titleEnter = spring({ frame: Math.max(0, frame - 15), fps, config: { damping: 15, stiffness: 240 } })

    const zoomP = interpolate(frame, [zoomStart, EVENTS.themeSplit], [0, 1], {
      easing: Easing.in(Easing.exp),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const logoFade = interpolate(frame, [zoomStart, zoomStart + 5], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const textScale = frame >= zoomStart ? interpolate(zoomP, [0, 1], [1, 15]) : interpolate(titleEnter, [0, 1], [0.9, 1])
    const textOpacity = (frame >= 15 ? titleEnter : 0) * interpolate(zoomP, [0, 0.72, 1], [1, 0.9, 0], {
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
          gap: 32,
          fontFamily: FONT_SANS,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 22,
            opacity: logoEnter * logoFade,
            transform: `scale(${interpolate(logoEnter, [0, 1], [0.84, 1])})`,
          }}
        >
          <LogoMark size={84} orbitAngle={interpolate(frame, [0, 45], [-16, 0])} />
          <span style={{ fontSize: 74, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.04em' }}>
            115Master
          </span>
        </div>

        <div
          style={{
            fontSize: 98,
            fontWeight: 900,
            color: COLORS.text,
            letterSpacing: '-0.03em',
            lineHeight: 1.06,
            transform: `scale(${textScale})`,
            opacity: textOpacity,
            whiteSpace: 'nowrap',
            textAlign: 'center',
          }}
        >
          115网盘还能这么用
          <span style={{ color: COLORS.blue }}>？</span>
        </div>
      </div>
    )
  }

  // 2. 60–90f: 浅色 ↔ 深色纯净一刀对切（无跨刃劈裂文字，双色标签各居左右干净底色）
  if (frame < EVENTS.coverPan) {
    const local = frame - EVENTS.themeSplit /** 0..30 */
    const wipe = interpolate(local, [0, 28], [0.16, 1.0], {
      easing: Easing.inOut(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const zoom = interpolate(local, [0, 30], [1.03, 1.0], { easing: Easing.out(Easing.cubic) })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <img
          src={staticFile('captures/space-light-video-card.png')}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})` }}
        />
        <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${Math.max(0, (1 - wipe) * 100)}% 0 0)` }}>
          <img
            src={staticFile('captures/space-dark-video-card.png')}
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})` }}
          />
        </div>
        <GlowBlade progress={wipe} />

        {/* 左右干净胶囊各自处于稳定底色，不跨光刃 */}
        <div
          style={{
            position: 'absolute',
            bottom: 136,
            left: 420,
            padding: '12px 28px',
            borderRadius: RADIUS.pill,
            background: 'rgba(0,0,0,0.9)',
            color: COLORS.text,
            fontSize: 26,
            fontWeight: 800,
            opacity: interpolate(local, [0, 6, 22, 30], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          }}
        >
          深色主题
        </div>
        <div
          style={{
            position: 'absolute',
            bottom: 136,
            right: 220,
            padding: '12px 28px',
            borderRadius: RADIUS.pill,
            background: '#ffffff',
            boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
            color: '#000000',
            fontSize: 26,
            fontWeight: 800,
            opacity: interpolate(local, [0, 14, 22], [1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          }}
        >
          浅色主题
        </div>
      </div>
    )
  }

  // 3. 90–120f: 完整优雅 3D 推镜呈现 Space 4K 电影库（不切人像头顶，不切星环！）
  if (frame < EVENTS.morphCard) {
    const local = frame - EVENTS.coverPan /** 0..30 */
    const tilt = spring({ frame: local, fps, config: { damping: 18, stiffness: 150, mass: 0.9 } })
    const scale = interpolate(local, [0, 30], [0.94, 1.0], { easing: Easing.out(Easing.cubic) })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <div style={{ width: '100%', height: '100%', perspective: 1900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div
            style={{
              width: '96%',
              height: '94%',
              borderRadius: RADIUS.card,
              overflow: 'hidden',
              boxShadow: '0 44px 120px rgba(0,0,0,0.92)',
              transform: `rotateX(${interpolate(tilt, [0, 1], [0, 7])}deg) rotateY(${interpolate(tilt, [0, 1], [0, -7])}deg) scale(${scale})`,
            }}
          >
            <img src={staticFile('captures/space-dark-video-card.png')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
        </div>
        <div
          style={{
            position: 'absolute',
            left: 0,
            bottom: 0,
            width: 820,
            height: 360,
            background: 'radial-gradient(ellipse at 14% 85%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0) 78%)',
            pointerEvents: 'none',
          }}
        />
        <div style={{ position: 'absolute', left: 88, bottom: 92 }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 6 }}>
            SPACE
          </div>
          <div style={{ fontSize: 68, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', lineHeight: 1.06 }}>
            现代独立网盘空间
          </div>
        </div>
      </div>
    )
  }

  // 4. 120–180f: 4 拍 4 形态（完整视口零裁切，大字精准落在下半屏纯黑安全空区，绝不压弹窗！）
  if (frame < EVENTS.fastCutFrames[0]) {
    const stepIdx = Math.min(3, Math.floor((frame - EVENTS.morphCard) / 15))
    const local = (frame - EVENTS.morphCard) - stepIdx * 15
    const step = MORPH_STEPS[stepIdx]
    const scale = interpolate(local, [0, 14], [1.03, 1.0], { easing: Easing.out(Easing.cubic) })
    const wordPop = interpolate(local, [0, 5], [1.1, 1.0], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <img
          src={staticFile(step.img)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transformOrigin: '50% 35%',
            transform: `scale(${scale})`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: step.pos === 'low-bottom' ? 280 : 420,
            background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.92) 72%, rgba(0,0,0,0.98) 100%)',
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: 340,
            right: 120,
            bottom: step.pos === 'low-bottom' ? 110 : 190,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            transform: `scale(${wordPop})`,
          }}
        >
          <div style={{ fontSize: step.pos === 'low-bottom' ? 76 : 104, fontWeight: 900, color: COLORS.text, letterSpacing: '0.04em', textShadow: '0 10px 36px rgba(0,0,0,0.95)' }}>
            {step.word}
          </div>
          <div style={{ fontSize: 26, fontWeight: 600, color: COLORS.muted }}>
            {step.sub}
          </div>
        </div>
      </div>
    )
  }

  /** 5. 180–240f: ★ 欢快 8 连极速快切（8 张全不与 4–6s 重复的真机画面预告正片高潮！） */
  let idx = 0
  for (let i = 0; i < EVENTS.fastCutFrames.length; i++) {
    if (frame >= EVENTS.fastCutFrames[i])
      idx = i
  }
  const local = frame - EVENTS.fastCutFrames[idx]
  const item = FAST_CUTS[idx % FAST_CUTS.length]
  const punch = interpolate(local, [0, 6], [1.08, 1.0], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })

  return (
    <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
      <img
        src={staticFile(item.img)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${punch})` }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(0,0,0,0.34)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 78,
            fontWeight: 900,
            color: idx === 7 ? COLORS.blue : COLORS.text,
            letterSpacing: '0.14em',
            textShadow: '0 10px 44px rgba(0,0,0,0.95)',
          }}
        >
          {item.label}
        </div>
      </div>
    </div>
  )
}
