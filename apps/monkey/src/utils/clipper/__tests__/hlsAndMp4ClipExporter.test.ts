import type { Segment } from '../io/HlsIO'
import { readFileSync } from 'node:fs'
import { Events, MP4Demux } from '@115master/demuxer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { demuxTsBuffers, exportHlsClipToMp4, selectHlsSegmentsForRange } from '../hlsClipExporter'
import { exportMp4RangeClip, parseMoovTracks } from '../mp4RangeClipper'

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

function makeSegment(index: number, timestamp: number, duration: number): Segment {
  return {
    uri: `${index}.ts`,
    url: `https://example.test/${index}.ts`,
    duration,
    timestamp,
    endTime: timestamp + duration,
    timeline: 0,
  }
}

function assertValidMp4(bytes: Uint8Array) {
  const demux = new MP4Demux()
  const errors: unknown[] = []
  let boxes: Array<{ type: string, size: number }> = []
  demux.on(Events.ERROR, error => errors.push(error))
  demux.on(Events.DEMUX_DATA, (parsed: Array<{ type: string, size: number }>) => {
    boxes = parsed
  })
  demux.push(bytes)
  expect(errors).toEqual([])
  expect(boxes.map(box => box.type)).toEqual(['ftyp', 'moov', 'mdat'])
  return boxes
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('selectHlsSegmentsForRange', () => {
  const segments = [
    makeSegment(0, 0, 4),
    makeSegment(1, 4, 4),
    makeSegment(2, 8, 4),
    makeSegment(3, 12, 4),
  ]

  it('selects exact overlapping segments across boundaries', () => {
    expect(selectHlsSegmentsForRange(segments, 1, 3).map(s => s.uri)).toEqual(['0.ts'])
    expect(selectHlsSegmentsForRange(segments, 3.5, 9.2).map(s => s.uri)).toEqual(['0.ts', '1.ts', '2.ts'])
    expect(selectHlsSegmentsForRange(segments, 4, 8).map(s => s.uri)).toEqual(['1.ts'])
    expect(selectHlsSegmentsForRange(segments, 12, 20).map(s => s.uri)).toEqual(['3.ts'])
    expect(selectHlsSegmentsForRange([], 0, 5)).toEqual([])
  })
})

describe('exportHlsClipToMp4', () => {
  it('downloads only selected segments and produces a valid trimmed MP4 across multi-segment HLS', async () => {
    const fixtureBase = new URL('./fixtures/timeline/', import.meta.url)
    const manifest = readFileSync(new URL('video.m3u8', fixtureBase), 'utf8')
    const segFiles = new Map<string, Uint8Array>([
      ['segment-00.mpegts', Uint8Array.from(readFileSync(new URL('segment-00.mpegts', fixtureBase)))],
      ['segment-01.mpegts', Uint8Array.from(readFileSync(new URL('segment-01.mpegts', fixtureBase)))],
      ['segment-02.mpegts', Uint8Array.from(readFileSync(new URL('segment-02.mpegts', fixtureBase)))],
    ])

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('.m3u8'))
        return new Response(manifest)
      throw new Error(`unexpected fetch ${url}`)
    }))

    const requestedSegments: string[] = []
    const stages: string[] = []
    const start = 1.2
    const end = 3.2
    const fullVideoFrameCount = demuxTsBuffers([
      segFiles.get('segment-00.mpegts')!,
      segFiles.get('segment-01.mpegts')!,
      segFiles.get('segment-02.mpegts')!,
    ]).videoFrames.length
    const selectedSegmentsFrameCount = demuxTsBuffers([
      segFiles.get('segment-00.mpegts')!,
      segFiles.get('segment-01.mpegts')!,
    ]).videoFrames.length

    const result = await exportHlsClipToMp4({
      url: 'https://example.test/video.m3u8',
      start,
      end,
      onProgress: info => stages.push(info.stage),
      fetchSegment: async (url) => {
        const name = url.slice(url.lastIndexOf('/') + 1)
        requestedSegments.push(name)
        return segFiles.get(name)!
      },
    })

    expect(requestedSegments).toEqual(['segment-00.mpegts', 'segment-01.mpegts'])
    expect(stages).toContain('downloading')
    expect(stages).toContain('muxing')
    assertValidMp4(result.bytes)
    const outputVideoTrack = parseMoovTracks(findMoovBytes(result.bytes)).find(track => track.mediaType === 'video')
    expect(outputVideoTrack?.samples.length).toBe(result.videoFrameCount)
    expect(result.videoFrameCount).toBeGreaterThan(1)
    expect(result.videoFrameCount).toBeLessThan(selectedSegmentsFrameCount)
    expect(result.videoFrameCount).toBeLessThan(fullVideoFrameCount)
    expect(result.actualStart).toBeGreaterThanOrEqual(0)
    expect(result.actualStart).toBeLessThanOrEqual(start + 0.05)
    expect(result.actualEnd).toBeGreaterThanOrEqual(end - 0.15)
    expect(result.actualEnd).toBeLessThanOrEqual(end + 0.2)
  })
})

