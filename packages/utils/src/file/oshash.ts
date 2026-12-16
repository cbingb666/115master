const CHUNK_SIZE = 64 * 1024

export async function calculateOshash(source: {
  size: number
  read: (offset: number, length: number) => Promise<Uint8Array>
}): Promise<string> {
  const { size } = source
  if (!Number.isSafeInteger(size) || size <= 8)
    throw new RangeError('OSHASH 需要大于 8 字节的安全整数文件大小')

  const length = Math.min(CHUNK_SIZE, size - size % 8)
  let hash = BigInt(size)
  for (const offset of [0, size - length]) {
    const bytes = await source.read(offset, length)
    if (bytes.byteLength !== length)
      throw new RangeError('OSHASH 文件分片长度不匹配')

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i < length; i += 8)
      hash += view.getBigUint64(i, true)
  }
  return BigInt.asUintN(64, hash).toString(16).padStart(16, '0')
}
