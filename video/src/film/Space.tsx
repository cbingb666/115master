import React from 'react'
import { AbsoluteFill, Img, OffthreadVideo, Sequence, staticFile } from 'remotion'
import { Cursor, file, fill, gate, linear, mix, move, out, Plate, Rise, timecode, Title, ui, Wordmark } from './motion'

const photos = ['alpine', 'ocean', 'museum', 'iceland'].map(n => staticFile(`assets/photo-${n}.jpg`))
const tiles = ['planet3', 'planet6', 'tide', 'planet5', 'dawn', 'planet4'].map(n => file(`covers/${n}.jpg`)).concat(photos)

/** 开场沿视线后退。中央画面与周围独立的画幅一起向两侧分开，露出片库。 */
export function Opening({ t }: { t: number }) {
  const pull = move(t, 2.55, 3.51)
  const open = move(t, 3.26, 4.08)
  const scale = 1 - 0.73 * pull
  return (
    <AbsoluteFill style={{ perspective: 1500 }}>
      {Array.from({ length: 15 }, (_, i) => {
        const col = i % 5 - 2
        const row = Math.floor(i / 5) - 1
        const hero = i === 7
        if (!hero && t < 2.55)
          return null
        const side = col === 0 ? Math.sign(row) : Math.sign(col)
        const x = col * 2010 * scale + (hero ? 0 : side * open * 1150)
        const y = row * 1155 * scale - col * 134 * pull * scale + (hero ? -920 * open : row * open * 260)
        const z = -34 * Math.abs(col) * pull + open * 560
        const tilt = pull * (col * -3 + 2) - open * side * 40
        return (
          <div key={i} style={{ ...fill, borderRadius: pull * 54, overflow: 'hidden', opacity: 1 - open, transform: `translate3d(${x}px,${y}px,${z}px) rotateY(${tilt}deg) rotateZ(${pull * -5}deg) scale(${scale})`, background: '#040608', boxShadow: '0 0 0 3px #98bded28' }}>
            {hero
              ? <OffthreadVideo src={file('approach.mp4')} muted style={fill} />
              : <Img src={tiles[[3, 7, 9, 2, 4, 8, 1, 0, 0, 6, 2, 4, 5, 6, 1][i]]} style={{ ...fill, objectFit: 'cover' }} />}
          </div>
        )
      })}
      <div style={{ ...fill, opacity: 1 - linear(t, 2.35, 2.95), background: 'linear-gradient(90deg, #020611b8, #03081354 33%, transparent 65%)' }}>
        <div style={{ position: 'absolute', left: 102, top: 80, opacity: out(t, 0, 0.55) }}><Wordmark size={43} /></div>
        <div style={{ position: 'absolute', left: 110, top: 346, fontSize: 121, fontWeight: 900, letterSpacing: '-0.053em', transform: `translateX(${-130 * move(t, 2.3, 2.98)}px)` }}>
          <Rise t={t - 0.08} text="日出，" />
          <Rise t={t - 0.35} text="在第几秒？" />
        </div>
      </div>
    </AbsoluteFill>
  )
}

const rect = (i: number) => ({ left: 272 + (i % 4) * 252, top: 74 + Math.floor(i / 4) * 222.75 })

/** 截图使用 1280 × 790 的 CSS 坐标系。筛选时保留同一张封面在前后两屏的位置。 */
function Library({ t }: { t: number }) {
  const change = move(t, 6, 6.83)
  return (
    <>
      {change < 1 && (
        <>
          <Plate name="library" style={{ opacity: 1 - change }} />
          <div style={{ position: 'absolute', left: 270, top: 741, width: 250, height: 49, background: 'black' }} />
        </>
      )}
      {change > 0 && <Plate name="tag" style={{ opacity: change }} />}
      {t > 6 && t < 6.99 && (
        <>
          <div style={{ position: 'absolute', left: 265, top: 61, width: 1015, height: 729, background: 'black', opacity: gate(t, 6, 6.99, 0.14) }} />
          {[2, 3, 7, 9, 10, 11].map((from, i) => {
            const start = rect(from)
            const end = rect(i)
            const q = move(t - i * 0.025, 6, 6.8)
            return (
              <div key={from} style={{ position: 'absolute', left: mix(start.left, end.left, q), top: mix(start.top, end.top, q), width: 236, height: 216, overflow: 'hidden', transform: `scale(${1 - 0.085 * Math.sin(q * Math.PI)})` }}>
                <Img src={ui('tag')} style={{ position: 'absolute', top: -end.top, left: -end.left, width: 1280 }} />
              </div>
            )
          })}
        </>
      )}
    </>
  )
}

