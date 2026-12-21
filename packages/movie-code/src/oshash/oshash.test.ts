import { describe, expect, it, vi } from 'vitest'
import { calculateOshash, computeHttpRangeOshash } from './index.ts'

const chunkSize = 64 * 1024
const encoder = new TextEncoder()
const tail = encoder.encode('this is dumb')
const twoChunks = new Uint8Array(2 * chunkSize)
twoChunks.set(tail, twoChunks.length - tail.length)

describe('calculateOshash', () => {
  // https://github.com/stashapp/stash/blob/87cea80e7bac5d4a842bdb7511aa63d09e5fb284/pkg/hash/oshash/oshash_test.go
  it.each([
    ['跨越两个窗口', encoder.encode('this is a test'.repeat(2 ** 15)), '6a0eba04654d0b9b'],
    ['不足一个窗口且未按 8 字节对齐', encoder.encode('hello world'), 'd3e392dee38cd4df'],
    ['恰好两个窗口', twoChunks, 'd5d6ddd820756920'],
  ] as const)('匹配 Stash 上游向量（%s）', async (_, bytes, expected) => {
    const padded = new Uint8Array(bytes.byteLength + 2)
    padded.set(bytes, 1)
    await expect(calculateOshash({
      size: bytes.byteLength,
      read: async (offset, length) => padded.subarray(1 + offset, 1 + offset + length),
    })).resolves.toBe(expected)
  })

  it('以无符号 64 位求和并补齐 16 位十六进制', async () => {
    const bytes = new Uint8Array(16).fill(0xFF)
    const hash = await calculateOshash({ size: bytes.length, read: async () => bytes })
    expect(hash).toBe('000000000000000c')
  })

  it('只读取巨大文件首尾各 64 KiB，保留精确偏移', async () => {
    const size = Number.MAX_SAFE_INTEGER
    const read = vi.fn(async () => new Uint8Array(chunkSize))
    await expect(calculateOshash({ size, read })).resolves.toBe('001fffffffffffff')
    expect(read.mock.calls).toEqual([[0, chunkSize], [size - chunkSize, chunkSize]])
  })

  it.each([0, 8, 9.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])('拒绝不可计算的文件大小 %s', async (size) => {
    const read = vi.fn(async () => new Uint8Array(8))
    await expect(calculateOshash({ size, read })).rejects.toBeInstanceOf(RangeError)
    expect(read).not.toHaveBeenCalled()
  })

  it('拒绝截断的分片', async () => {
    const read = vi.fn(async () => new Uint8Array(8)).mockResolvedValueOnce(new Uint8Array(7))
    await expect(calculateOshash({ size: 11, read })).rejects.toBeInstanceOf(RangeError)
  })
})

describe('computeHttpRangeOshash', () => {
  const size = 5 * 1024 ** 3 + 7
  const tailOffset = size - chunkSize

  function partialResponse(offset: number, value: number) {
    const bytes = new Uint8Array(chunkSize)
    bytes[0] = value
    return new Response(bytes, {
      status: 206,
      headers: { 'Content-Range': `bytes ${offset}-${offset + chunkSize - 1}/${size}` },
    })
  }

  it('请求首尾两个 HTTP 206 分片并计算正确 OSHASH', async () => {
    const signal = new AbortController().signal
    const transport = vi.fn()
      .mockResolvedValueOnce(partialResponse(0, 1))
      .mockResolvedValueOnce(partialResponse(tailOffset, 2))

    await expect(computeHttpRangeOshash(size, transport, signal)).resolves.toBe('000000014000000a')
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport).toHaveBeenNthCalledWith(1, {
      offset: 0,
      end: chunkSize - 1,
      length: chunkSize,
      range: `bytes=0-${chunkSize - 1}`,
    }, signal)
    expect(transport).toHaveBeenNthCalledWith(2, {
      offset: tailOffset,
      end: size - 1,
      length: chunkSize,
      range: `bytes=${tailOffset}-${size - 1}`,
    }, signal)
  })

  it('跨域响应未暴露 Content-Range 时以 Content-Length 兜底校验 206 分片', async () => {
    const corsResponse = new Response(new Uint8Array(chunkSize), {
      status: 206,
      headers: { 'Content-Length': String(chunkSize) },
    })
    Object.defineProperty(corsResponse, 'type', { value: 'cors' })
    const transport = vi.fn()
      .mockResolvedValueOnce(corsResponse)
      .mockResolvedValueOnce(partialResponse(tailOffset, 2))

    await expect(computeHttpRangeOshash(size, transport, new AbortController().signal)).resolves.toBe('0000000140000009')
  })

  it('非 CORS 响应缺少 Content-Range 时即使 Content-Length 匹配也拒绝', async () => {
    const transport = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(chunkSize), {
      status: 206,
      headers: { 'Content-Length': String(chunkSize) },
    }))

    await expect(computeHttpRangeOshash(size, transport, new AbortController().signal))
      .rejects
      .toThrow('OSHASH 文件分片响应无效（HTTP 206）')
  })

  it.each([
    ['缺少范围', undefined, chunkSize],
    ['范围起点不符', `bytes 1-${chunkSize - 1}/${size}`, chunkSize],
    ['范围终点不符', `bytes 0-${chunkSize}/${size}`, chunkSize],
    ['范围总大小不符', `bytes 0-${chunkSize - 1}/${size + 1}`, chunkSize],
    ['分片长度不符', `bytes 0-${chunkSize - 1}/${size}`, chunkSize - 1],
  ] as const)('拒绝 %s', async (_, range, byteLength) => {
    const headers = range ? { 'Content-Range': range } : undefined
    const transport = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(byteLength), { status: 206, headers }))

    await expect(computeHttpRangeOshash(size, transport, new AbortController().signal)).rejects.toBeInstanceOf(Error)
    expect(transport).toHaveBeenCalledOnce()
  })

  it.each([200, 206])('忽略 Range 或分片超限时取消未读完的流，HTTP %i', async (status) => {
    const cancel = vi.fn()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(chunkSize))
        controller.enqueue(new Uint8Array(1))
      },
      cancel,
    })
    const transport = vi.fn().mockResolvedValueOnce(new Response(stream, {
      status,
      headers: { 'Content-Range': `bytes 0-${chunkSize - 1}/${size}` },
    }))

    await expect(computeHttpRangeOshash(size, transport, new AbortController().signal)).rejects.toThrow()
    expect(cancel).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledOnce()
  })

  it('入口或读取期间取消时立即终止且不发后续请求', async () => {
    const aborted = new AbortController()
    const reason = new DOMException('已取消', 'AbortError')
    aborted.abort(reason)
    const unusedTransport = vi.fn()
    await expect(computeHttpRangeOshash(size, unusedTransport, aborted.signal)).rejects.toBe(reason)
    expect(unusedTransport).not.toHaveBeenCalled()

    const midController = new AbortController()
    const midTransport = vi.fn().mockImplementationOnce(async () => {
      midController.abort(reason)
      return partialResponse(0, 1)
    })
    await expect(computeHttpRangeOshash(size, midTransport, midController.signal)).rejects.toBe(reason)
    expect(midTransport).toHaveBeenCalledOnce()
  })
})
