/**
 * 100% 由 src/cues.json 单源事件表驱动的 120 BPM 帧级精准强卡点音轨生成器。
 * 每个画面切换点 (frame) 与音频重击 (frame / 30) 共享同一份 JSON，误差 = 0.000ms！
 */
import { Buffer } from 'node:buffer'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

const cues = JSON.parse(readFileSync(resolve(process.cwd(), 'src/cues.json'), 'utf8'))

const SAMPLE_RATE = 44100
/** 30 */
const FPS = cues.fps
const TOTAL_FRAMES = cues.totalFrames /** 900 */
const DURATION_SEC = TOTAL_FRAMES / FPS /** 30.0s */
const TOTAL_SAMPLES = Math.floor(SAMPLE_RATE * DURATION_SEC)
/** 0.500s = 15 frames */
const BEAT = 60 / cues.bpm

const outL = new Float32Array(TOTAL_SAMPLES)
const outR = new Float32Array(TOTAL_SAMPLES)

let seed = 12011588
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return (seed / 0xFFFFFFFF) * 2 - 1
}

function add(idx, l, r = l) {
  if (idx >= 0 && idx < TOTAL_SAMPLES) {
    outL[idx] += l
    outR[idx] += r
  }
}

function midiToFreq(midi) {
  return 440 * 2 ** ((midi - 69) / 12)
}

/** 1. 强力干脆 Stomp-Kick */
function addStomp(startSec, amp = 0.88, deep = false) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const dur = deep ? 0.34 : 0.17
  const len = Math.floor(dur * SAMPLE_RATE)
  let phase = 0
  let lp = 0
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE
    const freq = (deep ? 44 : 54) + 175 * Math.exp(-t * 55)
    phase += (2 * Math.PI * freq) / SAMPLE_RATE
    const env = Math.min(1, t / 0.0012) * Math.exp(-t * (deep ? 10 : 21))
    const n = rand()
    lp = lp * 0.62 + n * 0.38
    const thump = lp * Math.exp(-t * 70) * 0.5
    const click = Math.sin(2 * Math.PI * 2500 * t) * Math.exp(-t * 280) * 0.42
    const sig = (Math.tanh(Math.sin(phase) * 1.55) * 0.92 + thump + click) * env * amp
    add(start + i, sig, sig)
  }
}

/** 2. 爆裂脆拍手 Clap */
function addClap(startSec, amp = 0.56) {
  const layers = [
    { off: 0.0, pan: -0.4, decay: 72, g: 0.55 },
    { off: 0.007, pan: 0.4, decay: 66, g: 0.55 },
    { off: 0.015, pan: 0.0, decay: 28, g: 1.0 },
  ]
  for (const ly of layers) {
    const start = Math.floor((startSec + ly.off) * SAMPLE_RATE)
    const len = Math.floor(0.13 * SAMPLE_RATE)
    let prev = 0
    let bp = 0
    const lG = Math.cos(((ly.pan + 1) * Math.PI) / 4)
    const rG = Math.sin(((ly.pan + 1) * Math.PI) / 4)
    for (let i = 0; i < len; i++) {
      const t = i / SAMPLE_RATE
      const n = rand()
      const hp = n - prev * 0.82
      prev = n
      bp = bp * 0.38 + hp * 0.62
      const sig = bp * Math.exp(-t * ly.decay) * amp * ly.g
      add(start + i, sig * lG, sig * rG)
    }
  }
}

/** 3. 极脆响指 / Rimshot Snap */
function addSnap(startSec, amp = 0.54, pitch = 1.0) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const len = Math.floor(0.055 * SAMPLE_RATE)
  let prev = 0
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE
    const f = 2050 * pitch * Math.exp(-t * 34)
    const body = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 76)
    const n = rand()
    const hp = n - prev
    prev = n
    const crack = hp * Math.exp(-t * 155) * 0.48
    const sig = (body * 0.85 + crack) * amp
    add(start + i, sig, sig)
  }
}

