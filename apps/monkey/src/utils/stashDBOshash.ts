import { file } from '@115master/utils'
import { setVideoCookie } from '@/pages/video'
import { drive115 } from '@/utils/drive115Instance'
import { parseResourceUrl } from '@/utils/resourceUrl'

export async function calculateStashDBOshash(
  { pickCode, size }: { pickCode: string, size: number },
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  if (!pickCode.trim())
    throw new Error('缺少文件提取码，请刷新文件列表后重试')
  if (!Number.isSafeInteger(size) || size <= 8)
    throw new RangeError('OSHASH 需要大于 8 字节的安全整数文件大小')

  const result = await drive115.video.getFileDownloadUrl(pickCode, signal)
  signal.throwIfAborted()
  if (result.file_size !== undefined && Number(result.file_size) !== size)
    throw new RangeError('文件大小已变化，请刷新文件列表后重试')

  const url = parseResourceUrl(result.url.url)
  const isVideoCdn = url.protocol === 'https:' && (url.hostname === '115cdn.net' || url.hostname.endsWith('.115cdn.net'))
  const authCookie = isVideoCdn ? result.url.auth_cookie : undefined
  if (authCookie) {
    await setVideoCookie({
      name: authCookie.name,
      value: authCookie.value,
      expirationDate: Number(authCookie.expire),
    }, signal)
  }

  return file.calculateOshash({
    size,
    async read(offset, length) {
      signal.throwIfAborted()
      const end = offset + length - 1
      const response = await fetch(url.href, {
        signal,
        headers: { Range: `bytes=${offset}-${end}` },
        credentials: authCookie ? 'include' : 'same-origin',
      })
      const range = response.headers.get('content-range')
      const matchesRange = range === null && response.type === 'cors'
        ? Number(response.headers.get('content-length')) === length
        : range?.toLowerCase() === `bytes ${offset}-${end}/${size}`
      if (response.status !== 206 || !matchesRange || !response.body) {
        await response.body?.cancel()
        throw new Error(`OSHASH 文件分片响应无效（HTTP ${response.status}）`)
      }
      return readChunk(response.body, length, signal)
    },
  })
}

async function readChunk(body: ReadableStream<Uint8Array>, length: number, signal: AbortSignal) {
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
