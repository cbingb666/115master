// @vitest-environment jsdom

import type { AvcFrameData } from '../demuxerTsNew'
import { expect, it, vi } from 'vitest'
import { loadESM } from '@/utils/loadESM'
import { DemuxerTsNew, loadTsDemuxer } from '../demuxerTsNew'

vi.mock('@/utils/loadESM', () => ({ loadESM: vi.fn() }))

function packet(pid: number, payload: number[], counter = 0) {
  const bytes = new Uint8Array(188).fill(0xFF)
  const adaptationLength = 183 - payload.length
  bytes.set([0x47, 0x40 | (pid >> 8), pid & 0xFF, 0x30 | counter, adaptationLength, 0])
  bytes.set(payload, 5 + adaptationLength)
  return bytes
}

function tables() {
  return [
    packet(0, [0, 0, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0, 0xE8, 0xF9, 0x5E, 0x7D]),
    packet(0x100, [0, 2, 0xB0, 18, 0, 1, 0xC1, 0, 0, 0xE1, 1, 0xF0, 0, 0x1B, 0xE1, 1, 0xF0, 0, 0x4F, 0xC4, 0x3D, 0x1B]),
  ]
}

function videoPacket(seconds: number, keyframe: boolean, counter: number) {
  const ticks = seconds * 90_000
  const pts = [
    0x21 | ((Math.floor(ticks / 2 ** 30) & 7) << 1),
    Math.floor(ticks / 2 ** 22) & 0xFF,
    ((Math.floor(ticks / 2 ** 15) & 0x7F) << 1) | 1,
    Math.floor(ticks / 2 ** 7) & 0xFF,
    ((ticks & 0x7F) << 1) | 1,
  ]
  const nalus = [0, 0, 1, 9, 0xF0, 0, 0, 1, keyframe ? 0x65 : 0x41, 0x80]
  return packet(0x101, [0, 0, 1, 0xE0, 0, 8 + nalus.length, 0x80, 0x80, 5, ...pts, ...nalus], counter)
}

function buffer(packets: Uint8Array[]) {
  const bytes = new Uint8Array(packets.length * 188)
  packets.forEach((value, index) => bytes.set(value, index * 188))
  return bytes.buffer
}

it('真实 TS 输入在 EOF 交付最后一帧，并在全部帧交付后通知完成', async () => {
  const received: AvcFrameData[] = []
  const completed: number[][] = []
  const demuxer = new DemuxerTsNew({
    onAvcFrameData: frame => received.push(frame),
    onConfig: vi.fn(),
    onDone: () => completed.push(received.map(frame => frame.avcFrame.pts ?? -1)),
  }, await loadTsDemuxer())
  try {
    demuxer.push(buffer([...tables(), videoPacket(10, true, 0), videoPacket(11, false, 1)]), { done: true })
    expect(received.map(frame => frame.avcFrame.pts)).toEqual([10, 11])
    expect(received[1]?.rawData).toEqual(new Uint8Array([0, 0, 0, 1, 0x41, 0x80]))
    expect(completed).toEqual([[10, 11]])
  }
  finally {
    demuxer.destroy()
  }
})

it('跨 GOP 流式交付保持顺序，EOF 补帧不重复已交付帧', async () => {
  const received: number[] = []
  const demuxer = new DemuxerTsNew({
    onAvcFrameData: ({ avcFrame }) => received.push(avcFrame.pts ?? -1),
    onConfig: vi.fn(),
    onDone: vi.fn(),
  }, await loadTsDemuxer())
  try {
    demuxer.push(buffer([...tables(), videoPacket(10, true, 0), videoPacket(11, false, 1), videoPacket(12, true, 2), videoPacket(13, false, 3)]))
    expect(received).toEqual([10, 11])
    demuxer.push(new ArrayBuffer(0), { done: true })
    expect(received).toEqual([10, 11, 12, 13])
    demuxer.push(new ArrayBuffer(0), { done: true })
    expect(received).toEqual([10, 11, 12, 13])
  }
  finally {
    demuxer.destroy()
  }
})

it('生产环境共享 Fastly 解复用模块，加载失败后允许重试', async () => {
  vi.resetModules()
  vi.stubEnv('PROD', true)
  const load = vi.mocked(loadESM)
  const module = await import('@cbingbing/demuxer')
  const error = new Error('CDN 加载失败')
  load.mockRejectedValueOnce(error).mockResolvedValueOnce(module)
  try {
    const { loadTsDemuxer } = await import('../demuxerTsNew')
    expect(load).not.toHaveBeenCalled()
    const pending = loadTsDemuxer()
    expect(loadTsDemuxer()).toBe(pending)
    await expect(pending).rejects.toBe(error)
    expect(load).toHaveBeenCalledExactlyOnceWith({
      pkgName: '@cbingbing/demuxer',
      moduleUrl: 'https://fastly.jsdelivr.net/npm/@cbingbing/demuxer@2.4.1/dist/demuxer.all.esm.js',
    })
    await expect(loadTsDemuxer()).resolves.toBe(module)
    await expect(loadTsDemuxer()).resolves.toBe(module)
    expect(load).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenLastCalledWith({
      pkgName: '@cbingbing/demuxer',
      moduleUrl: 'https://fastly.jsdelivr.net/npm/@cbingbing/demuxer@2.4.1/dist/demuxer.all.esm.js#115master-retry=1',
    })
  }
  finally {
    vi.unstubAllEnvs()
    load.mockReset()
  }
})
