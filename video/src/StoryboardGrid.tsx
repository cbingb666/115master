import React from 'react'
import { staticFile } from 'remotion'
import { LogoMark } from './components/LogoMark'
import { COLORS, FONT_MONO, FONT_SANS, RADIUS } from './theme'

const PANELS = [
  {
    file: 'stills/01-act1-brand-intro.png',
    tag: 'ACT 1  00:00.5',
    title: '片头钩子：115网盘还能这么用？',
  },
  {
    file: 'stills/02-act2-space-hero.png',
    tag: 'ACT 2  00:05.1',
    title: '英雄镜头 #1  真实三封面 4K 电影库',
  },
  {
    file: 'stills/03-act3-xplayer-color.png',
    tag: 'ACT 3  00:11.5',
    title: '英雄镜头 #2  真实人像调节与美颜',
  },
  {
    file: 'stills/04-act3-xplayer-sub.png',
    tag: 'ACT 3  00:14.8',
    title: '纯净单语中文字幕实时高亮',
  },
  {
    file: 'stills/05-act4-gallery-hero.png',
    tag: 'ACT 4  00:18.3',
    title: '重点展示  原图画廊与无损缩放',
  },
  {
    file: 'stills/06-act5-mcp-hero.png',
    tag: 'ACT 5  00:23.5',
    title: '英雄镜头 #3  接入 AI 助手管理网盘',
  },
]

export const StoryboardGrid: React.FC = () => {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: COLORS.bg,
        padding: '44px 56px',
        boxSizing: 'border-box',
        fontFamily: FONT_SANS,
        color: COLORS.text,
        display: 'flex',
        flexDirection: 'column',
        gap: 30,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <LogoMark size={46} />
          <div>
            <div style={{ fontSize: 32, fontWeight: 900, letterSpacing: '-0.02em' }}>
              115Master 30s 真实实拍分镜总览
            </div>
            <div style={{ fontSize: 17, color: COLORS.muted }}>
              120 BPM 帧级精准卡点，真实人像美颜、原图图片画廊与无框极简三色视觉
            </div>
          </div>
        </div>
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 16,
            fontWeight: 800,
            color: COLORS.blue,
            letterSpacing: '0.08em',
          }}
        >
          FRAME-LOCKED 120 BPM
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 28 }}>
        {PANELS.map(panel => (
          <div
            key={panel.file}
            style={{
              borderRadius: RADIUS.frame,
              background: COLORS.surface,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 60px rgba(0,0,0,0.65)',
            }}
          >
            <div style={{ width: '100%', aspectRatio: '16 / 9', background: '#000', overflow: 'hidden' }}>
              <img
                src={staticFile(panel.file)}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
            <div
              style={{
                padding: '14px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: COLORS.surface,
              }}
            >
              <span style={{ fontSize: 18, fontWeight: 800 }}>{panel.title}</span>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 13,
                  fontWeight: 700,
                  color: COLORS.blue,
                }}
              >
                {panel.tag}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
