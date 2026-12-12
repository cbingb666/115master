import { describe, expect, it } from 'vitest'
import { TransportStream } from '../src/transport.js'

const PMT = 0x100
const VIDEO = 0x101
const AUDIO = 0x102
const AVC = 0x1B
const AAC = 0x0F

function join(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

function packet(pid: number, counter: number, payload: Uint8Array, start = false): Uint8Array {
  const bytes = new Uint8Array(188).fill(0xFF)
  bytes.set([0x47, (pid >> 8) | (start ? 0x40 : 0), pid & 0xFF, counter])
  if (payload.length === 184) {
    bytes[3] |= 0x10
    bytes.set(payload, 4)
  }
  else {
    const adaptationLength = 183 - payload.length
    bytes[3] |= payload.length === 0 ? 0x20 : 0x30
    bytes[4] = adaptationLength
    if (adaptationLength !== 0)
      bytes[5] = 0
    bytes.set(payload, 5 + adaptationLength)
  }
  return bytes
}

function section(tableId: number, body: number[]): Uint8Array {
  const size = body.length + 4
  const bytes = [tableId, 0xB0 | (size >> 8), size & 0xFF, ...body]
  let crc = 0xFFFFFFFF
  for (const byte of bytes) {
    crc ^= byte << 24
    for (let bit = 0; bit < 8; bit++)
      crc = (crc << 1) ^ (crc < 0 ? 0x04C11DB7 : 0)
  }
  return Uint8Array.of(...bytes, crc >>> 24, crc >>> 16, crc >>> 8, crc)
}

function pat(): Uint8Array {
  const header = [0, 1, 0xC1, 0, 0]
  const network = [0, 0, 0xE0, 0x10]
  const program = [0, 1, 0xE1, 0]
  return section(0, [...header, ...network, ...program])
}

function pmt(types: [pid: number, streamType: number][], programInfo: number[] = [], version = 0): Uint8Array {
  const header = [0, 1, 0xC1 | (version << 1), 0, 0, 0xE1, 1, 0xF0 | (programInfo.length >> 8), programInfo.length & 0xFF]
  const streams = types.flatMap(([pid, type]) => [type, 0xE0 | (pid >> 8), pid & 0xFF, 0xF0, 0])
  return section(2, [...header, ...programInfo, ...streams])
}

function tables(): Uint8Array {
  return join(
    packet(0, 0, join(Uint8Array.of(0), pat()), true),
    packet(PMT, 0, join(Uint8Array.of(0), pmt([[VIDEO, AVC], [AUDIO, AAC]])), true),
  )
}

function timestamp(ticks: number, prefix: number): number[] {
  return [
    prefix | ((Math.floor(ticks / 2 ** 30) & 7) << 1),
    (Math.floor(ticks / 2 ** 22) & 0xFF),
    ((Math.floor(ticks / 2 ** 15) & 0x7F) << 1) | 1,
    (Math.floor(ticks / 2 ** 7) & 0xFF),
    ((ticks & 0x7F) << 1) | 1,
  ]
}

function pes(payload: Uint8Array, pts: number, dts = pts, bounded = true): Uint8Array {
  const timestamps = pts === dts
    ? timestamp(pts, 0x21)
    : [...timestamp(pts, 0x31), ...timestamp(dts, 0x11)]
  const size = bounded ? 3 + timestamps.length + payload.length : 0
  return join(
    Uint8Array.of(0, 0, 1, 0xE0, size >> 8, size & 0xFF, 0x80, pts === dts ? 0x80 : 0xC0, timestamps.length, ...timestamps),
    payload,
  )
}

function packetize(pid: number, bytes: Uint8Array, counter = 0, unitStart = true): Uint8Array[] {
  const packets: Uint8Array[] = []
  for (let offset = 0; offset < bytes.length; offset += 184) {
    packets.push(packet(pid, counter, bytes.subarray(offset, offset + 184), unitStart && offset === 0))
    counter = (counter + 1) & 0x0F
  }
  return packets
}

function capture(options: Pick<ConstructorParameters<typeof TransportStream>[0], 'videoOnly' | 'deferBoundedPes' | 'preservePesOrder'> = {}) {
  const packets: { pid: number, streamType: number, pts: number, dts: number, data: Uint8Array }[] = []
  const tracks: [number, number][] = []
  const errors: number[] = []
  const stream = new TransportStream({
    ...options,
    onPes: (pid, streamType, pts, dts, data) => packets.push({ pid, streamType, pts, dts, data }),
    onTrack: (pid, streamType) => tracks.push([pid, streamType]),
    onError: code => errors.push(code),
  })
  return { stream, packets, tracks, errors }
}

describe('transport stream', () => {
  it('从任意块边界还原交错 PID 和跨 TS 包的 33 位时间戳', () => {
    const { stream, packets, tracks, errors } = capture()
    const video = Uint8Array.from({ length: 383 }, (_, i) => i & 0xFF)
    const pts = 2 ** 33 - 1
    const dts = 2 ** 32 + 17
    const videoPes = pes(video, pts, dts)
    const audio = Uint8Array.of(3, 1, 4)
    const input = join(
      tables(),
      packet(VIDEO, 14, videoPes.subarray(0, 4), true),
      packet(AUDIO, 7, pes(audio, 64), true),
      packet(VIDEO, 15, videoPes.subarray(4, 12)),
      packet(VIDEO, 0, videoPes.subarray(12, 196)),
      packet(VIDEO, 1, videoPes.subarray(196, 379)),
      packet(VIDEO, 2, videoPes.subarray(379)),
    )
    for (let offset = 0; offset < input.length; offset += 61) {
      const chunk = input.slice(offset, offset + 61)
      stream.push(chunk)
      chunk.fill(0)
    }
    stream.flush()

    expect(stream.currentProgramPID).toBe(PMT)
    expect(tracks).toEqual([[VIDEO, AVC], [AUDIO, AAC]])
    expect(packets).toEqual([
      { pid: AUDIO, streamType: AAC, pts: 64, dts: 64, data: audio },
      { pid: VIDEO, streamType: AVC, pts, dts, data: video },
    ])
    expect(errors).toEqual([])
  })

  it('读取跨包 PAT 和 PMT，以及指针前后的连续 section', () => {
    const { stream, packets, tracks, errors } = capture()
    const patSection = pat()
    const programInfo = [0x80, 178, ...new Uint8Array(178).fill(1)]
    const pmtSection = pmt([[VIDEO, AVC], [AUDIO, AAC]], programInfo)
    const replacement = pmt([[VIDEO, AVC]], [], 1)
    const endOfSection = pmtSection.subarray(183)
    const video = Uint8Array.of(7)
    stream.push(join(
      packet(0, 0, join(Uint8Array.of(0), patSection.subarray(0, 2)), true),
      packet(0, 1, patSection.subarray(2)),
      packet(PMT, 0, join(Uint8Array.of(0), pmtSection.subarray(0, 183)), true),
      packet(PMT, 1, join(Uint8Array.of(endOfSection.length), endOfSection, replacement), true),
      packet(AUDIO, 0, pes(Uint8Array.of(8), 90_000), true),
      packet(VIDEO, 0, pes(video, 90_000), true),
    ))

    expect(tracks).toEqual([[VIDEO, AVC], [AUDIO, AAC]])
    expect(packets.map(({ data }) => data)).toEqual([video])
    expect(errors).toEqual([])
  })

  it('在 AVC 模式跳过其他轨道，并在 flush 交付并保留原始数据', () => {
    const { stream, packets, tracks, errors } = capture({ videoOnly: true })
    const first = Uint8Array.of(1, 2)
    const last = Uint8Array.of(4, 5)
    const input = join(
      tables(),
      packet(VIDEO, 12, pes(first, 100, 100, false), true),
      packet(AUDIO, 0, pes(Uint8Array.of(3), 200), true),
      packet(VIDEO, 13, pes(last, 300, 300, false), true),
    )
    stream.push(input)
    input.fill(0)
    expect(packets.map(({ data }) => data)).toEqual([first])

    stream.flush()
    stream.flush()
    expect(packets.map(({ data }) => data)).toEqual([first, last])
    expect(tracks).toEqual([[VIDEO, AVC], [AUDIO, AAC]])

    const next = Uint8Array.of(6, 7)
    stream.reset(true)
    expect(stream.currentProgramPID).toBe(PMT)
    stream.push(packet(VIDEO, 0, pes(next, 400), true))
    expect(packets.map(({ data }) => data)).toEqual([first, last, next])
    stream.reset()
    expect(stream.currentProgramPID).toBe(-1)
    stream.push(packet(VIDEO, 1, pes(Uint8Array.of(8), 500), true))
    expect(packets).toHaveLength(3)
    expect(errors).toEqual([])
  })

  it('可在下一 PES 起点或 flush 才交付定长 PES', () => {
    const { stream, packets, errors } = capture({ videoOnly: true, deferBoundedPes: true })
    const first = Uint8Array.of(5)
    const last = Uint8Array.of(7)
    stream.push(join(tables(), packet(VIDEO, 0, pes(first, 17), true)))
    expect(packets).toEqual([])

    stream.push(packet(VIDEO, 1, pes(last, 18), true))
    expect(packets.map(({ data }) => data)).toEqual([first])

    stream.flush()
    expect(packets.map(({ data }) => data)).toEqual([first, last])
    expect(errors).toEqual([])
  })

  it('拼接连续 TS 包时保留每个 payload，并跳过所有包头', () => {
    const { stream, packets, errors } = capture({ videoOnly: true })
    const video = Uint8Array.from({ length: 1377 }, (_, i) => i % 239)
    const videoPes = pes(video, 60, 60, false)
    const videoPackets: Uint8Array[] = []
    for (let offset = 0; offset < videoPes.length; offset += 184)
      videoPackets.push(packet(VIDEO, (15 + videoPackets.length) & 0x0F, videoPes.subarray(offset, offset + 184), offset === 0))
    const input = join(tables(), ...videoPackets)
    stream.push(input.subarray(0, 188 * 6 + 7))
    stream.push(input.subarray(188 * 6 + 7))
    stream.flush()

    expect(packets.map(({ data }) => data)).toEqual([video])
    expect(errors).toEqual([])
  })

  it.each([false, true])('跨输入拼接 PES 和 TS 头并保留已交付的视图，移交所有权为 %s', (takeOwnership) => {
    const { stream, packets, errors } = capture({ videoOnly: true })
    const first = Uint8Array.from({ length: 5100 }, (_, i) => i % 241)
    const last = Uint8Array.from({ length: 8800 }, (_, i) => i % 181)
    const firstPackets = packetize(VIDEO, pes(first, 60, 60, false))
    const lastPes = pes(last, 61, 61, false)
    const lastCounter = firstPackets.length & 0x0F
    const input = join(
      tables(),
      ...firstPackets,
      packet(VIDEO, lastCounter, lastPes.subarray(0, 5), true),
      ...packetize(VIDEO, lastPes.subarray(5), (lastCounter + 1) & 0x0F, false),
    )
    const split = (3 + firstPackets.length) * 188 + 2
    const head = input.slice(0, split)
    const tail = input.slice(split)
    stream.push(head, takeOwnership)
    expect(packets.map(({ data }) => data)).toEqual([first])
    expect(stream.hasPendingPacket).toBe(true)
    stream.push(tail, takeOwnership)
    stream.flush()
    stream.reset()

    if (!takeOwnership) {
      expect(head).toEqual(input.subarray(0, split))
      expect(tail).toEqual(input.subarray(split))
    }
    expect(packets.map(({ data }) => data)).toEqual([first, last])
    expect(errors).toEqual([])
  })

  it('移交的输入在回调抛错并重置后仍保留已交付的数据', () => {
    const first = Uint8Array.from({ length: 4700 }, (_, i) => i % 251)
    const next = Uint8Array.of(1, 0, 1)
    const delivered: Uint8Array[] = []
    const stream = new TransportStream({
      videoOnly: true,
      onPes: (_pid, _type, _pts, _dts, data) => {
        delivered.push(data)
        if (delivered.length === 1)
          throw new Error('停止本次输入')
      },
    })
    expect(() => stream.push(join(tables(), ...packetize(VIDEO, pes(first, 60))), true)).toThrow('停止本次输入')
    stream.reset(true)
    stream.push(packet(VIDEO, 0, pes(next, 61), true), true)
    stream.flush()

    expect(delivered).toEqual([first, next])
  })

  it('移交的输入仍按 PID 隔离交错的 AVC PES', () => {
    const { stream, packets, errors } = capture({ videoOnly: true })
    const secondary = 0x120
    const first = new Uint8Array(3600).fill(0xF1)
    const second = new Uint8Array(3600).fill(0xB4)
    const firstPackets = packetize(VIDEO, pes(first, 60, 60, false))
    const secondPackets = packetize(secondary, pes(second, 61, 61, false))
    const input = join(
      packet(0, 0, join(Uint8Array.of(0), pat()), true),
      packet(PMT, 0, join(Uint8Array.of(0), pmt([[VIDEO, AVC], [secondary, AVC]])), true),
      ...firstPackets.flatMap((video, index) => [video, secondPackets[index]]),
    )
    stream.push(input, true)
    stream.flush()

    expect(packets.map(({ pid, data }) => [pid, data])).toEqual([[VIDEO, first], [secondary, second]])
    expect(errors).toEqual([])
  })

  it('可以按 PES 起点排序，丢弃截断队首后仍交付其他 PID', () => {
    const { stream, packets, errors } = capture({ preservePesOrder: true })
    const video = Uint8Array.from({ length: 255 }, (_, i) => i)
    const audio = Uint8Array.of(7)
    const videoPes = pes(video, 17)
    const first = packet(VIDEO, 0, videoPes.subarray(0, 184), true)
    stream.push(join(tables(), first, packet(AUDIO, 0, pes(audio, 18), true)))
    expect(packets).toEqual([])

    stream.push(packet(VIDEO, 1, videoPes.subarray(184)))
    expect(packets.map(({ data }) => data)).toEqual([video, audio])

    const nextAudio = Uint8Array.of(9)
    stream.push(join(
      packet(VIDEO, 2, videoPes.subarray(0, 184), true),
      packet(AUDIO, 1, pes(nextAudio, 19), true),
      packet(VIDEO, 4, videoPes.subarray(184)),
    ))
    expect(packets.map(({ data }) => data)).toEqual([video, audio, nextAudio])
    expect(errors).toEqual([2])
  })

  it('在 PMT 姗姗来迟时恢复先前确认的 PES 和跨块数据', () => {
    const { stream, packets, errors } = capture({ videoOnly: true })
    const video = Uint8Array.from({ length: 220 }, (_, i) => i)
    const first = pes(video, 17)
    const next = Uint8Array.of(5)
    const early = join(
      packet(VIDEO, 0, first.subarray(0, 184), true),
      packet(AUDIO, 0, pes(Uint8Array.of(2), 18), true),
      packet(VIDEO, 1, first.subarray(184)),
    )
    stream.push(early.subarray(0, 199))
    stream.push(early.subarray(199))
    early.fill(0)
    expect(packets).toEqual([])
    stream.push(join(tables(), packet(VIDEO, 2, pes(next, 19), true)))

    expect(packets.map(({ data }) => data)).toEqual([video, next])
    expect(errors).toEqual([])
  })

  it('手动模式中的 PSI 先于包回调生效，PES payload 只由回调中的管道提交', () => {
    const seen: [number, boolean][] = []
    const delivered: Uint8Array[] = []
    const expected = Uint8Array.of(1, 2)
    const stream = new TransportStream({
      manualPes: true,
      onPes: (_pid, _type, _pts, _dts, payload) => delivered.push(payload),
      onPacket: (bytes, offset, accepted) => {
        const pid = ((bytes[offset + 1] & 0x1F) << 8) | bytes[offset + 2]
        seen.push([pid, accepted])
        expect(stream.currentProgramPID).toBe(PMT)
        if (accepted)
          stream.pushPesPayload(pid, true, bytes.subarray(offset + 5 + bytes[offset + 4], offset + 188))
      },
    })
    const video = packet(VIDEO, 0, pes(expected, 17), true)
    stream.push(join(tables(), video, video, packet(VIDEO, 0, new Uint8Array(0))))

    expect(seen).toEqual([[0, false], [PMT, false], [VIDEO, true], [VIDEO, false], [VIDEO, false]])
    expect(delivered).toEqual([expected])
  })

  it('手动模式在不同 PID 的下一起点交付上一条完整定长 PES', () => {
    const packets: Uint8Array[] = []
    const stream = new TransportStream({
      manualPes: true,
      deferBoundedPes: true,
      preservePesOrder: true,
      onPes: (_pid, _type, _pts, _dts, data) => packets.push(data),
    })
    const video = Uint8Array.of(1)
    const audio = Uint8Array.of(2)
    stream.push(tables())
    stream.pushPesPayload(VIDEO, true, pes(video, 17))
    expect(packets).toEqual([])

    stream.pushPesPayload(AUDIO, true, pes(audio, 18))
    expect(packets).toEqual([video])
    stream.flushPes()
    expect(packets).toEqual([video, audio])
  })

  it('公开所有有效传输包，并报告 PMT 中删掉和换类型的 PID', () => {
    const received: number[] = []
    const removed: number[] = []
    const tracks: [number, number][] = []
    const stream = new TransportStream({
      videoOnly: true,
      onPes: () => {},
      onTrack: (pid, type) => tracks.push([pid, type]),
      onRemoveTrack: pid => removed.push(pid),
      onPacket: (bytes, offset) => received.push(((bytes[offset + 1] & 0x1F) << 8) | bytes[offset + 2]),
    })
    stream.push(join(
      tables(),
      packet(AUDIO, 0, new Uint8Array(0)),
      packet(0x1FFF, 0, new Uint8Array(184)),
      packet(PMT, 1, join(Uint8Array.of(0), pmt([[VIDEO, AAC]], [], 1)), true),
    ))

    expect(received).toEqual([0, PMT, AUDIO, 0x1FFF, PMT])
    expect(removed).toEqual([VIDEO, AUDIO])
    expect(tracks).toEqual([[VIDEO, AVC], [AUDIO, AAC], [VIDEO, AAC]])
  })

  it('容纳 adaptation-only 包和重复包，并在出现计数器缺口后恢复', () => {
    const { stream, packets, errors } = capture()
    const video = Uint8Array.from({ length: 220 }, (_, i) => i)
    const full = pes(video, 17)
    const head = packet(VIDEO, 0, full.subarray(0, 184), true)
    const truncated = packet(VIDEO, 2, full.subarray(0, 184), true)
    const next = Uint8Array.of(5)
    stream.push(join(
      tables(),
      head,
      packet(VIDEO, 0, new Uint8Array(0)),
      head,
      packet(VIDEO, 1, full.subarray(184)),
      truncated,
      packet(VIDEO, 4, full.subarray(184)),
      packet(VIDEO, 5, pes(next, 19), true),
    ))
    stream.flush()

    expect(packets.map(({ data }) => data)).toEqual([video, next])
    expect(errors).toEqual([2])
  })

  it('跳过坏包，在下一同步边界和 PES 起点恢复', () => {
    const { stream, packets, errors } = capture()
    const first = Uint8Array.of(1)
    const last = Uint8Array.of(9)
    const malformed = packet(VIDEO, 1, pes(Uint8Array.of(2), 18), true)
    malformed[4] = 0xFF
    const input = join(
      tables(),
      packet(VIDEO, 0, pes(first, 17), true),
      malformed,
      Uint8Array.of(0x99, 0x47, 0xFF, 0xFF, 0xFF, 0x01),
      packet(VIDEO, 2, pes(last, 19), true),
      packet(0x1FFF, 0, new Uint8Array(184)),
    )
    stream.push(input.subarray(0, 188 * 4 + 9))
    stream.push(input.subarray(188 * 4 + 9))
    stream.flush()

    expect(packets.map(({ data }) => data)).toEqual([first, last])
    expect(errors).toEqual([2, 2])
  })

  it('限制声明长度，丢弃截断的 PES 与传输包', () => {
    const { stream, packets, errors } = capture()
    const expected = Uint8Array.of(1, 2)
    const paddedPayload = new Uint8Array(184).fill(0xFF)
    paddedPayload.set(pes(expected, 23))
    const truncated = pes(Uint8Array.of(4, 5, 6), 24).subarray(0, 14)
    stream.push(join(
      tables(),
      packet(VIDEO, 0, paddedPayload, true),
      packet(VIDEO, 1, truncated, true),
      packet(VIDEO, 2, pes(Uint8Array.of(7), 25), true).subarray(0, 50),
    ))
    stream.flush()
    stream.flush()

    expect(packets.map(({ data }) => data)).toEqual([expected])
    expect(errors).toEqual([2, 2])
  })
})

it('限制未闭合 PES 的累计长度，遇下一个起始包可继续解析', () => {
  const { stream, packets, errors } = capture()
  stream.push(tables())
  const block = new Uint8Array(1024 * 1024)
  stream.pushPesPayload(VIDEO, true, pes(Uint8Array.of(1), 0, 0, false))
  for (let i = 0; i < 32; i++)
    stream.pushPesPayload(VIDEO, false, block)
  expect(errors).toEqual([2])
  stream.pushPesPayload(VIDEO, true, pes(Uint8Array.of(2), 90_000))
  stream.flush()
  expect(packets).toMatchObject([{ data: Uint8Array.of(2) }])
})
