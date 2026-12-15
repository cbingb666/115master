import { file } from '@115master/utils'
import { GM_info } from 'vite-plugin-monkey/dist/client'
import { setVideoCookie } from '@/pages/video'
import { originalSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { GMRequestInstance } from '@/utils/request/gmRequest'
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

  const result = await originalSourceRequests.get(pickCode, 'playback', signal)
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

  const canUseGM = (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== globalThis.location?.origin
  const useScriptCatGM = canUseGM && isVideoCdn && GM_info?.scriptHandler === 'ScriptCat'
  const cookie = useScriptCatGM && authCookie ? `${authCookie.name}=${authCookie.value}` : undefined
  const credentials = authCookie || useScriptCatGM ? 'include' : 'same-origin'
  let useGM = useScriptCatGM

  async function requestRange(range: string, length: number) {
    const headers = { Range: range }
    if (!useGM) {
      try {
        return await fetch(url.href, { signal, headers, credentials })
      }
      catch (error) {
        signal.throwIfAborted()
        if (!canUseGM || !(error instanceof TypeError))
          throw error
        useGM = true
      }
    }

    try {
      return await GMRequestInstance.get(url.href, {
        signal,
        headers,
        credentials: cookie ? 'omit' : credentials,
        ...(cookie ? { cookie } : {}),
        responseType: 'arraybuffer',
        redirect: useScriptCatGM ? 'error' : 'follow',
        maxResponseBytes: length,
      })
    }
    catch (error) {
      signal.throwIfAborted()
      if (error instanceof RangeError)
        throw new RangeError('OSHASH 文件分片超出请求范围')
      throw new Error('OSHASH 文件分片请求失败，请重试')
    }
  }

  return file.calculateOshash({
    size,
    async read(offset, length) {
      signal.throwIfAborted()
      const end = offset + length - 1
      const response = await requestRange(`bytes=${offset}-${end}`, length)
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
