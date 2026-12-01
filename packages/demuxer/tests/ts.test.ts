import type { GOPVector, Track, TSPacket } from '../src/tracks.js'
import type { PESStreamEmitData } from '../src/ts-stages.js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { TSDemux as LegacyTS } from '@cbingbing/demuxer'
import { describe, expect, it, vi } from 'vitest'
import { Events, NaluTypes, StreamTypes, TSDemux } from '../src/index.js'

const media = Uint8Array.from(readFileSync(new URL('../../../apps/monkey/dev/mock/public/mock-assets/liquid-spectrum-360p-0.mpegts', import.meta.url)))
const chunkSize = 188 * 128
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function decode(demux: TSDemux | LegacyTS, decoded: boolean, input: Uint8Array = media) {
  const events: unknown[] = []
  if (decoded) {
    demux.on(Events.DEMUX_DATA, ({ videoTrack, audioTrack }: { videoTrack?: Track, audioTrack?: Track }) => {
      if (videoTrack?.gops) {
        const track = videoTrack
        events.push({
          type: 'video',
          config: [track.codec, track.width, track.height, track.pixelRatio],
          group: [track.gops.duration, track.gops.byteLength, track.gops.naluCount],
          gops: videoTrack.gops.map(gop => ({
            size: [gop.duration, gop.byteLength, gop.naluCount],
            frames: gop.map(frame => ({
              timing: [frame.pts, frame.dts, frame.duration],
              size: [frame.byteLength, frame.naluCount],
              keyframe: frame.keyframe,
              nalus: frame.map(nalu => [nalu.unit_type, nalu.pts, nalu.dts, digest(nalu.rawData), digest(nalu.data)]),
            })),
          })),
        })
      }
      if (audioTrack?.frames) {
        const track = audioTrack
        events.push({
          type: 'audio',
          config: [track.codec, track.realCodec, track.config, track.timescale, track.channelCount],
          group: [track.frames.duration, track.frames.byteLength],
          frames: track.frames.map(frame => [frame.pts, frame.dts, frame.sampleCount, digest(frame.data)]),
        })
      }
    })
  }
  else {
    demux.on(Events.DEMUX_DATA, (packet: { pid: number, stream_type: number, pes: { PTS: number, DTS: number, data_byte: Uint8Array } }) => {
      events.push([packet.pid, packet.stream_type, packet.pes.PTS, packet.pes.DTS, digest(packet.pes.data_byte)])
    })
  }
  demux.on(Events.DONE, () => events.push('done'))
  demux.on(Events.ERROR, (code: number) => events.push(['error', code]))
  for (let offset = 0; offset < input.length; offset += chunkSize) {
    const end = offset + chunkSize
    const done = end >= input.length
    demux.push(input.subarray(offset, end), { done })
    if (decoded && !done)
      events.push('chunk')
  }
  demux.destroy()
  return events
}

