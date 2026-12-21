const CHUNK_SIZE = 64 * 1024

export interface HttpRangeOshashRequest {
  offset: number
  end: number
  length: number
  range: string
}

export type HttpRangeOshashTransport = (
  request: HttpRangeOshashRequest,
  signal: AbortSignal,
) => Promise<Response>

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

/**
 * 基于 HTTP 206 Range 传输计算 OSHASH：
 * 严格校验 Content-Range（CORS 响应未暴露 Content-Range 时以 Content-Length 兜底），
 * 并对 ReadableStream 做有界限长读取和 AbortSignal 取消控制。
 */
export async function computeHttpRangeOshash(
  size: number,
  transport: HttpRangeOshashTransport,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  if (!Number.isSafeInteger(size) || size <= 8)
    throw new RangeError('OSHASH 需要大于 8 字节的安全整数文件大小')

  return calculateOshash({
    size,
    async read(offset, length) {
      signal.throwIfAborted()
      const end = offset + length - 1
      const range = `bytes=${offset}-${end}`
      const response = await transport({ offset, end, length, range }, signal)
      const contentRange = response.headers.get('content-range')
      const matchesRange = contentRange === null && response.type === 'cors'
        ? Number(response.headers.get('content-length')) === length
        : contentRange?.toLowerCase() === `bytes ${offset}-${end}/${size}`
      if (response.status !== 206 || !matchesRange || !response.body) {
        await response.body?.cancel()
        throw new Error(`OSHASH 文件分片响应无效（HTTP ${response.status}）`)
      }
      return readBoundedChunk(response.body, length, signal)
    },
  })
}

async function readBoundedChunk(
  body: ReadableStream<Uint8Array>,
  length: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = body.getReader()
  const bytes = new Uint8Array(length)
  let written = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done)
        return bytes.subarray(0, written)
      if (written + value.byteLength > length)
        throw new RangeError('OSHASH 文件分片超出请求范围')
      bytes.set(value, written)
      written += value.byteLength
    }
  }
  finally {
    await reader.cancel().catch(() => {})
  }
}
