import React from 'react'
import { AbsoluteFill, OffthreadVideo, Sequence } from 'remotion'
import { Cursor, file, fill, gate, linear, mix, move, out, Plate, timecode, Title } from './motion'

function Transport({ t }: { t: number }) {
  const visible = gate(t, 11, 15.42, 0.46)
  const clock = 72 + t - 8.5
  const pulse = Math.sin(Math.PI * linear(t, 11.69, 13.5))
  return (
    <AbsoluteFill style={{ opacity: visible, background: 'linear-gradient(0deg,#000a,transparent 19%,transparent 81%,#0005)' }}>
      <Plate name="player" />
      <div style={{ position: 'absolute', left: 337, top: 976, width: 217, height: 61, fontSize: 21, lineHeight: '61px', textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
        {`${timecode(clock)} / 06:30`}
      </div>
      <div style={{ position: 'absolute', top: 920, left: 36, right: 36, height: 13, background: '#888a9a50', borderRadius: 9, overflow: 'hidden' }}>
        <div style={{ height: '100%', background: '#fff', width: `${(clock / 390) * 100}%` }} />
      </div>
      <div style={{ position: 'absolute', left: 1516, top: 967, width: 138, height: 79, borderRadius: 80, boxShadow: '0 0 0 3px #73beff,0 0 40px #268affbd', opacity: pulse }} />
    </AbsoluteFill>
  )
}

function ScreenText({ t }: { t: number }) {
  const start = t >= 19 ? 19 : 15.4
  const dissolve = gate(t, start, start === 19 ? 22.98 : 19, 0.19)
  const expand = move(t, 19.74, 20.67)
  return (
    <div style={{ position: 'absolute', opacity: dissolve, left: 0, width: mix(1080, 1920, expand), textAlign: 'center', bottom: 101, fontSize: 49, fontWeight: 500, WebkitTextStroke: '5px #000b', paintOrder: 'stroke fill', textShadow: '0 3px 7px #000a' }}>
      {t < 19 ? '我们正在穿过星环。' : '是日出。我们赶上了。'}
    </div>
  )
}

function Dialogue({ t }: { t: number }) {
  const enter = out(t, 15.08, 15.88)
  const exit = move(t, 19.72, 20.65)
  const focus = move(t, 16.67, 17.67)
  const slide = move(t, 17.48, 18.44)
  const target = move(t, 17.42, 18.76)
  const scale = 1.63 + 0.52 * focus
  const x = 1060 + (1 - enter + exit) * 1090 - focus * 276
  const y = 42 - focus * 131 - slide * 327
  const pop = move(t, 17.63, 18.35) - move(t, 19.48, 19.94)
  const plate = t < 16.5 ? 'sub' : t < 17.14 ? 'query' : t < 18.26 ? 'found' : t < 19 ? 'search' : 'seek'
  const cx = mix(228, 381, move(t, 15.7, 16.45)) + 98 * target
  const cy = mix(313, 117, move(t, 15.7, 16.45)) + 379 * move(t, 17.18, 18.61)
  return (
    <>
      <div style={{ position: 'absolute', left: x, top: y, width: 512 * scale, height: 720 * scale, borderRadius: 26, boxShadow: '-26px 16px 75px #0007,0 0 0 1px #ffffff2b' }}>
        <Plate name={plate} />
        {pop > 0 && (
          <>
            <div style={{ ...fill, background: '#020511', opacity: pop * 0.54 }} />
            <div style={{ position: 'absolute', top: 461 * scale, left: 0, width: '100%', height: 70 * scale, borderRadius: 15 * pop, overflow: 'hidden', boxShadow: `0 26px 62px #0007,0 0 0 2px rgba(107,185,255,${0.64 * pop})`, transform: `translateX(${-80 * pop}px) scale(${1 + pop * 0.11})` }}>
              <Plate name={plate} style={{ top: -461 * scale, height: 720 * scale }} />
            </div>
          </>
        )}
        {t >= 16.5 && t < 17.14 && <div style={{ position: 'absolute', top: 153 * scale, left: 47 * scale, height: 18 * scale, width: 2 * scale, background: '#51abff' }} />}
      </div>
      <Cursor x={x + cx * scale + pop * ((cx - 256) * scale * 0.11 - 80)} y={y + cy * scale} press={t < 17 ? t - 16.5 : t - 19} alpha={gate(t, 15.54, 19.51)} scale={1.04} />
      <div style={{ ...fill, background: 'radial-gradient(ellipse 700px 382px at 285px 189px,#030714df,transparent)', opacity: gate(t, 15.15, 19.1, 0.34) }} />
      <Title t={t} start={15.36} end={18.97} x={92} y={119} eyebrow="字幕时间轴" title="搜台词，直达片段" size={69} />
      <Title t={t} start={19} end={20.56} x={98} y={139} eyebrow="逐光.mp4" title="04:36" size={115} />
    </>
  )
}

function Color({ t, amount }: { t: number, amount: number }) {
  const enter = out(t, 22.68, 23.55)
  const exit = move(t, 26.76, 27.72)
  const s = 2.14
  const x = 788 + (1 - enter + exit) * 1210
  const y = 46 - 58 * linear(t, 22.68, 27.7)
  const thumb = 245 - 144 * amount
  const drag = move(t, 23.33, 24.24)
  return (
    <>
      <div style={{ position: 'absolute', left: x, top: y, transformOrigin: '0 0', transform: `scale(${s})`, width: 512, height: 720, boxShadow: '0 12px 54px #0009', borderRadius: 17 }}>
        <Plate name={amount > 0 ? 'mono' : 'color'} />
        {amount > 0 && amount < 1 && (
          <div style={{ position: 'absolute', top: 221, left: 85, height: 44, width: 362, background: '#2b2b2d' }}>
            <div style={{ position: 'absolute', top: 19.5, left: 10, height: 6, width: 300, borderRadius: 20, background: '#203c55' }}>
              <div style={{ height: '100%', width: thumb - 95, background: '#008aff', borderRadius: 16 }} />
              <div style={{ position: 'absolute', top: -3, left: thumb - 101, width: 12, height: 12, borderRadius: 20, background: 'white', boxShadow: '0 0 0 1px #1113' }} />
            </div>
            <div style={{ position: 'absolute', top: 12, left: 328, width: 46, textAlign: 'center', color: '#c5c5c7', fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{Math.round(-100 * amount)}</div>
          </div>
        )}
      </div>
      <div style={{ ...fill, background: 'radial-gradient(ellipse 610px 395px at 220px 834px,#030713e3,transparent)', opacity: gate(t, 22.86, 27.5, 0.39) }} />
      <Title t={t} start={22.93} end={27.39} x={90} y={716} eyebrow="XPlayer" title="实时调色" detail="拖动滑杆，调整饱和度" />
      <Cursor x={x + (thumb - (1 - drag) * 144) * s} y={y + (244 + 70 * (1 - drag)) * s} alpha={gate(t, 23.3, 26.98)} press={t < 25 ? t - 24.25 : t - 26.5} />
    </>
  )
}

export function Player({ t }: { t: number }) {
  const isDawn = t >= 19
  const dialogue = move(t, 15, 15.96) - move(t, 19.72, 20.64)
  const color = move(t, 22.68, 23.56) - move(t, 26.76, 27.72)
  const amount = move(t, 24.25, 25.06) - move(t, 25.67, 26.5)
  const left = mix(0, isDawn ? -516 : -604, dialogue) - color * 642
  const scale = 1 + dialogue * 0.06 + color * 0.11
  const glow = 1 - linear(t, 19, 19.42)
  return (
    <AbsoluteFill>
      <svg width="0" height="0">
        <filter id="desaturate" colorInterpolationFilters="linearRGB">
          <feColorMatrix type="saturate" values={String(1 - amount)} />
        </filter>
      </svg>
      <div style={{ ...fill, transform: `translateX(${left}px) scale(${scale})`, filter: amount ? 'url(#desaturate)' : undefined }}>
        {isDawn
          ? <Sequence from={1140} layout="none"><OffthreadVideo src={file('dawn.mp4')} style={fill} muted /></Sequence>
          : <Sequence from={477} layout="none"><OffthreadVideo src={file('orbit.mp4')} style={fill} muted playbackRate={0.9} /></Sequence>}
      </div>
      <div style={{ ...fill, background: 'linear-gradient(90deg,#020917e6,#02091783 24%,transparent 48%)', opacity: gate(t, 11.06, 15.44, 0.42) }} />
      <Title t={t} start={11.23} end={15.15} x={97} y={327} eyebrow="XPlayer" title={'Ultra\n原画播放'} size={107} detail="MP4　MKV　MOV　AVI" />
      {t < 15.5 && <Transport t={t} />}
      {t > 15 && t < 23 && <ScreenText t={t} />}
      {t >= 15.08 && t < 20.67 && <Dialogue t={t} />}
      {isDawn && glow > 0 && <div style={{ ...fill, background: 'radial-gradient(ellipse at 44% 55%,#fffbe6bd,#f5b5761f 70%)', opacity: glow }} />}
      {t >= 22.68 && t < 27.75 && <Color t={t} amount={amount} />}
    </AbsoluteFill>
  )
}
