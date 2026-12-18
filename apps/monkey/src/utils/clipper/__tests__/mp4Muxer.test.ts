import { readFileSync } from 'node:fs'
import { Events, MP4Demux } from '@115master/demuxer'
import { describe, expect, it } from 'vitest'
import { demuxTsBuffers, remuxTsStreamsToMp4 } from '../hlsClipExporter'
import { muxMp4 } from '../mp4Muxer'

interface ParsedBox {
  type: string
  size: number
  boxes?: ParsedBox[]
  handlerType?: string
  timescale?: number
  duration?: number
  samples?: unknown[]
  entries?: unknown[]
}

function parseMp4(bytes: Uint8Array): ParsedBox[] {
  const demux = new MP4Demux()
  const errors: unknown[] = []
  let boxes: ParsedBox[] = []
  demux.on(Events.ERROR, error => errors.push(error))
  demux.on(Events.DEMUX_DATA, (parsed: ParsedBox[]) => {
    boxes = parsed
  })
  demux.push(bytes)
  expect(errors).toEqual([])
  return boxes
}

describe('mp4Muxer', () => {
  it('produces fast-start ftyp + moov + mdat MP4 from real H.264 + AAC MPEG-TS stream', () => {
    const tsBytes = Uint8Array.from(readFileSync(
      new URL('../../../../dev/mock/public/mock-assets/liquid-spectrum-360p-0.mpegts', import.meta.url),
    ))
    const streams = demuxTsBuffers([tsBytes])
    expect(streams.width).toBe(640)
    expect(streams.height).toBe(360)
    expect(streams.videoFrames.length).toBeGreaterThan(100)
    expect(streams.audioFrames.length).toBeGreaterThan(100)

    const result = remuxTsStreamsToMp4({
      streams,
      segmentOriginSeconds: 0,
      start: 2,
      end: 5,
    })

    expect(result.blob.type).toBe('video/mp4')
    expect(result.videoFrameCount).toBeGreaterThan(30)
    expect(result.videoFrameCount).toBeLessThan(streams.videoFrames.length)
    expect(result.audioFrameCount).toBeGreaterThan(30)

    const boxes = parseMp4(result.bytes)
    expect(boxes.map(box => box.type)).toEqual(['ftyp', 'moov', 'mdat'])

    const moov = boxes.find(box => box.type === 'moov')!
    const traks = (moov.boxes ?? []).filter(box => box.type === 'trak')
    expect(traks).toHaveLength(2)

    const handlers = traks.map((trak) => {
      const mdia = trak.boxes?.find(box => box.type === 'mdia')
      return mdia?.boxes?.find(box => box.type === 'hdlr')?.handlerType
    })
    expect(handlers).toEqual(['vide', 'soun'])

    /** 校验 stco 偏移严格指向 mdat 负载起始范围。 */
    const ftypSize = boxes[0]!.size
    const moovSize = boxes[1]!.size
    const mdatDataStart = ftypSize + moovSize + 8
    const mdatEnd = ftypSize + moovSize + boxes[2]!.size
    for (const trak of traks) {
      const stbl = trak.boxes?.find(b => b.type === 'mdia')?.boxes?.find(b => b.type === 'minf')?.boxes?.find(b => b.type === 'stbl')
      const stco = stbl?.boxes?.find(b => b.type === 'stco') as { chunkOffsets?: number[] } | undefined
      expect(stco?.chunkOffsets?.length).toBe(1)
      expect(stco!.chunkOffsets![0]).toBeGreaterThanOrEqual(mdatDataStart)
      expect(stco!.chunkOffsets![0]).toBeLessThan(mdatEnd)
    }
  })

  it('rejects empty track lists cleanly', () => {
    expect(() => muxMp4([])).toThrow(/至少需要包含 1 条有效轨道/)
  })
})
