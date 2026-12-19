import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractMp4ClipFrames,
  isIdentityDisplayMatrix,
  Mp4FrameExtractUnsupportedError,
  parseVideoDecoderConfigFromStsd,
} from '../mp4FrameExtractor'
import { parseMoovTracks } from '../mp4RangeClipper'

function findMoovBytes(fileBytes: Uint8Array): Uint8Array {
  const view = new DataView(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength)
  let offset = 0
  while (offset + 8 <= fileBytes.byteLength) {
    const size = view.getUint32(offset, false)
    const type = String.fromCharCode(
      fileBytes[offset + 4]!,
      fileBytes[offset + 5]!,
      fileBytes[offset + 6]!,
      fileBytes[offset + 7]!,
    )
    if (type === 'moov')
      return fileBytes.subarray(offset, offset + size)
    if (size < 8)
      break
    offset += size
  }
  throw new Error('moov not found')
}

function makeFakeRangeFetcher(fileBytes: Uint8Array) {
  let fetchedBytes = 0
  const fetchRange = vi.fn(async (_url: string, start: number, end: number) => {
    const slice = fileBytes.subarray(start, Math.min(fileBytes.byteLength, end + 1))
    fetchedBytes += slice.byteLength
    return { data: slice, totalSize: fileBytes.byteLength }
  })
  return { fetchRange, getFetchedBytes: () => fetchedBytes }
}