export function Space({ t }: { t: number }) {
  const enter = out(t, 3.25, 4.67)
  const zoom = move(t, 4.9, 5.84) - move(t, 6.12, 7.03)
  const focus = move(t, 7.05, 8.29)
  const run = move(t, 6.14, 7.24)
  const launch = move(t, 10.25, 11.06)
  const wide = mix(1.01, 1.32, run)
  const scale = mix(wide + zoom * 1.65, 3.65, focus)
  const cx = mix(1191 - 202 * run + 1110 * zoom, 627, focus)
  const cy = mix(540 - zoom * 312 + run * 14, 544, focus)
  const tilt = (1 - focus) * (-14 + 10 * run + zoom * 10 + (t - 4) * 1.2)
  const sweep = move(t, 5.16, 5.94)
  const choose = move(t, 6.73, 7.9)
  const cardX = mix(360, 104, sweep) + 530 * choose
  const cardY = mix(376, 535, sweep) - 191 * choose - 21 * Math.sin(choose * Math.PI)
  const w = mix(236 * scale, 1920, launch)
  const h = w * 9 / 16
  const x = mix(cx + 2 * scale, 960, launch)
  const y = mix(cy - 31.875 * scale, 540, launch)
  const pointer = move(t, 8, 8.48) - move(t, 9.58, 10.21)
  const cursorX = focus > 0.99 ? x - w * (0.032 + 0.284 * pointer) : cx + (cardX - 640) * scale
  const cursorY = focus > 0.99 ? y + h * (-0.12 + 0.57 * pointer) : cy + (cardY - 395) * scale
  return (
    <AbsoluteFill>
      <div style={{ ...fill, background: 'radial-gradient(ellipse at 85% 12%,#155bb6 0%,#0b2854 25%,#080f22 54%,#03050c 90%)' }} />
      <div style={{ perspective: 1980, ...fill }}>
        <div style={{ position: 'absolute', left: cx - 640, top: cy - 395, height: 790, width: 1280, overflow: 'hidden', borderRadius: 24, background: '#000', boxShadow: '0 50px 100px #0008,0 0 0 1.5px #badbff60,0 0 0 7px #0c101b', transform: `translateZ(${-930 * (1 - enter)}px) rotateY(${tilt}deg) rotateX(${(1 - run) * 3}deg) rotateZ(${(run - 1) * 1.7}deg) scale(${scale})`, opacity: 1 - launch }}>
          <Library t={t} />
          <div style={{ ...fill, background: 'radial-gradient(ellipse at 8% 67%,transparent 8%,#000b 37%)', opacity: zoom }} />
          <div style={{ ...fill, background: '#040713', opacity: focus * 0.89 }} />
          {focus > 0 && (
            <div style={{ position: 'absolute', ...rect(5), overflow: 'hidden', height: 218, width: 236, opacity: focus }}>
              <Plate name="tag" style={{ top: -296.75, left: -524, width: 1280, height: 790 }} />
            </div>
          )}
        </div>
      </div>
      <Title t={t} start={3.66} end={6.61} x={96} y={382} eyebrow="Space" title={'按标签\n找影片'} size={98} />
      {t >= 7.95 && (
        <div style={{ position: 'absolute', width: w, height: h, left: x - w / 2, top: y - h / 2, overflow: 'hidden', opacity: linear(t, 7.95, 8.33), borderRadius: 16 * (1 - launch), boxShadow: '0 0 0 1px #def2ff33' }}>
          <Sequence from={477} layout="none">
            <OffthreadVideo src={file('orbit.mp4')} muted style={fill} playbackRate={0.9} />
          </Sequence>
          <div style={{ ...fill, opacity: 1 - linear(t, 10.22, 10.65), background: 'linear-gradient(0deg,#0009,transparent 24%)' }}>
            <Img src={ui('mute')} style={{ position: 'absolute', width: 80, height: 80, top: 28, right: 28, borderRadius: '50%' }} />
            <div style={{ position: 'absolute', bottom: 29, right: 28, padding: '5px 18px', background: '#1e1e20ef', borderRadius: 40, fontSize: 35, fontVariantNumeric: 'tabular-nums' }}>{t < 8.5 ? '06:30' : timecode(318 - Math.floor(t - 8.5))}</div>
            <div style={{ position: 'absolute', bottom: 19 * (1 - move(t, 9.55, 10.05)), width: '100%', height: 9, background: '#ffffff42', borderRadius: 9 }}>
              <div style={{ width: `${(t < 8.5 ? pointer : 1) * 18.46}%`, height: '100%', background: 'white', borderRadius: 9 }} />
            </div>
          </div>
        </div>
      )}
      <Title t={t} start={7.55} end={10.61} x={1212} y={424} eyebrow="Space" title="悬停快览" detail="选好进度，接着看" />
      <Cursor x={cursorX} y={cursorY} press={t < 7 ? t - 6 : t < 9.6 ? t - 8.5 : t - 10.25} alpha={gate(t, 5.2, 10.63, 0.27)} scale={1.12} />
    </AbsoluteFill>
  )
}
