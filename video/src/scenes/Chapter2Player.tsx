import React from 'react'
import { Easing, interpolate, staticFile, useCurrentFrame } from 'remotion'
import { GlowBlade } from '../components/GlowBlade'
import { COLORS, FONT_SANS } from '../theme'
import { CHAPTERS, EVENTS } from '../timeline'

/**
 * Chapter 2 (Bar 5–8: frames 240–480 = 00:08–00:16) — 主副歌满轨王炸连击（零裁字、零遮挡、零逻辑穿帮）！
 * - 0–75f (8–10.5s): 斜刃撕裂模糊 → Ultra 4K 原画直出；45f 锁死右下角 (100% 100%) 推近 Ultra 控台，按钮 100% 完整
 * - 75–165f (10.5–13.5s): 完整无裁切 XPlayer 色彩调节界面的真实人像调色前后对比：
 *   - 75–120f: 右侧「视频色彩」面板 100% 完整亮起，左侧视频区呈现调色前原片态
 *   - 120–165f: 12.0s 冷蓝光刃仅扫过左侧视频区 (0% -> 65%) 瞬间焕亮真实美白磨皮与调色质感！
 * - 165–210f (13.5–15.0s): 完整不裁切的字幕时间轴界面，大标题放在右下角纯黑面板空区，绝不撞电影字幕！
 * - 210–240f (15.0–16.0s): 向右甩镜拉出完整「离线下载」任务抽屉（锁死右边缘 100% 25%，绝不裁烂字！）
 */
