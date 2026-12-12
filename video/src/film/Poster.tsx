import React from 'react'
import { AbsoluteFill, OffthreadVideo } from 'remotion'
import { COLORS, FONT_SANS } from '../theme'
import { file, fill, Plate, Wordmark } from './motion'

export function Poster() {
  return (
    <AbsoluteFill style={{ background: '#040916', fontFamily: FONT_SANS, color: '#fff', overflow: 'hidden', perspective: 2300 }}>
      <OffthreadVideo muted src={file('tide.mp4')} trimBefore={142} style={{ ...fill, opacity: 0.62 }} />
      <div style={{ ...fill, background: 'linear-gradient(104deg,#030612eb 2%,#040914cd 25%,#02132722 76%)' }} />
      <div style={{ position: 'absolute', left: 83, top: 102 }}><Wordmark size={67} /></div>
      <div style={{ position: 'absolute', left: 102, top: 391, fontWeight: 900, fontSize: 99, letterSpacing: '-.04em', lineHeight: 1.24, textShadow: '0 4px 25px #030b2766' }}>
        <div>在 115 网盘</div>
        <div>找到那一秒</div>
      </div>
      <div style={{ position: 'absolute', left: 108, top: 707, fontWeight: 500, fontSize: 42, color: '#c4d9fa', letterSpacing: '.025em' }}>Space ＋ XPlayer</div>
      <div style={{ position: 'absolute', left: 741, top: 69, height: 654, width: 1060, transform: 'rotateY(-13deg) rotateX(6deg) rotateZ(3deg)', overflow: 'hidden', background: 'black', borderRadius: 24, boxShadow: '0 32px 106px #000c,0 0 0 2px #bcdcff77,0 0 0 6px #233044' }}>
        <Plate name="library" />
      </div>
      <div style={{ position: 'absolute', left: 697, top: 423, height: 555, width: 987, transform: 'rotateY(-13deg) rotateX(6deg) rotateZ(-3deg)', overflow: 'hidden', background: 'black', borderRadius: 24, boxShadow: '0 38px 97px #000d,0 0 0 2px #cee6ff88,0 0 0 7px #1a2738' }}>
        <OffthreadVideo muted src={file('orbit.mp4')} trimBefore={236} style={fill} />
        <Plate name="player" />
        <div style={{ position: 'absolute', left: 174, top: 507, textAlign: 'center', fontSize: 11, width: 110, lineHeight: '20px' }}>01:14 / 06:30</div>
        <div style={{ position: 'absolute', left: 18, right: 18, height: 6, top: 473, background: 'linear-gradient(90deg,white 19%,#fff5 19%)', borderRadius: 12 }} />
      </div>
      <svg width="200" height="200" viewBox="0 0 200 200" style={{ position: 'absolute', left: 1090, top: 590, filter: 'drop-shadow(0 10px 24px #03142fc9)' }}>
        <defs>
          <linearGradient id="play" x2="0" y2="1">
            <stop stopColor="#5fb9ff" />
            <stop offset=".5" stopColor={COLORS.blue} />
            <stop offset="1" stopColor="#0866de" />
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r="97" fill="#fff" fillOpacity=".19" />
        <circle cx="100" cy="100" r="87" fill="url(#play)" stroke="#fff" strokeOpacity=".85" strokeWidth="3" />
        <path d="M78 60 Q69 55 69 66 V134 Q69 145 78 140 L141 105 Q150 100 141 95 Z" fill="#fff" />
      </svg>
    </AbsoluteFill>
  )
}
