// 34 秒原创配乐。每小节两秒，点击、转场和小节共用同一条时间轴。
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const rate = 48000
const length = rate * 34
const left = new Float32Array(length)
const right = new Float32Array(length)
const tau = 2 * Math.PI
const hz = midi => 440 * 2 ** ((midi - 69) / 12)
const { exp, sin, tanh } = Math
let seed = 115
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2147483648 - 1
}

function sound(start, duration, gain, generate, pan = 0) {
  const offset = Math.round(start * rate)
  const l = gain * Math.sqrt(1 - pan)
  const r = gain * Math.sqrt(1 + pan)
  const count = Math.min(Math.floor(duration * rate), length - offset)
  for (let i = 0; i < count; i++) {
    const t = i / rate
    const v = generate(t) * Math.min(1, (count - i) / 400, i / 42)
    left[offset + i] += v * l
    right[offset + i] += v * r
  }
}

function pad(start, chord, level) {
  for (const [i, midi] of chord.entries()) {
    const w = tau * hz(midi)
    for (const dir of [-1, 1]) {
      const phase = noise() * Math.PI
      sound(start, 3.85, level, (t) => {
        const a = t * (w + dir * (i + 1) * 0.63) + phase + 0.18 * sin(t * 4)
        const env = (1 - exp(-t * 4)) * Math.min(1, exp((1.65 - t) * 2.5))
        return env * (sin(a) + 0.26 * sin(2 * a) + 0.11 * sin(3 * a) + 0.06 * sin(4 * a))
      }, dir * 0.64)
    }
  }
}

function key(start, midi, level, pan, sustain = 1) {
  const w = tau * hz(midi)
  for (const [i, weight] of [1, 0.28, 0.14, 0.08, 0.045].entries()) {
    sound(start + 0.375 * i, 2.5, level * weight, (t) => {
      const a = w * t
      const attack = 1 - exp(-t * 240)
      const bell = sin(a + 1.6 * sin(2 * a) * exp(-t * 32)) + 0.44 * sin(1.002 * a) + 0.18 * sin(a * 2.001) + 0.08 * sin(4.009 * a) * exp(-t * 7)
      return attack * bell * exp(-t * 4 / sustain)
    }, i ? (i % 2 ? -0.65 : 0.65) : pan)
  }
}

function bass(start, midi, duration, level) {
  const w = tau * hz(midi)
  sound(start, duration, level, t => (1 - exp(-45 * t)) * exp(-1.55 * t) * (sin(t * w) + 0.34 * sin(2 * t * w) + 0.13 * sin(t * w * 3) + 0.18 * sin(t * w * 4) * exp(-6 * t)))
}

function kick(start, level) {
  sound(start, 0.48, level, t => sin(tau * (46 * t + 2.7 * (1 - exp(-52 * t)))) * exp(-10.2 * t) + 0.17 * noise() * exp(-340 * t))
}

function tick(start, level, duration, pan) {
  let previous = 0
  sound(start, duration, level, (t) => {
    const n = noise()
    const h = n - previous
    previous = n
    return h * exp(-6 * t / duration)
  }, pan)
}

function tap(start, pan) {
  tick(start, 0.11, 0.04, pan)
  sound(start, 0.075, 0.12, t => (sin(t * tau * 912) + sin(t * tau * 1334) + 0.6 * sin(t * tau * 365)) * exp(-109 * t), pan)
}

function rush(hit, duration, gain) {
  for (const dir of [-1, 1]) {
    let low = 0
    let broad = 0
    sound(hit - duration, duration + 0.72, gain, (t) => {
      const x = t - duration
      const env = exp(-Math.abs(x) * (x > 0 ? 7 : 3 / duration))
      const n = noise()
      low += (n - low) * (0.007 + 0.04 * env)
      broad += (n - broad) * (0.033 + 0.29 * env)
      return (broad - low) * env * (1 + dir * sin(7 * x) * 0.6)
    }, dir * 0.79)
  }
}

function impact(start, level) {
  sound(start, 2.5, level, t => sin(tau * (36.71 * t + 1.35 * (1 - exp(-21 * t)))) * exp(-2.3 * t))
  rush(start, 0.28, 0.093)
}