function createFakeVideoFrame(timestampUs: number, frameLifecycle: { created: number, closed: number }) {
  frameLifecycle.created++
  let closed = false
  const frame = {
    timestamp: timestampUs,
    displayWidth: 320,
    displayHeight: 180,
    codedWidth: 320,
    codedHeight: 180,
    clone: () => createFakeVideoFrame(timestampUs, frameLifecycle),
    close: () => {
      if (!closed) {
        closed = true
        frameLifecycle.closed++
      }
    },
  }
  return frame
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('mp4FrameExtractor helpers', () => {
  it('parses AVC and HEVC WebCodecs decoder configs from real MP4/MOV fixtures', () => {
    const avcBytes = Uint8Array.from(readFileSync(new URL('../../../../dev/mock/public/mock-assets/demo.mp4', import.meta.url)))
    const avcTrack = parseMoovTracks(findMoovBytes(avcBytes)).find(t => t.mediaType === 'video')!
    const avcConfig = parseVideoDecoderConfigFromStsd(avcTrack.rawStsd, avcTrack.width, avcTrack.height)
    expect(avcConfig?.codec).toMatch(/^avc1\.[0-9a-f]{6}$/)
    expect(avcConfig?.description).toBeInstanceOf(Uint8Array)
    expect((avcConfig?.description as Uint8Array).byteLength).toBeGreaterThan(10)
    expect(isIdentityDisplayMatrix(avcTrack.matrix)).toBe(true)

    const hevcBytes = Uint8Array.from(readFileSync(new URL('../../../../dev/mock/public/mock-assets/liquid-spectrum-4k-hevc.mp4', import.meta.url)))
    const hevcTrack = parseMoovTracks(findMoovBytes(hevcBytes)).find(t => t.mediaType === 'video')!
    const hevcConfig = parseVideoDecoderConfigFromStsd(hevcTrack.rawStsd, hevcTrack.width, hevcTrack.height)
    expect(hevcConfig?.codec).toMatch(/^hvc1\./)
    expect(hevcConfig?.description).toBeInstanceOf(Uint8Array)
  })

  it('detects non-identity rotation matrices', () => {
    const rotated = new Uint8Array(36)
    const view = new DataView(rotated.buffer)
    // 90° 旋转矩阵: a=0, b=0x10000, c=-0x10000, d=0
    view.setInt32(0, 0, false)
    view.setInt32(4, 0x00010000, false)
    view.setInt32(12, -0x00010000, false)
    view.setInt32(16, 0, false)
    expect(isIdentityDisplayMatrix(rotated)).toBe(false)
  })
})

describe('extractMp4ClipFrames', () => {
  it('throws Mp4FrameExtractUnsupportedError when WebCodecs VideoDecoder is unavailable', async () => {
    vi.stubGlobal('VideoDecoder', undefined)
    const fileBytes = Uint8Array.from(readFileSync(new URL('../../../../dev/mock/public/mock-assets/demo.mp4', import.meta.url)))
    const { fetchRange } = makeFakeRangeFetcher(fileBytes)
    const controller = new AbortController()

    await expect(async () => {
      for await (const _frame of extractMp4ClipFrames({
        url: 'https://example.test/demo.mp4',
        start: 0.2,
        end: 1.2,
        fps: 10,
        signal: controller.signal,
        onProgress: vi.fn(),
        fetchRange,
      })) {
        // unreachable
      }
    }).rejects.toBeInstanceOf(Mp4FrameExtractUnsupportedError)
  })

  it('sequentially decodes selected MP4 samples into requested timestamps and releases every VideoFrame', async () => {
    const fileBytes = Uint8Array.from(readFileSync(new URL('../../../../dev/mock/public/mock-assets/demo.mp4', import.meta.url)))
    const { fetchRange } = makeFakeRangeFetcher(fileBytes)
    const decodedChunks: Array<{ type: string, timestamp: number }> = []
    const frameLifecycle = { created: 0, closed: 0 }
    let decoderClosed = false

    class FakeEncodedVideoChunk {
      readonly type: string
      readonly timestamp: number
      readonly duration?: number
      readonly data: BufferSource

      constructor(init: { type: string, timestamp: number, duration?: number, data: BufferSource }) {
        this.type = init.type
        this.timestamp = init.timestamp
        this.duration = init.duration
        this.data = init.data
      }
    }

    class FakeVideoDecoder {
      static isConfigSupported = vi.fn(async (config: VideoDecoderConfig) => ({ supported: true, config }))
      state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured'
      decodeQueueSize = 0
      ondequeue: (() => void) | null = null
      private readonly output: (frame: unknown) => void

      constructor(init: { output: (frame: unknown) => void }) {
        this.output = init.output
      }

      configure() {
        this.state = 'configured'
      }

      decode(chunk: FakeEncodedVideoChunk) {
        decodedChunks.push({ type: chunk.type, timestamp: chunk.timestamp })
        this.decodeQueueSize++
        queueMicrotask(() => {
          this.decodeQueueSize = Math.max(0, this.decodeQueueSize - 1)
          if (this.state === 'configured')
            this.output(createFakeVideoFrame(chunk.timestamp, frameLifecycle))
          this.ondequeue?.()
        })
      }

      async flush() {
        await Promise.resolve()
        await Promise.resolve()
      }

      close() {
        this.state = 'closed'
        decoderClosed = true
      }
    }

    vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk)
    vi.stubGlobal('VideoDecoder', FakeVideoDecoder)

    const controller = new AbortController()
    const progressValues: number[] = []
    const yieldedTimes: number[] = []

    for await (const frame of extractMp4ClipFrames({
      url: 'https://example.test/demo.mp4',
      start: 0.5,
      end: 1.5,
      fps: 10,
      signal: controller.signal,
      onProgress: value => progressValues.push(value),
      fetchRange,
    })) {
      yieldedTimes.push(frame.time)
      frame.release()
    }

    expect(decodedChunks.length).toBeGreaterThan(0)
    expect(decodedChunks[0]!.type).toBe('key')
    expect(yieldedTimes).toHaveLength(10)
    expect(yieldedTimes[0]!).toBeGreaterThanOrEqual(0.49)
    expect(yieldedTimes[yieldedTimes.length - 1]!).toBeLessThanOrEqual(1.6)
    expect(progressValues[progressValues.length - 1]).toBe(100)
    expect(decoderClosed).toBe(true)
    expect(frameLifecycle.created).toBeGreaterThan(yieldedTimes.length)
    expect(frameLifecycle.closed).toBe(frameLifecycle.created)
  })

  it('closes decoder and queued frames immediately when aborted mid-extraction', async () => {
    const fileBytes = Uint8Array.from(readFileSync(new URL('../../../../dev/mock/public/mock-assets/demo.mp4', import.meta.url)))
    const { fetchRange } = makeFakeRangeFetcher(fileBytes)
    const frameLifecycle = { created: 0, closed: 0 }
    let decoderClosed = false

    class FakeEncodedVideoChunk {
      readonly type: string
      readonly timestamp: number
      constructor(init: { type: string, timestamp: number }) {
        this.type = init.type
        this.timestamp = init.timestamp
      }
    }

    class FakeVideoDecoder {
      static isConfigSupported = vi.fn(async (config: VideoDecoderConfig) => ({ supported: true, config }))
      state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured'
      decodeQueueSize = 0
      ondequeue: (() => void) | null = null
      private readonly output: (frame: unknown) => void

      constructor(init: { output: (frame: unknown) => void }) {
        this.output = init.output
      }

      configure() {
        this.state = 'configured'
      }

      decode(chunk: FakeEncodedVideoChunk) {
        this.output(createFakeVideoFrame(chunk.timestamp, frameLifecycle))
      }

      async flush() {}

      close() {
        this.state = 'closed'
        decoderClosed = true
      }
    }

    vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk)
    vi.stubGlobal('VideoDecoder', FakeVideoDecoder)

    const controller = new AbortController()
    let seen = 0

    await expect(async () => {
      for await (const frame of extractMp4ClipFrames({
        url: 'https://example.test/demo.mp4',
        start: 0.5,
        end: 2.0,
        fps: 10,
        signal: controller.signal,
        onProgress: vi.fn(),
        fetchRange,
      })) {
        seen++
        frame.release()
        if (seen === 2)
          controller.abort()
      }
    }).rejects.toMatchObject({ name: 'AbortError' })

    expect(seen).toBe(2)
    expect(decoderClosed).toBe(true)
    expect(frameLifecycle.created).toBeGreaterThanOrEqual(seen)
    expect(frameLifecycle.closed).toBe(frameLifecycle.created)
  })
})