/** 4. 紧凑闭镲 Tick */
function addTick(startSec, amp = 0.14, pan = 0) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const len = Math.floor(0.028 * SAMPLE_RATE)
  let p1 = 0
  let p2 = 0
  const lG = Math.cos(((pan + 1) * Math.PI) / 4)
  const rG = Math.sin(((pan + 1) * Math.PI) / 4)
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE
    const n = rand()
    const hp = n - 1.6 * p1 + 0.65 * p2
    p2 = p1
    p1 = n
    const sig = hp * Math.exp(-t * 120) * amp
    add(start + i, sig * lG, sig * rG)
  }
}

/** 5. 断奏短贝斯 Stab */
function addBassStab(startSec, durSec, midi, amp = 0.42) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const len = Math.floor(durSec * SAMPLE_RATE)
  const freq = midiToFreq(midi)
  let lp = 0
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE
    const env = Math.min(1, t / 0.003) * Math.exp(-t * 13) * Math.min(1, (durSec - t) / 0.014)
    const saw = ((t * freq) % 1) * 2 - 1
    const sub = Math.sin(2 * Math.PI * freq * t)
    const cut = 0.15 + 0.52 * Math.exp(-t * 30)
    lp = lp + cut * (saw - lp)
    const sig = Math.tanh((lp * 0.7 + sub * 0.68) * 1.35) * env * amp
    add(start + i, sig, sig)
  }
}

/** 6. 极短穿屏放大气爆 Whip-Rise（精确指向下一个卡点！） */
function addWhipRise(startSec, durSec = 0.48, amp = 0.36) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const len = Math.floor(durSec * SAMPLE_RATE)
  let lp = 0
  for (let i = 0; i < len; i++) {
    const p = i / len
    const env = p ** 1.8 * (1 - Math.max(0, (p - 0.94) / 0.06))
    const cut = 0.04 + 0.62 * p ** 1.6
    const n = rand()
    lp = lp + cut * (n - lp)
    add(start + i, lp * env * amp, lp * env * amp)
  }
}

/** 7. 终章清澈金属单音共振 */
function addFinalePing(startSec, amp = 0.3) {
  const start = Math.floor(startSec * SAMPLE_RATE)
  const len = Math.floor(3.4 * SAMPLE_RATE)
  const freqs = [523.25, 659.25, 783.99, 1046.5]
  for (let fIdx = 0; fIdx < freqs.length; fIdx++) {
    const f = freqs[fIdx]
    const pan = (fIdx - 1.5) * 0.35
    const lG = Math.cos(((pan + 1) * Math.PI) / 4)
    const rG = Math.sin(((pan + 1) * Math.PI) / 4)
    for (let i = 0; i < len; i++) {
      const t = i / SAMPLE_RATE
      const env = Math.min(1, t / 0.004) * Math.exp(-t * (1.2 + fIdx * 0.18))
      const sig = Math.sin(2 * Math.PI * f * t) * env * amp * (fIdx === 0 ? 0.5 : 0.26)
      add(start + i, sig * lG, sig * rG)
    }
  }
}

// ================================================================
// 第一层：干净克制的 120 BPM 主脉冲底鼓骨架 (Frame 90..720 = Beat 6..48)
// 保持极简透明，绝不抢戏，让所有 Cue Hit 清晰锐利！
/** ================================================================ */
const bassRoots = [36, 36, 41, 43, 45, 45, 43, 41]
for (let beat = 6; beat < 48; beat++) {
  const t = beat * BEAT
  const bar = Math.floor((beat - 6) / 4)
  const inBar = (beat - 6) % 4
  const root = bassRoots[bar % bassRoots.length]

  if (inBar === 0) {
    addStomp(t, 0.68, false)
    addBassStab(t, 0.2, root, 0.32)
    addTick(t + BEAT * 0.5, 0.14, -0.3)
  }
  else if (inBar === 1) {
    addClap(t, 0.44)
    addTick(t + BEAT * 0.5, 0.16, 0.3)
  }
  else if (inBar === 2) {
    addStomp(t, 0.65, false)
    addStomp(t + BEAT * 0.5, 0.58, false)
    addBassStab(t + BEAT * 0.5, 0.18, root + 12, 0.26)
  }
  else {
    addClap(t, 0.46)
    addTick(t + BEAT * 0.5, 0.16, -0.25)
    addTick(t + BEAT * 0.75, 0.18, 0.25)
  }
}

