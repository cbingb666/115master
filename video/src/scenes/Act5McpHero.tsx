import React from 'react'
import { Easing, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { KineticTitle } from '../components/KineticTitle'
import { COLORS, FONT_MONO, FONT_SANS, RADIUS } from '../theme'
import { ACTS, EVENTS } from '../timeline'

const PROMPT_TEXT = '搜索 4K 视频，添加磁力离线任务，并整理归档到「4K电影库」。'

const MCP_STEPS = [
  {
    name: 'files_search',
    arg: '{ search_value: "4K" }',
    bgImage: 'captures/space-multiformat.png',
    statusTag: '已检索 4K 片源',
    triggerFrame: EVENTS.mcpTool1 - ACTS.act5.from, // 30
  },
  {
    name: 'offline_add_url',
    arg: '{ url: "magnet:?xt=urn:btih:..." }',
    bgImage: 'captures/space-offline.png',
    statusTag: '已创建离线任务',
    triggerFrame: EVENTS.mcpTool2 - ACTS.act5.from, // 60
  },
  {
    name: 'files_move',
    arg: '{ file_ids: ["205"], to_cid: "100" }',
    bgImage: 'captures/space-dark-video-card.png',
    statusTag: '已归档至目标目录',
    triggerFrame: EVENTS.mcpTool3 - ACTS.act5.from, // 90
  },
]

/** 8 连极速强卡点闪切 — 帧号直接读取 cues.json 的 climaxFrames，与音轨 0.000ms 同步！ */
const CLIMAX_FLASH_FRAMES = [
  { img: 'captures/space-dark-root-card.png', label: 'SPACE' },
  { img: 'captures/space-light-video-card.png', label: 'LIGHT THEME' },
  { img: 'captures/space-drag-move.png', label: 'DRAG & MOVE' },
  { img: 'captures/xplayer-main.png', label: 'ULTRA 4K' },
  { img: 'captures/xplayer-color.png', label: 'PORTRAIT BEAUTY' },
  { img: 'captures/xplayer-subtitle.png', label: 'SUBTITLES' },
  { img: 'captures/gallery-view-1.png', label: 'IMAGE GALLERY' },
  { img: 'captures/space-offline.png', label: 'OFFLINE DOWNLOAD' },
]

/**
 * Act 5 (frames 600–780 = 00:20.0–00:26.0)
 * - 修正准确文案：「接入 AI 助手，管理 115 网盘 / 在 Claude、Codex 中用自然语言搜索文件、管理离线任务与整理目录」
 * - 630 / 660 / 690 帧精准踩点三连工具点亮
 * - 720–780 帧：严格按 cues.json climaxFrames 8 连半拍极速卡点闪切冲刺！
 */
export const Act5McpHero: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  const globalFrame = ACTS.act5.from + frame
  /** 720 */
  const climaxStartGlobal = EVENTS.climaxFrames[0]

  if (globalFrame >= climaxStartGlobal) {
    /** 精确查找当前全局帧落在哪一个 climaxFrame 区间，100% 锁死音频重击！ */
    let flashIdx = 0
    for (let i = 0; i < EVENTS.climaxFrames.length; i++) {
      if (globalFrame >= EVENTS.climaxFrames[i]) {
        flashIdx = i
      }
    }
    const local = globalFrame - EVENTS.climaxFrames[flashIdx]
    const item = CLIMAX_FLASH_FRAMES[flashIdx % CLIMAX_FLASH_FRAMES.length]
    const punchScale = interpolate(local, [0, 6], [1.14, 1.02], {
      easing: Easing.out(Easing.cubic),
      extrapolateRight: 'clamp',
    })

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
        <img
          src={staticFile(item.img)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `scale(${punchScale})`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(0,0,0,0.42)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              color: COLORS.text,
              fontFamily: FONT_MONO,
              fontSize: 64,
              fontWeight: 900,
              letterSpacing: '0.14em',
              textShadow: '0 8px 40px rgba(0,0,0,0.95)',
            }}
          >
            {item.label}
          </div>
        </div>
      </div>
    )
  }

  /** 0–120 local frames (global 600–720): MCP 展示 */
  const charCount = Math.floor(
    interpolate(frame, [2, 18], [0, PROMPT_TEXT.length], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
  )

  let activeStepIdx = -1
  for (let i = 0; i < MCP_STEPS.length; i++) {
    if (frame >= MCP_STEPS[i].triggerFrame)
      activeStepIdx = i
  }

  const activeBg
    = activeStepIdx >= 0 ? MCP_STEPS[activeStepIdx].bgImage : 'captures/space-dark-root-card.png'

  const stepLocal
    = activeStepIdx >= 0 ? frame - MCP_STEPS[activeStepIdx].triggerFrame : frame
  const beatPunch
    = activeStepIdx >= 0
      ? interpolate(stepLocal, [0, 4, 12], [1.05, 1.0, 1.0], {
          easing: Easing.out(Easing.cubic),
          extrapolateRight: 'clamp',
        })
      : 1.0

  const camProgress = interpolate(frame, [0, 120], [0, 1], { extrapolateRight: 'clamp' })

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
          position: 'absolute',
          inset: -20,
          perspective: 1800,
          opacity: 0.45,
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transform: `translate3d(250px, 20px, -90px) rotateX(${10 - camProgress * 4}deg) rotateY(${-14 + camProgress * 6}deg) scale(${(0.95 + camProgress * 0.08) * beatPunch})`,
            filter: 'blur(1.5px)',
            borderRadius: RADIUS.card,
            overflow: 'hidden',
          }}
        >
          <img
            src={staticFile(activeBg)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>
      </div>

      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(circle at 26% 54%, rgba(0,0,0,0.94) 0%, rgba(0,0,0,0.78) 50%, rgba(0,0,0,0.34) 100%)',
        }}
      />

      <div style={{ position: 'absolute', left: 84, top: 76, zIndex: 30 }}>
        <KineticTitle
          eyebrow="82 个 MCP 工具"
          title="接入 AI 助手，管理 115 网盘"
          subtitle="在 Claude、Codex 中用自然语言搜索文件、管理离线任务与整理目录"
          delay={0}
        />
      </div>

      <div
        style={{
          position: 'absolute',
          left: 84,
          bottom: 96,
          width: 1080,
          padding: 32,
          borderRadius: RADIUS.card,
          background: 'rgba(18, 18, 22, 0.94)',
          boxShadow: '0 44px 130px rgba(0,0,0,0.94)',
          transform: `perspective(1600px) rotateY(${3 + camProgress * 4}deg) scale(${beatPunch})`,
          zIndex: 30,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 20,
          }}
        >
          <span style={{ fontFamily: FONT_MONO, fontSize: 16, fontWeight: 700, color: COLORS.muted }}>
            115master-mcp serve
          </span>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 14,
              fontWeight: 800,
              color: COLORS.blue,
              letterSpacing: '0.04em',
            }}
          >
            {activeStepIdx >= 0 ? MCP_STEPS[activeStepIdx].statusTag : 'STDIO READY'}
          </span>
        </div>

        <div
          style={{
            padding: '18px 22px',
            borderRadius: 14,
            background: '#09090b',
            fontSize: 23,
            fontWeight: 700,
            color: COLORS.text,
            marginBottom: 18,
          }}
        >
          <span style={{ color: COLORS.blue, marginRight: 12 }}>❯</span>
          {PROMPT_TEXT.slice(0, charCount)}
          {charCount < PROMPT_TEXT.length && <span style={{ color: COLORS.blue }}>▍</span>}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {MCP_STEPS.map((tool, idx) => {
            const done = frame >= tool.triggerFrame
            const isCurrent = idx === activeStepIdx
            const pop = spring({
              frame: Math.max(0, frame - tool.triggerFrame),
              fps,
              config: { damping: 14, stiffness: 260 },
            })
            return (
              <div
                key={tool.name}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 20px',
                  borderRadius: 12,
                  background: isCurrent
                    ? 'rgba(37, 137, 255, 0.22)'
                    : done
                      ? 'rgba(37, 137, 255, 0.1)'
                      : 'rgba(255, 255, 255, 0.03)',
                  opacity: done ? interpolate(pop, [0, 1], [0.55, 1]) : 0.48,
                  transform: `translateX(${done ? interpolate(pop, [0, 1], [-16, 0]) : 0}px)`,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: '50%',
                      background: done ? COLORS.blue : 'rgba(255,255,255,0.14)',
                      color: '#ffffff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 13,
                      fontWeight: 900,
                    }}
                  >
                    {done ? '✓' : ''}
                  </span>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 20, fontWeight: 800, color: COLORS.text }}>
                    {tool.name}
                  </span>
                </div>
                <span style={{ fontFamily: FONT_MONO, fontSize: 16, color: done ? COLORS.text : COLORS.muted }}>
                  {tool.arg}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
