import React from 'react'
import { Easing, interpolate, useCurrentFrame } from 'remotion'
import { COLORS } from '../theme'

/**
 * 电影级科幻示例视频素材：《星际轨道》 (1920×1080, 12s, 30fps)
 * 供本地 XPlayer 实拍播放与 Space 卡片封面使用，彻底替换暗红时间戳测试视频。
 */
export const StarOrbitSample: React.FC = () => {
  /** 0..359 */
  const frame = useCurrentFrame()
  const t = frame / 360

  const planetScale = interpolate(t, [0, 1], [1.0, 1.14], { easing: Easing.inOut(Easing.sin) })
  const ringRotate = interpolate(t, [0, 1], [-18, -11])
  const lightShift = interpolate(t, [0, 1], [0, 48])

  /** 确定性星尘坐标 */
  const stars = Array.from({ length: 72 }, (_, i) => {
    const x = ((i * 263 + 47) % 1000) / 10
    const y = ((i * 419 + 83) % 1000) / 10
    const size = (i % 3) + 1.2
    const twinkle = 0.35 + 0.55 * Math.abs(Math.sin(frame * 0.04 + i * 1.7))
    return { x, y, size, twinkle }
  })

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: '#02040a',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* 深空冷蓝大气辉光 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(circle at ${56 + lightShift * 0.15}% 44%, rgba(37,137,255,0.34) 0%, rgba(12,32,76,0.28) 34%, rgba(2,4,10,1) 74%)`,
        }}
      />

      {/* 缓慢漂移的微光星场 */}
      {stars.map((s, idx) => (
        <div
          key={idx}
          style={{
            position: 'absolute',
            left: `${s.x}%`,
            top: `${s.y}%`,
            width: s.size,
            height: s.size,
            borderRadius: '50%',
            background: idx % 5 === 0 ? '#93c5fd' : '#ffffff',
            opacity: s.twinkle,
            transform: `translateX(${-t * (10 + (idx % 4) * 6)}px)`,
          }}
        />
      ))}

      {/* 宏大行星主体与星环 */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '52%',
          transform: `translate(-50%, -50%) scale(${planetScale})`,
          width: 720,
          height: 720,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {/* 后半圈星环 */}
        <svg
          width="1560"
          height="520"
          viewBox="0 0 1560 520"
          style={{
            position: 'absolute',
            transform: `rotate(${ringRotate}deg)`,
            overflow: 'visible',
          }}
        >
          <ellipse
            cx="780"
            cy="260"
            rx="680"
            ry="152"
            fill="none"
            stroke="rgba(180,214,255,0.22)"
            strokeWidth="36"
          />
          <ellipse
            cx="780"
            cy="260"
            rx="615"
            ry="136"
            fill="none"
            stroke="rgba(255,255,255,0.32)"
            strokeWidth="4"
          />
        </svg>

        {/* 行星球体（高对比明暗交界线 + 蓝白大气边光） */}
        <div
          style={{
            width: 500,
            height: 500,
            borderRadius: '50%',
            position: 'relative',
            background:
              'radial-gradient(circle at 28% 28%, #dbeafe 0%, #3b82f6 24%, #0f1f3d 54%, #02050c 84%)',
            boxShadow: `inset -64px -42px 110px rgba(0,0,0,0.92), 0 0 90px rgba(37,137,255,0.45), -14px -12px 40px rgba(219,234,254,0.38)`,
          }}
        />

        {/* 前半圈星环高光带（从球体前方掠过） */}
        <svg
          width="1560"
          height="520"
          viewBox="0 0 1560 520"
          style={{
            position: 'absolute',
            transform: `rotate(${ringRotate}deg)`,
            overflow: 'visible',
          }}
        >
          <path
            d="M 100 260 A 680 152 0 0 0 1460 260"
            fill="none"
            stroke="rgba(219,234,254,0.42)"
            strokeWidth="28"
            strokeLinecap="round"
          />
          <path
            d="M 165 260 A 615 136 0 0 0 1395 260"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.5"
            strokeOpacity="0.82"
          />
          {/* 轨道飞船亮点 */}
          <circle
            cx={165 + t * 980}
            cy={260 + Math.sin(t * Math.PI) * 136}
            r="6"
            fill="#ffffff"
            style={{ filter: `drop-shadow(0 0 14px ${COLORS.blue})` }}
          />
        </svg>
      </div>

      {/* 2.39:1 电影宽银幕微黑边 */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 84, background: '#000' }} />
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 84, background: '#000' }} />
    </div>
  )
}