// ================================================================
// 第二层：100% 精确按 cues.json 每个画面事件帧 (frame / 30) 打下专属卡点重击！
/** ================================================================ */
const bassNotesForHits = [36, 41, 43, 45, 48, 43, 41, 36]
cues.hits.forEach((hit, idx) => {
  const t = hit.frame / FPS
  const note = bassNotesForHits[idx % bassNotesForHits.length]

  switch (hit.kind) {
    case 'drop':
      // 在重击前 0.18s 加极短吸入，落地瞬间超重低频砸下
      if (t > 0.2)
        addWhipRise(t - 0.18, 0.18, 0.28)
      addStomp(t, 0.96, true)
      addBassStab(t, 0.28, 36, 0.44)
      break
    case 'whip_rise':
      // 对应「115网盘还能这么用？」放大穿屏 (frame 30 -> 45)
      addSnap(t, 0.55, 1.0)
      addWhipRise(t, 0.48, 0.4)
      break
    case 'clap_stomp':
      addStomp(t, 0.84, false)
      addClap(t, 0.64)
      addBassStab(t, 0.2, note, 0.36)
      break
    case 'stomp_bass':
      addStomp(t, 0.88, false)
      addBassStab(t, 0.2, note, 0.4)
      break
    case 'clap_snap':
      addClap(t, 0.6)
      addSnap(t, 0.62, 1.05 + (idx % 4) * 0.05)
      break
    case 'finale':
      if (t > 0.2)
        addWhipRise(t - 0.18, 0.18, 0.38)
      addStomp(t, 1.0, true)
      addClap(t, 0.5)
      addBassStab(t, 0.45, 36, 0.48)
      addFinalePing(t + 0.015, 0.36)
      break
  }
})

/** 总线软限幅与干净收尾淡出 */
const fadeOutSamples = Math.floor(0.45 * SAMPLE_RATE)
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  let gain = 1.0
  if (i > TOTAL_SAMPLES - fadeOutSamples) {
    gain = (TOTAL_SAMPLES - i) / fadeOutSamples
  }
  outL[i] = Math.tanh(outL[i] * 0.92) * 0.95 * gain
  outR[i] = Math.tanh(outR[i] * 0.92) * 0.95 * gain
}

function writeWav(filePath, lData, rData, sampleRate) {
  const numChannels = 2
  const bitsPerSample = 16
  const blockAlign = (numChannels * bitsPerSample) / 8
  const byteRate = sampleRate * blockAlign
  const dataSize = lData.length * blockAlign
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(numChannels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(byteRate, 28)
  buffer.writeUInt16LE(blockAlign, 32)
  buffer.writeUInt16LE(bitsPerSample, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  let offset = 44
  for (let i = 0; i < lData.length; i++) {
    const l = Math.max(-1, Math.min(1, lData[i]))
    const r = Math.max(-1, Math.min(1, rData[i]))
    buffer.writeInt16LE(Math.round(l * 32767), offset)
    buffer.writeInt16LE(Math.round(r * 32767), offset + 2)
    offset += 4
  }
  writeFileSync(filePath, buffer)
}

const outPath = resolve(process.cwd(), 'public/audio/soundtrack.wav')
writeWav(outPath, outL, outR, SAMPLE_RATE)
console.log(`Generated frame-locked (${cues.hits.length} cues) 120 BPM soundtrack -> ${outPath}`)
