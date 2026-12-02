import React from 'react'
import { Easing, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { LogoMark } from '../components/LogoMark'
import { COLORS, FONT_MONO, FONT_SANS, RADIUS } from '../theme'
import { CHAPTERS, EVENTS } from '../timeline'

const PROMPT_TEXT = '搜索 4K 视频，添加离线任务，归档到电影库'

const MCP_ACTIONS = [
  {
    tool: 'files_search',
    label: '检索 4K 片源',
    img: 'captures/space-multiformat.png',
    at: EVENTS.mcpStep1 - CHAPTERS.ch4.from, // 30 (25.0s)
  },
  {
    tool: 'offline_add_url',
    label: '添加离线任务',
    img: 'captures/space-offline.png',
    at: EVENTS.mcpStep2 - CHAPTERS.ch4.from, // 60 (26.0s)
  },
  {
    tool: 'files_move',
    label: '归档至电影库',
    img: 'captures/space-dark-video-card.png',
    at: EVENTS.mcpStep3 - CHAPTERS.ch4.from, // 90 (27.0s)
  },
]

const BENTO_CARDS = [
  { img: 'captures/space-dark-video-card.png', title: 'Space', at: EVENTS.bento1 - CHAPTERS.ch4.from }, // 120 (28.0s)
  { img: 'captures/xplayer-color.png', title: 'XPlayer', at: EVENTS.bento2 - CHAPTERS.ch4.from }, // 135 (28.5s)
  { img: 'captures/gallery-view-1.png', title: '画廊', at: EVENTS.bento3 - CHAPTERS.ch4.from }, // 150 (29.0s)
  { img: 'captures/space-drag-move.png', title: '文件拖拽', at: EVENTS.bento4 - CHAPTERS.ch4.from }, // 165 (29.5s)
]

/**
 * Chapter 4 (Bar 13–16: frames 720–960 = 00:24–00:32)
 * 修复全部重叠穿帮：
 * - MCP 实景联动改为「上方纯黑独立顶栏 + 下方完整无遮挡真机视口」，零重叠、零字打架！
 * - Bento 2×2 卡片左下角加强柔和遮罩，确保标签清晰独立、不与底层小图标打架。
 */
export const Chapter4Finale: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  /** 30 (25.0s) */
  const step1At = EVENTS.mcpStep1 - CHAPTERS.ch4.from
  const bentoStart = EVENTS.bento1 - CHAPTERS.ch4.from /** 120 (28.0s) */
  /** 180 (30.0s) */
  const logoStart = EVENTS.logoDrop - CHAPTERS.ch4.from

  // 1. 0–30f (24–25s): 纯黑极简大字居中打出 AI 指令
  if (frame < step1At) {
    const chars = Math.floor(interpolate(frame, [2, 24], [0, PROMPT_TEXT.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }))
    const pop = spring({ frame, fps, config: { damping: 16, stiffness: 220 } })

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
          gap: 24,
          padding: '0 120px',
          boxSizing: 'border-box',
          fontFamily: FONT_SANS,
        }}
      >
        <div style={{ fontSize: 24, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.1em', opacity: pop }}>
          82 个 MCP 工具
        </div>
        <div
          style={{
            fontSize: 70,
            fontWeight: 900,
            color: COLORS.text,
            textAlign: 'center',
            lineHeight: 1.24,
            letterSpacing: '-0.02em',
          }}
        >
          <span style={{ color: COLORS.blue, marginRight: 16 }}>❯</span>
          {PROMPT_TEXT.slice(0, chars)}
          {chars < PROMPT_TEXT.length && <span style={{ color: COLORS.blue }}>▍</span>}
        </div>
      </div>
    )
  }

  // 2. 30–120f (25–28s): 顶部独立纯黑 MCP 控制条 + 下方完整无遮挡真机视口（彻底零重叠！）
  if (frame < bentoStart) {
    let activeIdx = 0
    for (let i = 0; i < MCP_ACTIONS.length; i++) {
      if (frame >= MCP_ACTIONS[i].at)
        activeIdx = i
    }
    const active = MCP_ACTIONS[activeIdx]
    const local = frame - active.at /** 0..30 */
    const bgScale = interpolate(local, [0, 30], [1.03, 1.0], { easing: Easing.out(Easing.cubic) })

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: COLORS.bg,
          display: 'flex',
          flexDirection: 'column',
          padding: '28px 44px 28px',
          boxSizing: 'border-box',
          gap: 20,
          fontFamily: FONT_SANS,
        }}
      >
        {/* 独立顶部控制栏：绝不压在底层真机 UI 上！ */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
            padding: '0 8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
            <span style={{ fontSize: 34, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.02em' }}>
              自然语言管理 115 网盘
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 18, fontWeight: 700, color: COLORS.blue }}>
              CLAUDE / CODEX MCP
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {MCP_ACTIONS.map((item, idx) => {
              const done = frame >= item.at
              const isCurrent = idx === activeIdx
              return (
                <div
                  key={item.tool}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '10px 20px',
                    borderRadius: RADIUS.pill,
                    background: isCurrent ? COLORS.blue : done ? COLORS.surface : 'rgba(20,20,24,0.55)',
                    color: COLORS.text,
                    opacity: done ? 1 : 0.42,
                  }}
                >
                  <span style={{ fontWeight: 900, fontSize: 15 }}>{done ? '✓' : ''}</span>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 17, fontWeight: 800 }}>{item.tool}</span>
                </div>
              )
            })}
          </div>
        </div>

        {/* 下方独立完整真机视口：100% 无任何文字遮挡真机按钮、面包屑或侧栏！ */}
        <div
          style={{
            flex: 1,
            width: '100%',
            borderRadius: RADIUS.card,
            overflow: 'hidden',
            background: '#08080a',
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <img
            src={staticFile(active.img)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              transform: `scale(${bgScale})`,
            }}
          />
        </div>
      </div>
    )
  }

  // 3. 120–180f (28–30s): 2×2 动态 Bento 全家桶 4 拍砸出聚拢
  if (frame < logoStart) {
    const collapseP = interpolate(frame, [logoStart - 8, logoStart], [0, 1], {
      easing: Easing.in(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const gridScale = interpolate(collapseP, [0, 1], [1.0, 0.14])
    const gridOpacity = interpolate(collapseP, [0, 0.8, 1], [1, 0.9, 0])

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: COLORS.bg,
          padding: 16,
          boxSizing: 'border-box',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gridTemplateRows: '1fr 1fr',
          gap: 16,
          fontFamily: FONT_SANS,
          transform: `scale(${gridScale})`,
          opacity: gridOpacity,
        }}
      >
        {BENTO_CARDS.map((card) => {
          const visible = frame >= card.at
          const pop = spring({
            frame: Math.max(0, frame - card.at),
            fps,
            config: { damping: 14, stiffness: 260, mass: 0.7 },
          })
          return (
            <div
              key={card.title}
              style={{
                position: 'relative',
                borderRadius: RADIUS.frame,
                overflow: 'hidden',
                background: COLORS.surface,
                opacity: visible ? pop : 0,
                transform: `scale(${visible ? interpolate(pop, [0, 1], [1.1, 1]) : 1.1})`,
              }}
            >
              <img src={staticFile(card.img)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'radial-gradient(ellipse 46% 34% at 14% 92%, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.72) 55%, rgba(0,0,0,0) 85%)',
                }}
              />
              <div style={{ position: 'absolute', left: 32, bottom: 24, fontSize: 40, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.02em' }}>
                {card.title}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  /** 4. 180–240f (30–32s): 终章核弹落版 */
  const local = frame - logoStart /** 0..60 */
  const logoSpring = spring({ frame: local, fps, config: { damping: 15, stiffness: 210, mass: 0.75 } })
  const subSpring = spring({ frame: Math.max(0, local - 6), fps, config: { damping: 18, stiffness: 180 } })
  const ctaSpring = spring({ frame: Math.max(0, local - 12), fps, config: { damping: 18, stiffness: 170 } })
  const endFade = interpolate(local, [48, 59], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const orbitSpin = interpolate(local, [0, 60], [-18, 8], { easing: Easing.out(Easing.cubic) })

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
          transform: `scale(${interpolate(logoSpring, [0, 1], [0.76, 1])})`,
          opacity: logoSpring,
        }}
      >
        <LogoMark size={150} orbitAngle={orbitSpin} color={COLORS.text} />
        <div style={{ fontSize: 122, fontWeight: 900, letterSpacing: '-0.04em', color: COLORS.text }}>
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
          <span key={pillar} style={{ fontSize: 34, fontWeight: 700, letterSpacing: '0.06em', color: COLORS.text }}>
            {pillar}
          </span>
        ))}
      </div>

      <div
        style={{
          position: 'absolute',
          bottom: 100,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          opacity: ctaSpring,
          transform: `translateY(${interpolate(ctaSpring, [0, 1], [14, 0])}px)`,
        }}
      >
        <div style={{ color: COLORS.text, fontSize: 22, fontWeight: 700 }}>
          MIT 开源，支持篡改猴与脚本猫一键安装
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: 19, color: COLORS.blue, fontWeight: 700, letterSpacing: '0.04em' }}>
          github.com/cbingb666/115master
        </div>
      </div>
    </div>
  )
}
