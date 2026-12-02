import React from 'react'
import { Easing, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { COLORS, FONT_SANS, RADIUS } from '../theme'
import { CHAPTERS, EVENTS } from '../timeline'

const FILMSTRIP_PHOTOS = [
  'assets/photo-alpine.jpg',
  'assets/photo-ocean.jpg',
  'assets/photo-iceland.jpg',
  'assets/photo-museum.jpg',
  'assets/portrait-beauty-sample.jpg',
]

/**
 * Chapter 3 (Bar 9–12: frames 480–720 = 00:16–00:24) — 撤鼓呼吸停顿 → 重点主打「画廊」电影大片！
 * - 0–30f   (16–17s): 极净黑幕呼吸金句「看图，本该如此」
 * - 30–60f  (17–18s): 5 张高清摄影原图胶片条丝滑滑过，居中冰岛极光无缝放大 Match-Cut 展开为真实画廊！
 * - 60–120f (18–20s): 全屏画廊 #1（冰岛极光倒影 + 原图标识 + 底部 5 图缩略图条）
 * - 120–180f(20–22s): 水平推切 Match-Cut → 画廊 #2（极简美术馆光影，明暗强烈反差）
 * - 180–240f(22–24s): 画廊 #3（阿尔卑斯雪峰 1.95× 真实双指微距沉浸推进）
 */
export const Chapter3Gallery: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()

  /** 30 (17.0s) */
  const filmstripAt = EVENTS.galleryFilmstrip - CHAPTERS.ch3.from
  const full1At = EVENTS.galleryFull1 - CHAPTERS.ch3.from /** 60 (18.0s) */
  const slide2At = EVENTS.gallerySlide2 - CHAPTERS.ch3.from /** 120 (20.0s) */
  /** 180 (22.0s) */
  const zoom3At = EVENTS.galleryZoom3 - CHAPTERS.ch3.from

  // 1. 0–30f (16–17s): 呼吸黑幕金句
  if (frame < filmstripAt) {
    const p1 = spring({ frame, fps, config: { damping: 18, stiffness: 220 } })
    const p2 = spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 18, stiffness: 220 } })

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: COLORS.bg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: FONT_SANS,
        }}
      >
        <div style={{ fontSize: 112, fontWeight: 900, letterSpacing: '-0.03em', color: COLORS.text, display: 'flex', gap: 16 }}>
          <span style={{ opacity: p1, transform: `translateY(${interpolate(p1, [0, 1], [24, 0])}px)`, display: 'inline-block' }}>
            看图，
          </span>
          <span style={{ opacity: frame >= 14 ? p2 : 0, transform: `translateY(${interpolate(p2, [0, 1], [24, 0])}px)`, display: 'inline-block' }}>
            本该
            <span style={{ color: COLORS.blue }}>如此</span>
          </span>
        </div>
      </div>
    )
  }

  // 2. 30–60f (17–18s): 5 张摄影胶片条横掠屏幕 -> 居中冰岛极光 Match-Cut 展开铺满银幕！
  if (frame < full1At) {
    const local = frame - filmstripAt /** 0..30 */
    const slideX = interpolate(local, [0, 20], [560, 0], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })
    const expandP = interpolate(local, [18, 30], [0, 1], { easing: Easing.inOut(Easing.cubic), extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
    const stripScale = interpolate(expandP, [0, 1], [1.0, 2.7])
    const sideOpacity = interpolate(expandP, [0, 0.55], [1, 0], { extrapolateRight: 'clamp' })

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: COLORS.bg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 28,
            transform: `translateX(${slideX}px) scale(${stripScale})`,
          }}
        >
          {FILMSTRIP_PHOTOS.map((src, i) => {
            const isCenter = i === 2
            return (
              <div
                key={src}
                style={{
                  width: 680,
                  height: 382,
                  borderRadius: isCenter ? interpolate(expandP, [0, 1], [RADIUS.frame, 0]) : RADIUS.frame,
                  overflow: 'hidden',
                  flexShrink: 0,
                  opacity: isCenter ? 1 : sideOpacity,
                  boxShadow: '0 24px 80px rgba(0,0,0,0.8)',
                }}
              >
                <img src={staticFile(src)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // 3. 60–120f (18–20s): 满屏画廊 #1 — 冰岛极光倒影
  if (frame < slide2At) {
    const local = frame - full1At /** 0..60 */
    const scale = interpolate(local, [0, 60], [1.04, 1.0], { easing: Easing.out(Easing.cubic) })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <img
          src={staticFile('captures/gallery-view-1.png')}
          style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${scale})` }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'radial-gradient(ellipse 46% 36% at 15% 86%, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0) 80%)',
            pointerEvents: 'none',
          }}
        />
        <div style={{ position: 'absolute', left: 72, bottom: 118 }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 4 }}>
            IMAGE GALLERY
          </div>
          <div style={{ fontSize: 64, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', textShadow: '0 6px 28px rgba(0,0,0,0.95)' }}>
            画廊
          </div>
        </div>
      </div>
    )
  }

  // 4. 120–180f (20–22s): 水平丝滑推切 → 极简美术馆光影（底部 5 图缩略图完整可见）
  if (frame < zoom3At) {
    const local = frame - slide2At /** 0..60 */
    const slideP = interpolate(local, [0, 12], [0, 1], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })
    const outX = interpolate(slideP, [0, 1], [0, -100])
    const inX = interpolate(slideP, [0, 1], [100, 0])
    const slowScale = interpolate(local, [10, 60], [1.0, 1.035], { easing: Easing.out(Easing.cubic), extrapolateLeft: 'clamp' })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        {slideP < 1 && (
          <img
            src={staticFile('captures/gallery-view-1.png')}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: `translateX(${outX}%)` }}
          />
        )}
        <img
          src={staticFile('captures/gallery-view-2.png')}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `translateX(${inX}%) scale(${slowScale})`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'radial-gradient(ellipse 46% 36% at 15% 86%, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0) 80%)',
            pointerEvents: 'none',
          }}
        />
        <div style={{ position: 'absolute', left: 72, bottom: 118 }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 4 }}>
            整目录连续浏览
          </div>
          <div style={{ fontSize: 64, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', textShadow: '0 6px 28px rgba(0,0,0,0.95)' }}>
            缩略图丝滑切图
          </div>
        </div>
      </div>
    )
  }

  /** 5. 180–240f (22–24s): 阿尔卑斯雪峰 1.95× 真实双指微距沉浸推进！ */
  const local = frame - zoom3At /** 0..60 */
  const zoom = interpolate(local, [0, 50, 60], [1.0, 1.12, 1.24], { easing: Easing.inOut(Easing.cubic) })

  return (
    <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
      <img
        src={staticFile('captures/gallery-zoom.png')}
        style={{ width: '100%', height: '100%', objectFit: 'cover', transformOrigin: '52% 42%', transform: `scale(${zoom})` }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse 48% 36% at 15% 86%, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0) 80%)',
          pointerEvents: 'none',
        }}
      />
      <div style={{ position: 'absolute', left: 72, bottom: 108 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 4 }}>
          双指缩放与拖拽
        </div>
        <div style={{ fontSize: 64, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', textShadow: '0 6px 28px rgba(0,0,0,0.95)' }}>
          无损细节一览无余
        </div>
      </div>
    </div>
  )
}
