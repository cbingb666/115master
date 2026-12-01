export const sampleRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]

export interface AACFrame {
  pts: number
  dts: number
  sampleCount: number
  audioObjectType: number
  channelCount: number
  sampleRate: number
  samplingFrequencyIndex: number
  sampleSize: number
  data: Uint8Array
}

export type AACFrameVector = AACFrame[] & {
  type?: string
  trackId?: number
  byteLength?: number
  firstDTS?: number
  firstPTS?: number
  duration?: number
}

export function audioConfig(frame: AACFrame) {
  const { samplingFrequencyIndex: index, channelCount, audioObjectType } = frame
  const ua = globalThis.navigator?.userAgent ?? ''
  const useSbr = /firefox/i.test(ua) ? index >= 6 : !/android/i.test(ua) && (index >= 6 || channelCount !== 1)
  const objectType = useSbr ? 5 : 2
  const config = [(objectType << 3) | (index >> 1), ((index & 1) << 7) | (channelCount << 3)]
  if (useSbr) {
    const extension = index >= 6 ? index - 3 : index
    config[1] |= extension >> 1
    config.push(((extension & 1) << 7) | 8, 0)
  }
  return { config, codec: `mp4a.40.${objectType}`, realCodec: `mp4a.40.${audioObjectType}` }
}

export class AdtsStream {
  private frames: AACFrameVector = []
  private tail?: { bytes: Uint8Array, pts: number, dts: number }

  push(bytes: Uint8Array, pts: number, dts: number) {
    const tail = this.tail
    let boundary = 0
    let basePts = pts
    let baseDts = dts
    let frameIndex = 0
    let frameDuration = 0
    if (tail) {
      boundary = tail.bytes.length
      const joined = new Uint8Array(boundary + bytes.length)
      joined.set(tail.bytes)
      joined.set(bytes, boundary)
      bytes = joined
      basePts = tail.pts
      baseDts = tail.dts
      this.tail = undefined
    }
    let offset = 0
    while (offset < bytes.length) {
      offset = bytes.indexOf(0xFF, offset)
      if (offset < 0)
        break
      if (offset + 1 < bytes.length && (bytes[offset + 1] & 0xF6) !== 0xF0) {
        offset++
        continue
      }
      if (offset + 7 > bytes.length)
        break
      const info = bytes[offset + 2]
      const samplingFrequencyIndex = (info >> 2) & 15
      const sampleRate = sampleRates[samplingFrequencyIndex]
      const headerSize = bytes[offset + 1] & 1 ? 7 : 9
      const length = ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >> 5)
      if (!sampleRate || length < headerSize) {
        offset++
        continue
      }
      if (offset + length > bytes.length)
        break
      const sampleCount = ((bytes[offset + 6] & 3) + 1) * 1024
      const duration = sampleCount * 90000 / sampleRate
      if (duration !== frameDuration) {
        basePts += frameIndex * frameDuration
        baseDts += frameIndex * frameDuration
        frameIndex = 0
        frameDuration = duration
      }
      const elapsed = frameIndex * frameDuration
      this.frames.push({
        pts: basePts + elapsed,
        dts: baseDts + elapsed,
        channelCount: ((info & 1) << 2) | (bytes[offset + 3] >> 6),
        audioObjectType: (info >> 6) + 1,
        samplingFrequencyIndex,
        sampleRate,
        sampleCount,
        sampleSize: 16,
        data: bytes.subarray(offset + headerSize, offset + length),
      })
      offset += length
      frameIndex++
      if (boundary && offset >= boundary) {
        basePts = pts
        baseDts = dts
        frameIndex = 0
        boundary = 0
      }
    }
    if (offset >= 0 && offset < bytes.length) {
      const elapsed = frameIndex * frameDuration
      this.tail = { bytes: bytes.slice(offset), pts: basePts + elapsed, dts: baseDts + elapsed }
    }
  }

  take(id: number): AACFrameVector | undefined {
    const frames = this.frames
    if (!frames.length)
      return
    this.frames = []
    const first = frames[0]
    const last = frames[frames.length - 1]
    return Object.assign(frames, {
      type: 'audio',
      trackId: id,
      firstDTS: first.dts,
      firstPTS: first.pts,
      byteLength: frames.reduce((length, frame) => length + frame.data.length, 0),
      duration: (last.sampleRate * last.sampleCount) / 90000 + (last.pts - first.pts),
    })
  }
}