describe('exportMp4RangeClip', () => {
  it.each([
    { name: 'H.264 demo.mp4', path: '../../../../dev/mock/public/mock-assets/demo.mp4', start: 0.5, end: 2.2, expectAudio: false },
    { name: '4K HEVC + AAC liquid-spectrum-4k-hevc.mp4', path: '../../../../dev/mock/public/mock-assets/liquid-spectrum-4k-hevc.mp4', start: 2.0, end: 5.0, expectAudio: true },
  ])('clips $name via byte-range requests into a valid standalone MP4', async ({ path, start, end, expectAudio }) => {
    const fileBytes = Uint8Array.from(readFileSync(new URL(path, import.meta.url)))
    const sourceVideoTrack = parseMoovTracks(findMoovBytes(fileBytes)).find(track => track.mediaType === 'video')!
    let fetchedBytes = 0
    const fetchRange = vi.fn(async (_url: string, rangeStart: number, rangeEnd: number) => {
      const slice = fileBytes.subarray(rangeStart, Math.min(fileBytes.byteLength, rangeEnd + 1))
      fetchedBytes += slice.byteLength
      return { data: slice, totalSize: fileBytes.byteLength }
    })

    const result = await exportMp4RangeClip({
      url: 'https://example.test/video.mp4',
      start,
      end,
      fetchRange,
    })

    expect(fetchRange).toHaveBeenCalled()
    expect(result.blob.type).toBe('video/mp4')
    assertValidMp4(result.bytes)
    const outputMoov = findMoovBytes(result.bytes)
    const outputTracks = parseMoovTracks(outputMoov)
    const outputVideoTrack = outputTracks.find(track => track.mediaType === 'video')
    const outputAudioTrack = outputTracks.find(track => track.mediaType === 'audio')
    expect(outputVideoTrack).toBeDefined()
    expect(outputVideoTrack!.samples.length).toBeGreaterThan(1)
    expect(outputVideoTrack!.samples.length).toBeLessThan(sourceVideoTrack.samples.length)
    expect(result.actualStart).toBeGreaterThanOrEqual(0)
    expect(result.actualStart).toBeLessThanOrEqual(start + 0.05)
    expect(result.actualEnd).toBeGreaterThanOrEqual(end - 0.15)
    expect(result.actualEnd).toBeLessThanOrEqual(end + 0.2)
    if (expectAudio) {
      expect(new TextDecoder('latin1').decode(outputMoov).includes('soun')).toBe(true)
      expect(outputAudioTrack).toBeDefined()
      expect(outputAudioTrack!.samples.length).toBeGreaterThan(0)
    }
    // 针对 9MB 4K 文件应明显少于整片大小。
    if (fileBytes.byteLength > 1_000_000)
      expect(fetchedBytes).toBeLessThan(fileBytes.byteLength)
  })
})
