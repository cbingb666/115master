import cues from './cues.json'

/**
 * 32 秒成片的时间轴，对应音轨在 120 BPM 下的 16 个小节。
 */
export /** 30 */
const FPS = cues.fps
export const WIDTH = 1920
export const HEIGHT = 1080
export /** 960 */
const TOTAL_FRAMES = cues.totalFrames
export /** 120 */
const BPM = cues.bpm
export const EVENTS = cues.events

export const CHAPTERS = {
  ch1: { from: cues.chapters.ch1.from, durationInFrames: cues.chapters.ch1.duration },
  ch2: { from: cues.chapters.ch2.from, durationInFrames: cues.chapters.ch2.duration },
  ch3: { from: cues.chapters.ch3.from, durationInFrames: cues.chapters.ch3.duration },
  ch4: { from: cues.chapters.ch4.from, durationInFrames: cues.chapters.ch4.duration },
} as const