export const Chapter2Player: React.FC = () => {
  const frame = useCurrentFrame()

  /** 45 (9.5s) */
  const ultraMacro = EVENTS.ultraMacro - CHAPTERS.ch2.from
  const beautySplit = EVENTS.beautySplit - CHAPTERS.ch2.from /** 75 (10.5s) */
  const beautyWipeAt = EVENTS.beautyWipe - CHAPTERS.ch2.from /** 120 (12.0s) */
  const subFocus = EVENTS.subtitleFocus - CHAPTERS.ch2.from /** 165 (13.5s) */
  /** 210 (15.0s) */
  const offlineWhip = EVENTS.offlineWhip - CHAPTERS.ch2.from

  // 1. 0–75f (8.0–10.5s): 斜刃撕裂模糊 + 锁死右下角的 Ultra 控台特写（绝不切烂右下角图标！）
  if (frame < beautySplit) {
    const isMacro = frame >= ultraMacro
    const splitX = interpolate(frame, [0, 14, ultraMacro - 4, ultraMacro], [58, 36, 36, -16], {
      easing: Easing.inOut(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })
    const dropPunch = interpolate(frame, [0, 7], [1.05, 1.0], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })
    const macroScale = interpolate(frame, [ultraMacro, beautySplit], [1.0, 1.36], {
      easing: Easing.out(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <div
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: '100% 100%',
            transform: `scale(${macroScale * dropPunch})`,
          }}
        >
          <img src={staticFile('captures/xplayer-main.png')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />

          {splitX > 0 && (
            <>
              <div style={{ position: 'absolute', inset: 0, clipPath: `polygon(0 0, ${splitX + 9}% 0, ${splitX - 9}% 100%, 0 100%)` }}>
                <img
                  src={staticFile('captures/xplayer-main.png')}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(16px) saturate(0.18) brightness(0.42)', transform: 'scale(1.06)' }}
                />
                <div style={{ position: 'absolute', left: 84, top: 380 }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.muted, marginBottom: 10 }}>传统压缩转码</div>
                  <div style={{ fontSize: 58, fontWeight: 900, color: '#dcdce6', lineHeight: 1.12 }}>模糊卡顿</div>
                </div>
              </div>
              <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} viewBox="0 0 1920 1080" preserveAspectRatio="none">
                <line x1={`${(splitX + 9) * 19.2}`} y1="0" x2={`${(splitX - 9) * 19.2}`} y2="1080" stroke="#ffffff" strokeWidth="3" />
              </svg>
            </>
          )}
        </div>

        <div
          style={{
            position: 'absolute',
            left: isMacro ? 84 : undefined,
            right: isMacro ? undefined : 84,
            top: isMacro ? 120 : 280,
            textAlign: isMacro ? 'left' : 'right',
          }}
        >
          <div style={{ fontSize: 22, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 6, textShadow: '0 2px 14px rgba(0,0,0,0.9)' }}>
            XPLAYER
          </div>
          <div style={{ fontSize: 78, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', lineHeight: 1.05, textShadow: '0 8px 34px rgba(0,0,0,0.95)' }}>
            {isMacro ? '原画直出，秒开无压制' : 'Ultra 原画直出'}
          </div>
        </div>
      </div>
    )
  }

  // 2. 75–165f (10.5–13.5s): 完整无裁切 XPlayer 调色全貌！右侧「视频色彩」始终完整清晰，12.0s 光刃扫亮左侧视频区！
  if (frame < subFocus) {
    const isRevealed = frame >= beautyWipeAt
    const localAll = frame - beautySplit /** 0..90 */
    const wipeLocal = Math.max(0, frame - beautyWipeAt)
    /** 视频画面区域在屏幕左侧 0%–65.5%，光刃只扫过真实视频画面区域，右侧调色面板 100% 完整保持原样！ */
    const videoAreaRightPct = 65.5
    const videoWipeProgress = isRevealed
      ? interpolate(wipeLocal, [0, 18], [0, 1], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })
      : 0
    const bladeScreenProgress = (videoWipeProgress * videoAreaRightPct) / 100
    const subtleScale = interpolate(localAll, [0, 90], [1.0, 1.03], { easing: Easing.out(Easing.cubic) })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <div style={{ width: '100%', height: '100%', position: 'relative', transformOrigin: '50% 45%', transform: `scale(${subtleScale})` }}>
          {/* 底层：100% 完整真实调色后成图（右侧面板始终完整清晰不裁任何一字） */}
          <img src={staticFile('captures/xplayer-color.png')} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />

          {/* 仅覆盖左侧 0%–65.5% 视频画面的「调节前暗淡原片层」，12.0s 起随冷蓝光刃自左向右瞬间剥离露出真实美颜！ */}
          {videoWipeProgress < 1 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                clipPath: `inset(0 ${100 - videoAreaRightPct}% 0 ${videoWipeProgress * videoAreaRightPct}%)`,
              }}
            >
              <img
                src={staticFile('captures/xplayer-color.png')}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  filter: 'brightness(0.68) contrast(0.86) saturate(0.68)',
                }}
              />
            </div>
          )}

          {isRevealed && videoWipeProgress < 1 && <GlowBlade progress={bladeScreenProgress} />}
        </div>

        <div
          style={{
            position: 'absolute',
            left: 0,
            bottom: 0,
            width: 760,
            height: 300,
            background: 'radial-gradient(ellipse at 14% 84%, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0) 76%)',
            pointerEvents: 'none',
          }}
        />
        <div style={{ position: 'absolute', left: 72, bottom: 138 }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 6, textShadow: '0 2px 14px rgba(0,0,0,0.95)' }}>
            {isRevealed ? '实时生效' : 'XPLAYER 视频色彩'}
          </div>
          <div style={{ fontSize: 60, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', textShadow: '0 8px 32px rgba(0,0,0,0.95)' }}>
            {isRevealed ? '亮度 对比 美白 磨皮' : '画面调节与人像美颜'}
          </div>
        </div>
      </div>
    )
  }

  // 3. 13.5–15.0s: 完整不裁切的字幕时间轴界面！标题放在右侧面板下方纯黑空地，绝不撞电影字幕与顶栏！
  if (frame < offlineWhip) {
    const local = frame - subFocus /** 0..45 */
    const scale = interpolate(local, [0, 45], [1.0, 1.03], { easing: Easing.out(Easing.cubic) })

    return (
      <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
        <img
          src={staticFile('captures/xplayer-subtitle.png')}
          style={{ width: '100%', height: '100%', objectFit: 'cover', transformOrigin: '50% 45%', transform: `scale(${scale})` }}
        />
        {/* 放在右侧字幕面板下方纯黑留白区，100% 避开左侧电影字幕与右侧全部台词！ */}
        <div style={{ position: 'absolute', right: 64, bottom: 180, textAlign: 'right' }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 6 }}>
            字幕时间轴
          </div>
          <div style={{ fontSize: 56, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em', lineHeight: 1.08 }}>
            点台词，精准直达
          </div>
          <div style={{ fontSize: 22, fontWeight: 600, color: COLORS.muted, marginTop: 8 }}>
            随播放进度实时高亮，点击即可跳转
          </div>
        </div>
      </div>
    )
  }

  /** 4. 15.0–16.0s: 向右甩镜拉出完整「离线下载」抽屉（锁死右边缘 100% 0% + 极克制缩放，零裁字！） */
  const local = frame - offlineWhip /** 0..30 */
  const whipX = interpolate(local, [0, 7], [160, 0], { easing: Easing.out(Easing.cubic), extrapolateRight: 'clamp' })
  const scale = interpolate(local, [0, 30], [1.0, 1.04], { easing: Easing.out(Easing.cubic) })

  return (
    <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative', overflow: 'hidden', fontFamily: FONT_SANS }}>
      <img
        src={staticFile('captures/space-offline.png')}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transformOrigin: '100% 20%',
          transform: `translateX(${whipX}px) scale(${scale})`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 0,
          bottom: 0,
          width: 780,
          height: 360,
          background: 'radial-gradient(ellipse at 14% 86%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0) 78%)',
          pointerEvents: 'none',
        }}
      />
      <div style={{ position: 'absolute', left: 84, bottom: 108 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: COLORS.blue, letterSpacing: '0.08em', marginBottom: 6 }}>
          任务抽屉
        </div>
        <div style={{ fontSize: 68, fontWeight: 900, color: COLORS.text, letterSpacing: '-0.03em' }}>
          离线下载
        </div>
        <div style={{ fontSize: 24, fontWeight: 600, color: COLORS.muted, marginTop: 8 }}>
          侧边抽屉实时管理任务，无需离开当前目录
        </div>
      </div>
    </div>
  )
}
