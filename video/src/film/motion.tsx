import React from 'react'
import { Easing, Img, staticFile } from 'remotion'
import { LogoMark } from '../components/LogoMark'

export const fps = 60
export const duration = 34 * fps
export const file = (name: string) => staticFile(`film/${name}`)
export const ui = (name: string) => file(`ui/${name}.png`)
export const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const
export const mix = (a: number, b: number, u: number) => a + (b - a) * u
export const linear = (t: number, start: number, end: number) => Math.min(1, Math.max(0, (t - start) / (end - start)))
const curve = Easing.bezier(0.72, 0, 0.18, 1)
export const move = (t: number, a: number, b: number) => curve(linear(t, a, b))
export const out = (t: number, a: number, b: number) => 1 - (1 - linear(t, a, b)) ** 4
export const gate = (t: number, a: number, b: number, fade = 0.3) => linear(t, a, a + fade) * (1 - linear(t, b - fade, b))
export const timecode = (s: number) => [Math.floor(s / 60), Math.floor(s % 60)].map(n => String(n).padStart(2, '0')).join(':')

export function Plate({ name, style }: { name: string, style?: React.CSSProperties }) {
  return <Img src={ui(name)} style={{ ...fill, ...style }} />
}

export function Wordmark({ size, spin = 0 }: { size: number, spin?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.16, fontSize: size, fontWeight: 900, letterSpacing: '-0.035em', lineHeight: 1, whiteSpace: 'nowrap' }}>
      <LogoMark size={size * 1.31} orbitAngle={spin} />
      <div style={{ paddingBottom: size * 0.08 }}>115Master</div>
    </div>
  )
}

export function Rise({ t, text, step = 0.039 }: { t: number, text: string, step?: number }) {
  return (
    <div style={{ display: 'flex', whiteSpace: 'nowrap', lineHeight: 1.24 }}>
      {Array.from(text).map((ch, i) => {
        const k = out(t - i * step, 0, 0.63)
        return <span key={i} style={{ opacity: k, transform: `translateY(${(1 - k) * 0.68}em)`, whiteSpace: 'pre' }}>{ch}</span>
      })}
    </div>
  )
}

interface TitleProps { t: number, start: number, end: number, eyebrow: string, title: string, x: number, y: number, size?: number, detail?: string }
export function Title({ t, start, end, eyebrow, title, x, y, size = 86, detail }: TitleProps) {
  if (t < start || t >= end)
    return null
  const local = t - start
  const enter = out(local, 0, 0.57)
  const leave = move(t, end - 0.46, end)
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: gate(t, start, end, 0.28), transform: `translateY(${-34 * leave}px)`, color: '#fff', textShadow: '0 3px 28px #02071455' }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', transform: `translateX(${-25 * (1 - enter)}px)`, color: '#88c8ff', fontSize: 33, fontWeight: 700, lineHeight: 1.2 }}>
        <div style={{ width: 43 * enter, height: 4, background: '#379eff', borderRadius: 8 }} />
        {eyebrow}
      </div>
      <div style={{ marginTop: 18, fontWeight: 900, fontSize: size, letterSpacing: '-0.045em' }}>
        {title.split('\n').map((line, i) => <Rise key={line} t={local - 0.12 * i} text={line} />)}
      </div>
      {detail && <div style={{ fontSize: 31, marginTop: 24, fontWeight: 500, letterSpacing: '0.03em', color: '#d2dfef', opacity: out(local, 0.32, 0.9), whiteSpace: 'nowrap' }}>{detail}</div>}
    </div>
  )
}

interface CursorProps { x: number, y: number, alpha: number, press: number, scale?: number }
export function Cursor({ x, y, alpha, press, scale = 1 }: CursorProps) {
  const click = Math.sin(Math.PI * linear(press, -0.085, 0.13))
  const ripple = out(press, 0, 0.48)
  if (!alpha)
    return null
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: alpha, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
      {press >= 0 && press < 0.48 && <div style={{ position: 'absolute', width: 128, height: 128, left: -64, top: -64, borderRadius: '50%', border: '3px solid #c8edff', background: '#369dff40', transform: `scale(${ripple})`, opacity: 1 - linear(press, 0, 0.44) }} />}
      <svg width="44" height="54" viewBox="0 0 44 54" style={{ position: 'absolute', left: -5, top: -5, filter: 'drop-shadow(0 2px 5px #000a)', transform: `scale(${1 - click * 0.23})`, transformOrigin: '5px 5px' }}>
        <path d="M5 5L8 43L18 33L25 48L33 44L25 29L39 28Z" fill="white" stroke="#101523" strokeWidth="2.8" strokeLinejoin="round" />
      </svg>
    </div>
  )
}
