import { computeHttpRangeOshash } from '@115master/movie-code'
import { GM_info } from 'vite-plugin-monkey/dist/client'
import { setVideoCookie } from '@/pages/video'
import { originalSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseResourceUrl } from '@/utils/resourceUrl'

export interface CalculateDriveOshashOptions {
  /** 调用语义：前台看片传 'playback'，影库后台传 'background'（严格与看片冷却域和弹窗隔离） */
  mode?: 'playback' | 'background'
}

/**
 * 115 / ScriptCat / GM 平台传输薄适配器：
 * 负责解析 115 原画直链、按需安装视频 CDN 授权 Cookie 并在跨域失败或 ScriptCat 环境下切至 GM Range 请求，
 * HTTP 206 范围校验与首尾 64 KiB 限长计算委托给 @115master/movie-code 的 computeHttpRangeOshash。
 */
export async function calculateDriveOshash(
  { pickCode, size }: { pickCode: string, size: number },
  signal: AbortSignal,
  options: CalculateDriveOshashOptions = {},
): Promise<string> {
  signal.throwIfAborted()
  if (!pickCode.trim())
    throw new Error('缺少文件提取码，请刷新文件列表后重试')
  if (!Number.isSafeInteger(size) || size <= 8)
    throw new RangeError('OSHASH 需要大于 8 字节的安全整数文件大小')

  const mode = options.mode ?? 'playback'
  const result = await originalSourceRequests.get(pickCode, mode, signal)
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

  return computeHttpRangeOshash(size, async ({ range, length }, activeSignal) => {
    const headers = { Range: range }
    if (!useGM) {
      try {
        return await fetch(url.href, { signal: activeSignal, headers, credentials })
      }
      catch (error) {
        activeSignal.throwIfAborted()
        if (!canUseGM || !(error instanceof TypeError))
          throw error
        useGM = true
      }
    }

    try {
      return await GMRequestInstance.get(url.href, {
        signal: activeSignal,
        headers,
        credentials: cookie ? 'omit' : credentials,
        ...(cookie ? { cookie } : {}),
        responseType: 'arraybuffer',
        redirect: useScriptCatGM ? 'error' : 'follow',
        maxResponseBytes: length,
      })
    }
    catch (error) {
      activeSignal.throwIfAborted()
      if (error instanceof RangeError)
        throw new RangeError('OSHASH 文件分片超出请求范围')
      throw new Error('OSHASH 文件分片请求失败，请重试')
    }
  }, signal)
}
