import React from 'react'
import { AbsoluteFill, OffthreadVideo, Sequence } from 'remotion'
import { LogoMark } from '../components/LogoMark'
import { file, fill, gate, linear, mix, move, out } from './motion'

/** 从日出的弧面切入流动的反光。边界、亮边和后方的影像使用同一条曲线。 */
export function Finale({ t }: { t: number }) {
  const sweep = move(t, 27.72, 28.79)
  const y = 1530 - sweep * 1940
  const ridge = `M-20 ${y + 89} C700 ${y - 975 + 1190 * sweep},1090 ${y + 540 - 1220 * sweep},1940 ${y - 140}`
  const reveal = move(t, 29.04, 29.98)
  const settle = move(t, 30.05, 31.22)
  const intro = out(t, 29.07, 30.39)
  const orbit = 1 - out(t, 29.04, 30.78)
  const size = mix(270 + 180 * (1 - intro), 170, settle)
  const x = mix(960, 611, settle)
  const cy = mix(540, 451, settle)
  return (
    <AbsoluteFill>
      <div style={{ ...fill, clipPath: sweep < 1 ? `path('${ridge} L1940 1600 L-20 1600Z')` : undefined, background: '#02040c' }}>
        <Sequence from={1650} layout="none">
          <OffthreadVideo src={file('tide.mp4')} muted style={{ ...fill, opacity: 1 - 0.65 * settle, transform: `scale(${1.13 - linear(t, 27.5, 34) * 0.13})` }} />
        </Sequence>
        <div style={{ ...fill, background: 'radial-gradient(ellipse at 50% 50%,#02050dee 0%,#03050dbf 29%,#02030a36 80%)', opacity: reveal }} />
      </div>
      {sweep < 1 && (
        <svg style={fill} viewBox="0 0 1920 1080" opacity={gate(t, 27.83, 28.76, 0.19)}>
          <defs>
            <linearGradient id="edge">
              <stop stopColor="#4082ff" />
              <stop offset=".46" stopColor="#eeffff" />
              <stop offset=".63" stopColor="#ffba80" />
              <stop offset="1" stopColor="#629bff" />
            </linearGradient>
          </defs>
          <path d={ridge} stroke="url(#edge)" strokeWidth="7" fill="none" style={{ filter: 'blur(11px)' }} />
          <path d={ridge} stroke="url(#edge)" strokeWidth="2" fill="none" />
        </svg>
      )}
      <div style={{ position: 'absolute', top: cy - size / 2, left: x - size / 2, width: size, height: size, opacity: linear(t, 29.06, 29.57), transform: `perspective(920px) rotateY(${-65 * (1 - intro)}deg)` }}>
        <LogoMark size={size} orbitAngle={orbit * -217} />
      </div>
      <div style={{ position: 'absolute', left: 718, top: cy - 76, height: 145, display: 'flex', alignItems: 'center', fontWeight: 900, fontSize: 129, letterSpacing: '-0.035em', clipPath: `inset(0 ${100 * (1 - settle)}% 0 0)`, opacity: linear(t, 30.42, 30.93), transform: `translateX(${(1 - settle) * 407}px)` }}>115Master</div>
      <div style={{ position: 'absolute', width: '100%', textAlign: 'center', top: 585, fontSize: 45, letterSpacing: '0.03em', fontWeight: 500, opacity: out(t, 30.98, 31.59), transform: `translateY(${24 * (1 - out(t, 30.98, 31.68))}px)` }}>为 115 网盘装上 Space 和 XPlayer</div>
      <div style={{ position: 'absolute', width: '100%', textAlign: 'center', top: 704, fontSize: 31, letterSpacing: '0.016em', fontWeight: 500, color: '#aac9ef', opacity: out(t, 31.43, 32.13) }}>github.com/cbingb666/115master</div>
      <div style={{ ...fill, background: '#02040b', opacity: linear(t, 33.72, 34) * 0.89 }} />
    </AbsoluteFill>
  )
}
