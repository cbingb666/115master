import { expect, it, vi } from 'vitest'
import { calculateOshash } from './index.ts'

const chunkSize = 64 * 1024
const encoder = new TextEncoder()
const tail = encoder.encode('this is dumb')
const twoChunks = new Uint8Array(2 * chunkSize)
twoChunks.set(tail, twoChunks.length - tail.length)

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
