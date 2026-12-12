import type { AvcFrame } from '../src/avc.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => vi.resetModules())
afterEach(() => vi.restoreAllMocks())

describe('annex B start code scanner', () => {
  it('compiles only on a large scan and reuses its SIMD instance', async () => {
    const compile = vi.spyOn(WebAssembly, 'Module')
    const { hasStartCode } = await import('../src/annex-b-scanner.js')
    expect(hasStartCode(Uint8Array.of(0x41, 0, 0, 1), 0)).toBe(true)
    expect(compile).not.toHaveBeenCalled()

    const buffer = new Uint8Array(1_026).fill(0x41)
    const bytes = buffer.subarray(1, 1_025)
    /** Include vector boundaries, the scalar tail and the view boundaries. */
    const start = 13
    for (const [offset, found] of [[12, false], [13, true], [28, true], [29, true], [1_021, true], [1_022, false]] as const) {
      buffer.set([0, 0, 1], offset + 1)
      expect(hasStartCode(bytes, start)).toBe(found)
      buffer.fill(0x41)
    }
    expect(compile).toHaveBeenCalledTimes(1)
  })

  it('keeps scanning if WASM is blocked or a view exceeds the fixed scratch memory', async () => {
    const compile = vi.spyOn(WebAssembly, 'Module').mockImplementation(() => {
      throw new WebAssembly.CompileError('WASM disabled')
    })
    const { hasStartCode } = await import('../src/annex-b-scanner.js')
    const bytes = new Uint8Array(65_537).fill(0x41)
    bytes.set([0, 0, 1], bytes.length - 3)
    expect(hasStartCode(bytes, 0)).toBe(true)
    expect(compile).not.toHaveBeenCalled()

    const prefix = bytes.subarray(0, 65_536)
    expect(hasStartCode(prefix, 0)).toBe(false)
    prefix.set([0, 0, 1], prefix.length - 3)
    expect(hasStartCode(prefix, 0)).toBe(true)
    expect(compile).toHaveBeenCalledTimes(1)
  })

  it('preserves a second NAL after a long slice', async () => {
    const { AvcStream } = await import('../src/avc.js')
    const bytes = new Uint8Array(325).fill(0x22)
    bytes.set([0, 0, 0, 1, 9, 0xF0, 0, 0, 0, 1, 0x65, 0x80])
    bytes.set([0, 0, 1, 0x0B, 0x80], 320)
    const frames: AvcFrame[] = []
    const stream = new AvcStream({ onFrame: frame => frames.push(frame), onConfig() {} })
    stream.push(bytes, 90_000, 90_000)
    stream.flush()

    expect(frames).toHaveLength(1)
    expect(frames[0]?.keyframe).toBe(true)
    expect(frames[0]?.rawData).toEqual(Uint8Array.of(...bytes.subarray(6, 320), 0, 0, 0, 1, 0x0B, 0x80))
  })
})

it('rejects invalid offsets before JS or SIMD scanning', async () => {
  const { hasStartCode } = await import('../src/annex-b-scanner.js')
  for (const length of [100, 512]) {
    for (const offset of [-1, -Infinity, 0.5])
      expect(hasStartCode(new Uint8Array(length), offset)).toBe(false)
  }
})