describe('ts 公开接口', () => {
  it.each([false, true])('对照 2.4.1 的 PES 或音视频轨道事件，decodeCodec=%s', (decodeCodec) => {
    const expected = decode(new LegacyTS({ decodeCodec }), decodeCodec)
    expect(expected.length).toBeGreaterThan(2)
    expect(expected.at(-1)).toBe('done')
    expect(decode(new TSDemux({ decodeCodec }), decodeCodec)).toEqual(expected)
  })

  it.each([false, true])('首个 PES 早于 PAT/PMT 时保留原始负载与首个 GOP，decodeCodec=%s', (decodeCodec) => {
    const input = readFileSync(new URL('../../../apps/monkey/src/utils/clipper/__tests__/fixtures/timeline/segment-00.mpegts', import.meta.url))
    const tablesEnd = 3 * 188
    const firstPesEnd = 13 * 188
    const firstPes = input.subarray(tablesEnd, firstPesEnd)
    const lateTables = Uint8Array.from([...firstPes, ...input.subarray(0, tablesEnd), ...input.subarray(firstPesEnd)])
    const expected = decode(new LegacyTS({ decodeCodec }), decodeCodec, lateTables)
    expect(expected.length).toBeGreaterThan(1)
    expect(decode(new TSDemux({ decodeCodec }), decodeCodec, lateTables)).toEqual(expected)

    const demux = new TSDemux({ decodeCodec })
    demux.unpipe()
    demux.push(lateTables.subarray(0, firstPes.length))
    demux.pipe(demux.pesStream_)
    const afterReconnect = decode(demux, decodeCodec, lateTables.subarray(firstPes.length))
    expect(afterReconnect).toEqual(decode(new TSDemux({ decodeCodec }), decodeCodec, lateTables.subarray(firstPes.length)))
  })

  it('断开原始包到 PES 的连接，手动载入 PSI 后可重新注入原始包', () => {
    const demux = new TSDemux()
    const packets: TSPacket[] = []
    const output: PESStreamEmitData[] = []
    demux.unpipe()
    demux.on('data', (packet: TSPacket) => packets.push(packet))
    demux.on(Events.DEMUX_DATA, (packet: PESStreamEmitData) => output.push(packet))
    demux.push(media, { done: true })
    expect(packets.length).toBeGreaterThan(0)
    expect(output).toHaveLength(0)

    const pmtPid = demux.psi_.currentProgramPID
    const trackPids = demux.psi_.tracks.map(track => track.id)
    expect(trackPids).toHaveLength(2)
    demux.reset()
    expect(demux.psi_.currentProgramPID).toBe(pmtPid)
    demux.psi_.reset()
    expect(demux.psi_.currentProgramPID).toBe(-1)
    expect(demux.psi_.findTrack(trackPids[0])).toBeNull()

    demux.psi_.parse(packets.find(packet => packet.PID === 0)!)
    demux.psi_.parse(packets.find(packet => packet.PID === pmtPid)!)
    expect(demux.psi_.tracks.map(track => track.id)).toEqual(trackPids)
    for (const packet of packets)
      demux.pesStream_.push(packet)
    demux.pesStream_.flush()
    expect(output).toHaveLength(275)
    expect(output[0].pid).toBe(trackPids[0])
  })

  it('断开并恢复 PES 与 elementary 的事件连接', () => {
    const demux = new TSDemux()
    expect(demux.endStream).toBe(demux.elementaryStream_)
    demux.pesStream_.unpipe()
    const pes = vi.fn()
    const data = vi.fn()
    const done = vi.fn()
    demux.pesStream_.once('data', pes)
    demux.on(Events.DEMUX_DATA, data)
    demux.on(Events.DONE, done)
    demux.push(media, { done: true })
    expect(pes).toHaveBeenCalledTimes(1)
    expect(data).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()

    demux.pesStream_.pipe(demux.elementaryStream_)
    demux.pesStream_.emit('data', pes.mock.calls[0][0])
    demux.elementaryStream_.flush()
    expect(data).toHaveBeenCalledExactlyOnceWith(pes.mock.calls[0][0])
    expect(done).toHaveBeenCalledTimes(1)
    demux.destroy()
    demux.elementaryStream_.push(pes.mock.calls[0][0])
    demux.elementaryStream_.flush()
    expect(data).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('avc 子流在结束时交付从 GOP 中间开始的最后一帧', () => {
    const demux = new TSDemux({ decodeCodec: true })
    const avc = demux.elementaryStream_.avcStream
    expect(demux.endStream).toBe(demux.complexStream_)
    expect(demux.elementaryStream_.streams[1]).toBe(avc)
    demux.push(media.subarray(0, 188 * 3))
    const video = demux.psi_.tracks.find(track => track.stream_type === StreamTypes.H264)!
    const data = vi.fn()
    const frames = vi.fn()
    const nalus = vi.fn()
    demux.on(Events.DEMUX_DATA, data)
    avc.on('frame', frames)
    avc.codec.on('nalu', nalus)
    for (const timestamp of [90_000, 93_000]) {
      avc.push({
        pid: video.id,
        stream_type: video.stream_type,
        pes: {
          PTS: timestamp,
          DTS: timestamp,
          data_byte: Uint8Array.of(0, 0, 1, 0x09, 0xF0, 0, 0, 1, 0x41, 0x80),
        },
      })
    }
    expect(nalus.mock.calls.map(([nalu]) => nalu.unit_type)).toEqual([
      NaluTypes.AUD,
      NaluTypes.NON_IDR_SLICE,
      NaluTypes.AUD,
      NaluTypes.NON_IDR_SLICE,
    ])
    expect(frames).toHaveBeenCalledTimes(2)
    expect(data).not.toHaveBeenCalled()
    avc.flush()
    expect(data).toHaveBeenCalledTimes(1)
    const track: Track = data.mock.calls[0][0].videoTrack
    expect(track.gops[0]).toHaveLength(1)
    expect(track.gops[0][0].pts).toBe(93_000 / 90_000)
    expect(track.gops[0][0].keyframe).toBe(false)
  })

  it('complex 可以独立接收已解码的 GOP 并发布轨道', () => {
    const demux = new TSDemux({ decodeCodec: true })
    const data = vi.fn()
    const done = vi.fn()
    let firstGop: GOPVector | undefined
    demux.elementaryStream_.unpipe()
    demux.elementaryStream_.once('data', ([group]: GOPVector[]) => {
      firstGop = group
    })
    demux.on(Events.DEMUX_DATA, data)
    demux.on(Events.DONE, done)
    demux.push(media, { done: true })
    expect(firstGop).toBeDefined()
    expect(data).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
    demux.complexStream_.push([firstGop!])
    expect(data).toHaveBeenCalledExactlyOnceWith({
      videoTrack: expect.objectContaining({ type: 'video', gops: firstGop }),
    })
    demux.complexStream_.flush()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('只有完整 TS 包触发自动结束，手动刷新保留未完成的包', () => {
    const demux = new TSDemux()
    const packets = vi.fn()
    const done = vi.fn()
    demux.on('data', packets)
    demux.on(Events.DONE, done)
    demux.push(media.slice(0, 1).buffer, { done: true })
    expect(done).not.toHaveBeenCalled()
    demux.flush()
    expect(done).toHaveBeenCalledTimes(1)
    demux.push(media.subarray(1, 188), { done: true })
    expect(packets).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledTimes(2)
  })

  it('按 debug 选项报告输入', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    try {
      new TSDemux().push(media.subarray(0, 188))
      expect(debug).not.toHaveBeenCalled()
      new TSDemux({ debug: true }).push(media.subarray(0, 188), { done: true })
      expect(debug).toHaveBeenCalledExactlyOnceWith('>>>', 'hls demux received 188 bytes, chunk done')
    }
    finally {
      debug.mockRestore()
    }
  })
})
