import { describe, expect, it, vi } from 'vitest'
import { encodeGifFrames } from '../gifEncoder.js'
import { encodeGifInWorker } from '../gifWorkerClient.js'

function makeSolidFrame(width: number, height: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = 255
  }
  return data
}

describe('gif encoder', () => {
  it('encodes multi-frame RGBA input into valid looping GIF89a bytes', () => {
    const progress = vi.fn()
    const bytes = encodeGifFrames({
      width: 16,
      height: 12,
      frames: [
        { rgba: makeSolidFrame(16, 12, 240, 40, 40), delayMs: 80 },
        { rgba: makeSolidFrame(16, 12, 40, 120, 240), delayMs: 80 },
        { rgba: makeSolidFrame(16, 12, 40, 220, 100), delayMs: 80 },
      ],
      onProgress: progress,
    })

    const header = String.fromCharCode(...bytes.slice(0, 6))
    expect(header).toBe('GIF89a')
    expect(bytes[bytes.length - 1]).toBe(0x3B) // GIF trailer
    // Logical screen descriptor width/height (little-endian)
    expect(bytes[6]! | (bytes[7]! << 8)).toBe(16)
    expect(bytes[8]! | (bytes[9]! << 8)).toBe(12)
    expect(new TextDecoder('latin1').decode(bytes)).toContain('NETSCAPE2.0')
    expect(progress).toHaveBeenLastCalledWith(100)
  })

  it('rejects invalid inputs and honors cancellation', () => {
    expect(() => encodeGifFrames({ width: 0, height: 10, frames: [] })).toThrow(RangeError)
    expect(() => encodeGifFrames({ width: 8, height: 8, frames: [] })).toThrow(RangeError)
    expect(() => encodeGifFrames({
      width: 8,
      height: 8,
      frames: [{ rgba: new Uint8ClampedArray(10), delayMs: 80 }],
    })).toThrow(RangeError)

    expect(() => encodeGifFrames({
      width: 8,
      height: 8,
      frames: [{ rgba: makeSolidFrame(8, 8, 255, 255, 255), delayMs: 80 }],
      isCancelled: () => true,
    })).toThrow(/取消/)
  })

  it('encodes asynchronously via encodeGifInWorker fallback when Worker is unavailable', async () => {
    const bytes = await encodeGifInWorker({
      width: 12,
      height: 8,
      frames: [
        { rgba: makeSolidFrame(12, 8, 200, 100, 50), delayMs: 100 },
        { rgba: makeSolidFrame(12, 8, 50, 100, 200), delayMs: 100 },
      ],
    })
    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a')
    expect(bytes[bytes.length - 1]).toBe(0x3B)
  })

  it('encodes high-color gradient frames and non-zero byteOffset subarrays into valid multi-frame GIF89a', () => {
    const width = 320
    const height = 180
    const pixelBytes = width * height * 4
    const makeGradientFrame = (phase: number) => {
      const backing = new Uint8Array(pixelBytes + 16)
      const view = backing.subarray(16)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const p = (y * width + x) * 4
          view[p] = (x * 3 + phase * 17) & 255
          view[p + 1] = (y * 5 + phase * 29) & 255
          view[p + 2] = ((x + y) * 2 + phase * 41) & 255
          view[p + 3] = 255
        }
      }
      return view
    }

    const progressValues: number[] = []
    const bytes = encodeGifFrames({
      width,
      height,
      frames: [
        { rgba: makeGradientFrame(0), delayMs: 80 },
        { rgba: makeGradientFrame(1), delayMs: 80 },
        { rgba: makeGradientFrame(2), delayMs: 80 },
      ],
      maxColors: 128,
      onProgress: value => progressValues.push(value),
    })

    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a')
    expect(bytes[6]! | (bytes[7]! << 8)).toBe(width)
    expect(bytes[8]! | (bytes[9]! << 8)).toBe(height)
    expect(bytes[bytes.length - 1]).toBe(0x3B)
    expect(new TextDecoder('latin1').decode(bytes)).toContain('NETSCAPE2.0')
    expect(progressValues).toEqual([33, 67, 100])
  })

  it('aborts mid-sequence when isCancelled flips true between frames', () => {
    let calls = 0
    const progress = vi.fn()
    expect(() => encodeGifFrames({
      width: 16,
      height: 16,
      frames: [
        { rgba: makeSolidFrame(16, 16, 255, 0, 0), delayMs: 80 },
        { rgba: makeSolidFrame(16, 16, 0, 255, 0), delayMs: 80 },
        { rgba: makeSolidFrame(16, 16, 0, 0, 255), delayMs: 80 },
      ],
      onProgress: progress,
      isCancelled: () => ++calls >= 2,
    })).toThrow(/取消/)

    expect(progress).toHaveBeenCalledTimes(1)
  })
})
