import cues from './cues.json'

/**
 * 30 秒短片统一时间轴 — 100% 直接读取 cues.json，与 generate-audio.mjs 零毫秒误差对齐。
 */
export /** 30 */
const FPS = cues.fps
export const WIDTH = 1920
export const HEIGHT = 1080
export /** 900 */
const TOTAL_FRAMES = cues.totalFrames
export /** 120 */
const BPM = cues.bpm
export const EVENTS = cues.events

export const ACTS = {
  act1: { from: cues.acts.act1.from, durationInFrames: cues.acts.act1.duration },
  act2: { from: cues.acts.act2.from, durationInFrames: cues.acts.act2.duration },
  act3: { from: cues.acts.act3.from, durationInFrames: cues.acts.act3.duration },
  act4: { from: cues.acts.act4.from, durationInFrames: cues.acts.act4.duration },
  act5: { from: cues.acts.act5.from, durationInFrames: cues.acts.act5.duration },
  act6: { from: cues.acts.act6.from, durationInFrames: cues.acts.act6.duration },
} as const