const harmony = [
  [35, 47, 54, 62, 66, 73],
  [31, 47, 55, 62, 69, 71],
  [38, 45, 54, 61, 64, 69],
  [33, 45, 52, 59, 64, 73],
]
const changes = [0, 1, 0, 1, 2, 3, 0, 1, 3, 3, 2, 3, 0, 1, 2, 3, 2]
for (const [bar, index] of changes.entries()) {
  const start = bar * 2
  const [root, ...chord] = harmony[index]
  const groove = (bar >= 2 && bar <= 8) || (bar >= 11 && bar <= 14)
  pad(start, chord, bar === 10 ? 0.029 : 0.021)
  if (groove) {
    for (const step of [0, 0.75, 1, 1.625])
      kick(start + step, step % 1 ? 0.24 : 0.4)
    for (const step of [0.05, 0.625, 1.05, 1.5])
      bass(start + step, root + (step === 1.5 ? 12 : 0), step % 1 < 0.1 ? 0.48 : 0.26, 0.22)
    for (const step of [0.5, 1.5]) {
      let filter = 0
      sound(start + step, 0.32, 0.15, (t) => {
        filter += 0.35 * (noise() - filter)
        return (filter + 0.30 * sin(tau * 187 * t) * exp(-45 * t)) * exp(-19 * t)
      })
      tick(start + step + 0.012, 0.045, 0.092, 0.25)
    }
    for (let i = 0; i < 16; i++) {
      if (i % 2 && i % 7)
        continue
      tick(start + i * 0.125, i % 4 === 2 ? 0.039 : 0.018, i % 4 === 2 ? 0.112 : 0.05, noise() * 0.62)
    }
    for (const [i, note] of [1, 3, 2, 4, 1, 3, 4, 2].entries()) {
      if (i === 0 || i === 5 || (bar === 8 && i > 4))
        continue
      key(start + i * 0.25, chord[note], i % 2 ? 0.048 : 0.032, noise() * 0.44, 0.55)
    }
  }
  else if (bar !== 9) {
    bass(start, root, 1.94, 0.25)
  }
}
for (const [time, note] of [
  [0.02, 78],
  [0.75, 76],
  [1.5, 73],
  [2.5, 71],
  [3.25, 74],
  [4, 78],
  [5.5, 76],
  [6, 74],
  [7.25, 69],
  [8, 73],
  [9.5, 76],
  [10.5, 76],
  [11, 81],
  [12, 83],
  [13.5, 81],
  [14.25, 78],
  [15, 74],
  [16, 76],
  [17.25, 73],
  [19, 69],
  [20, 78],
  [20.75, 81],
  [21.5, 85],
  [22, 83],
  [23, 81],
  [23.75, 76],
  [24, 78],
  [25.5, 76],
  [26.25, 74],
  [27, 71],
  [28, 73],
  [28.5, 74],
  [29.25, 78],
  [30, 76],
  [30.75, 73],
  [31.5, 74],
  [31.75, 81],
  [32, 86],
])
  key(time, note, time === 20 ? 0.102 : 0.072, 0.05, 1.95)

for (const [at, duration, level] of [[3.75, 1.02, 0.18], [6.38, 0.38, 0.11], [8, 0.65, 0.14], [11, 0.88, 0.19], [15.5, 0.52, 0.12], [19, 0.78, 0.11], [20.5, 1.1, 0.18], [23, 0.44, 0.115], [26.5, 0.71, 0.09], [28.5, 0.83, 0.21], [31.5, 0.97, 0.16]])
  rush(at, duration, level)
for (const [at, pan] of [[6, -0.48], [8.5, -0.15], [10.25, -0.14], [16.5, 0.57], [17, 0.38], [17.18, 0.38], [19, 0.68], [24.25, 0.46], [26.5, 0.51]])
  tap(at, pan)
for (const at of [0.03, 4, 11, 19, 20.5, 28.5, 31.5])
  impact(at, at === 19 ? 0.18 : 0.34)

const wav = Buffer.alloc(44 + length * 4)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(2, 22)
wav.writeUInt32LE(rate, 24)
wav.writeUInt32LE(rate * 4, 28)
wav.writeUInt16LE(4, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(length * 4, 40)
for (let i = 0; i < length; i++) {
  const fade = Math.min(1, (length - 1 - i) / rate / 1.25)
  wav.writeInt16LE(Math.round(29800 * tanh(left[i] * 1.8) * fade), 44 + i * 4)
  wav.writeInt16LE(Math.round(29800 * tanh(right[i] * 1.8) * fade), 46 + i * 4)
}
const audioDir = resolve(import.meta.dirname, '../public/audio')
mkdirSync(audioDir, { recursive: true })
writeFileSync(resolve(audioDir, 'chasing-light.wav'), wav)
