import React from 'react'
import { Easing, interpolate, staticFile, useCurrentFrame } from 'remotion'
import { KineticTitle } from '../components/KineticTitle'
import { COLORS, FONT_SANS } from '../theme'
import { ACTS, EVENTS } from '../timeline'

/**
 * Act 3 (frames 240–480 = 00:08.0–00:16.0) — 全部切点精准读取 cues.json：
 * - local 0–60 (8.0s–10.0s)：XPlayer Ultra 原画对比 -> 45 帧 (9.5s) 踩拍推近 Ultra 底栏特写
 * - local 60–180 (10.0s–14.0s)：【英雄镜头 #2】真实电影级人像画面调节 + 美白/磨皮（xplayer-color.png）
 * - local 180–240 (14.0s–16.0s)：真实《星际轨道》纯净单语中文字幕实时高亮（xplayer-subtitle.png）
 */
export const Act3XPlayerHero: React.FC = () => {
  const frame = useCurrentFrame()

  /** 45 (9.5s) */
  const ultraZoomAt = EVENTS.xplayerUltraZoom - ACTS.act3.from
  const colorStart = EVENTS.xplayerColorStart - ACTS.act3.from /** 60 (10.0s) */
  /** 180 (14.0s) */
  const subStart = EVENTS.xplayerSubStart - ACTS.act3.from

  const phase: 'ultra' | 'color' | 'subtitle'
    = frame < colorStart ? 'ultra' : frame < subStart ? 'color' : 'subtitle'

  const splitX = interpolate(frame, [0, 8, ultraZoomAt - 4, ultraZoomAt], [56, 46, 46, -15], {
    easing: Easing.inOut(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const ultraZoom = interpolate(frame, [ultraZoomAt, colorStart], [1.0, 1.46], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })

  /** 10.0s–14.0s 真实电影级人像画面调节 & 人像美颜 */
  const colorP = interpolate(frame, [colorStart, subStart], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const colorScale = interpolate(colorP, [0, 1], [1.0, 1.07])
  const colorRotY = interpolate(colorP, [0, 1], [3, -4])
  const colorRotX = interpolate(colorP, [0, 1], [1.5, 0])

  /** 14.0s–16.0s 纯净单语中文字幕 */
  const subP = interpolate(frame, [subStart, 240], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const subScale = interpolate(subP, [0, 1], [1.0, 1.07])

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
      {/* PHASE 1: XPlayer Ultra 原画对照 + 控制栏特写 */}
      {phase === 'ultra' && (
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            transformOrigin: '86% 92%',
            transform: `scale(${ultraZoom})`,
          }}
        >
          <img
            src={staticFile('captures/xplayer-main.png')}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />

          {splitX > 0 && (
            <>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  clipPath: `polygon(0 0, ${splitX + 9}% 0, ${splitX - 9}% 100%, 0 100%)`,
                  overflow: 'hidden',
                }}
              >
                <img
                  src={staticFile('captures/xplayer-main.png')}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    filter: 'blur(14px) saturate(0.2) brightness(0.45)',
                    transform: 'scale(1.06)',
                  }}
                />
                <div style={{ position: 'absolute', left: 88, top: 360 }}>
                  <div
                    style={{
                      color: COLORS.muted,
                      fontSize: 20,
                      fontWeight: 700,
                      letterSpacing: '0.06em',
                      marginBottom: 12,
                      textShadow: '0 2px 14px rgba(0,0,0,0.9)',
                    }}
                  >
                    传统转码播放
                  </div>
                  <div style={{ fontSize: 54, fontWeight: 900, color: '#e4e4ec', lineHeight: 1.15 }}>
                    画质二次压缩
                    <br />
                    格式受限
                  </div>
                </div>
              </div>

              <svg
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                viewBox="0 0 1920 1080"
                preserveAspectRatio="none"
              >
                <line
                  x1={`${(splitX + 9) * 19.2}`}
                  y1="0"
                  x2={`${(splitX - 9) * 19.2}`}
                  y2="1080"
                  stroke="#ffffff"
                  strokeWidth="3"
                />
              </svg>
            </>
          )}
        </div>
      )}

      {phase === 'ultra' && frame < ultraZoomAt && (
        <div style={{ position: 'absolute', right: 76, top: 250, zIndex: 30 }}>
          <KineticTitle
            eyebrow="XPlayer"
            title="Ultra 原画直出"
            subtitle="支持 MP4、MKV、TS 与蓝光 ISO"
            delay={0}
            align="right"
          />
        </div>
      )}
      {phase === 'ultra' && frame >= ultraZoomAt && (
        <div style={{ position: 'absolute', left: 76, top: 140, zIndex: 30 }}>
          <KineticTitle
            eyebrow="4K HEVC 实景控制栏"
            title="原画直出，秒开无压制"
            subtitle="倍速播放、画中画与自定义控制栏"
            delay={ultraZoomAt}
          />
        </div>
      )}

      {/* PHASE 2 (10.0s–14.0s): 真实人像画面调节 + 美白/磨皮 */}
      {phase === 'color' && (
        <div
          style={{
            width: '100%',
            height: '100%',
            perspective: 1800,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              transformOrigin: '78% 50%',
              transform: `rotateX(${colorRotX}deg) rotateY(${colorRotY}deg) scale(${colorScale})`,
            }}
          >
            <img
              src={staticFile('captures/xplayer-color.png')}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
          <div
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              width: 820,
              height: 360,
              background:
                'radial-gradient(ellipse at 14% 84%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.72) 52%, rgba(0,0,0,0) 80%)',
              pointerEvents: 'none',
            }}
          />
          <div style={{ position: 'absolute', left: 68, bottom: 144, zIndex: 30 }}>
            <KineticTitle
              eyebrow="XPlayer 视频色彩"
              title="画面调节与人像美颜"
              subtitle="亮度、对比度、美白与磨皮实时生效"
              delay={colorStart}
              size="md"
            />
          </div>
        </div>
      )}

      {/* PHASE 3 (14.0s–16.0s): 真实《星际轨道》纯净单语中文字幕 */}
      {phase === 'subtitle' && (
        <div style={{ width: '100%', height: '100%', position: 'relative' }}>
          <img
            src={staticFile('captures/xplayer-subtitle.png')}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transformOrigin: '80% 48%',
              transform: `scale(${subScale})`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              width: 820,
              height: 360,
              background:
                'radial-gradient(ellipse at 14% 84%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.72) 52%, rgba(0,0,0,0) 80%)',
              pointerEvents: 'none',
            }}
          />
          <div style={{ position: 'absolute', left: 68, bottom: 144, zIndex: 30 }}>
            <KineticTitle
              eyebrow="字幕时间轴"
              title="点台词，精准直达"
              subtitle="时间轴随播放进度自动高亮，点击即可跳转"
              delay={subStart}
              size="md"
            />
          </div>
        </div>
      )}
    </div>
  )
}
