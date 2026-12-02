import React from 'react'
import { staticFile } from 'remotion'
import { LogoMark } from './components/LogoMark'
import { COLORS, FONT_MONO, FONT_SANS, RADIUS } from './theme'

const PANELS = [
  {
    file: 'stills/01-ch1-theme-split.png',
    tag: 'CH 1  00:02.5',
    title: '浅色深色一刀对切',
  },
  {
    file: 'stills/02-ch1-morph-drag.png',
    tag: 'CH 1  00:05.2',
    title: '4 拍 4 形态 文件拖拽高亮',
  },
  {
    file: 'stills/03-ch2-beauty-split.png',
    tag: 'CH 2  00:12.3',
    title: '真实人像光刃焕亮调色美颜',
  },
  {
    file: 'stills/04-ch3-gallery-filmstrip.png',
    tag: 'CH 3  00:17.4',
    title: '5 图胶片条 Match-Cut 展开画廊',
  },
  {
    file: 'stills/05-ch4-mcp-live.png',
    tag: 'CH 4  00:27.4',
    title: 'AI MCP 独立顶栏与真机联动',
  },
  {
    file: 'stills/06-ch4-bento-grid.png',
    tag: 'CH 4  00:29.7',
    title: '2×2 动态 Bento 全家桶收束',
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
              115Master 全新节奏重构分镜总览
            </div>
            <div style={{ fontSize: 17, color: COLORS.muted }}>
              Apple 广告风 Deep Groove 打击乐，微距特写、双焦点分屏、胶片 Match-Cut 与 Bento 收束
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
          16 BARS / 120 BPM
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
