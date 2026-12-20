import type { Drive115Response } from '../../core/response.ts'
import type { HandleOptions } from '../base.ts'
import type { Req, Res } from './index.ts'
import type { DownloadResult, M3u8Item } from './model.ts'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'
import { checkWafResponse, normalizeResponse, readResponseText } from '../../core/response.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { QUALITY_CODE_MAP, TRANSCODE_BATCH_LIMIT } from './constant.ts'
import { DownloadResultSchema, TranscodeBatchFileIdsSchema, TranscodeCandidatesResponseSchema, TranscodeSubmissionResponseSchema } from './schema.ts'
import { getXUrl } from './url.ts'

const qualityByName = new Map(Object.entries(QUALITY_CODE_MAP))
for (const [name, code] of [['标清', 'SD'], ['高清', 'HD'], ['超清', 'UD'], ['原画', 'YH']] as const)
  qualityByName.set(name, QUALITY_CODE_MAP[code])

interface DownloadOptions extends HandleOptions {
  allowFallback?: boolean
}

function parseVideoJson(response: Response, text: string, requestUrl: string): unknown {
  try {
    return JSON.parse(text)
  }
  catch {
    checkWafResponse(response, text, requestUrl)
    return undefined
  }
}

async function readM3u8Text(response: Response, url: string, signal?: AbortSignal) {
  const htmlText = (await readResponseText(response, signal, url)).trim()
  if (!response.ok || !htmlText.startsWith('#EXTM3U')) {
    const payload = parseVideoJson(response, htmlText, url)
    if (payload && typeof payload === 'object')
      normalizeResponse(payload, undefined, response)
  }
  return htmlText
}

export async function parseM3u8Response(response: Response, url: string, signal?: AbortSignal) {
  return parseM3u8(response, await readM3u8Text(response, url, signal), url)
}

function parseM3u8(response: Response, htmlText: string, url: string): M3u8Item[] {
  if (!response.ok) {
    throw new Drive115Error(
      `视频播放源加载失败（HTTP ${response.status}）`,
      Drive115ErrorCode.NetworkError,
      { url, statusCode: response.status, retryable: true },
    )
  }

  const unavailableSource = () => new Drive115Error(
    '未获取到可用的视频播放源',
    Drive115ErrorCode.DecodeError,
    { url },
  )
  if (!htmlText.startsWith('#EXTM3U'))
    throw unavailableSource()
  const lines = htmlText.split('\n')
  const m3u8List: M3u8Item[] = []

  lines.forEach((line, index) => {
    if (line.includes('NAME="')) {
      const extXStreamInf = line.match(/#EXT-X-STREAM-INF/)
      if (extXStreamInf) {
        const name = line.match(/NAME="([^"]*)"/)?.[1] ?? ''
        const sourceUrl = lines[index + 1]?.trim()
        if (!sourceUrl || sourceUrl.startsWith('#') || /[<>\s]/.test(sourceUrl) || !URL.canParse(sourceUrl, url))
          return
        const parsedUrl = new URL(sourceUrl, url)
        if (!['http:', 'https:'].includes(parsedUrl.protocol))
          return
        m3u8List.push({
          name,
          quality: qualityByName.get(name) ?? 0,
          url: getXUrl(parsedUrl.href),
        })
      }
    }
  })

  if (!m3u8List.length)
    throw unavailableSource()

  // 按照 UD HD BD 排序
  m3u8List.sort((a, b) => b.quality - a.quality)
  return m3u8List
}

async function readDownloadResponse<T>(response: Response, url: string, signal?: AbortSignal, observe?: (payload: unknown) => void): Promise<Drive115Response<T>> {
  const text = await readResponseText(response, signal, url)
  const payload = parseVideoJson(response, text, url)
  if (payload !== undefined)
    observe?.(payload)
  if (response.ok)
    return normalizeResponse<T>(payload, undefined, response)

  if (payload && typeof payload === 'object')
    normalizeResponse(payload, undefined, response)
  throw new Drive115Error(`HTTP ${response.status}`, Drive115ErrorCode.NetworkError, {
    url,
    statusCode: response.status,
    retryable: response.status >= 500,
  })
}

/**
 * 视频相关 API
 */
export class VideoApiClient extends BaseApiClient {
  /** 获取原文件地址 (普通下载，有限制下载大小) */
  async webApiFilesDownload(pickcode: string, signal?: AbortSignal, options?: HandleOptions): Promise<DownloadResult> {
    signal?.throwIfAborted()
    const url = new URL(`/files/download?pickcode=${encodeURIComponent(pickcode)}`, URL_115.WEB_API).href
    const res = await this.guard(
      this.fetchRequest.get(url, { signal }).then(response => readDownloadResponse<Res.FilesDownload>(response, url, signal)),
      options,
      signal,
    )

    if (!res.state || !res.file_url) {
      throw new Drive115Error(
        '服务器返回了无效下载地址',
        Drive115ErrorCode.DecodeError,
      )
    }

    return {
      url: {
        url: res.file_url,
      },
    }
  }

  /** 获取原文件地址 (Pro 下载，无限制下载大小) */
  async proPostAppChromeDownurl(
    pickcode: string,
    signal?: AbortSignal,
    options?: HandleOptions,
  ): Promise<DownloadResult> {
    signal?.throwIfAborted()
    const { tm, encoded, encodedData: data } = this.proApiEncodeData({ pickcode })
    const url = new URL(`/app/chrome/downurl?t=${tm}&c=9999`, URL_115.PRO_API).href
    const result = await this.guard(
      this.postDecoded(url, { body: data, signal }, async (response, observe): Promise<unknown> => {
        const res = await readDownloadResponse<Res.FilesAppChromeDownurl>(response, url, signal, observe)
        if (!res.state)
          throw new Drive115Error('获取下载地址失败', Drive115ErrorCode.Unknown)

        const decoded = this.crypto115.m115_decode(res.data, encoded.key)
        try {
          return JSON.parse(decoded)
        }
        catch (cause) {
          throw new Drive115Error('下载响应的 JSON 格式无效', Drive115ErrorCode.DecodeError, { cause })
        }
      }),
      options,
      signal,
    )
    const entry = result && typeof result === 'object' ? Object.entries(result)[0] : undefined
    const value = entry?.[1]
    const parsed = DownloadResultSchema.safeParse(entry && value && typeof value === 'object'
      ? { ...value, ...(/^\d+$/.test(entry[0]) ? { file_id: entry[0] } : {}) }
      : value)
    if (!parsed.success) {
      throw new Drive115Error(
        'Invalid download response',
        Drive115ErrorCode.DecodeError,
        { cause: parsed.error },
      )
    }

    return parsed.data
  }

  /** 获取视频文件信息 */
  async getFilesVideo(params: Req.GetFilesVideo, signal?: AbortSignal): Promise<Drive115Response<Res.FilesVideo>> {
    return this.handle<Res.FilesVideo>(
      this.fetchRequest.get(
        new URL('/files/video', URL_115.WEB_API).href,
        { params, signal },
      ),
      undefined,
      { signal },
    )
  }

  /** 使用 VIP 权益或枫币提交单个视频的转码加速。 */
  async accelerateTranscode(params: Req.AccelerateTranscode, signal?: AbortSignal): Promise<Drive115Response<Res.TranscodeSubmission>> {
    const { op, pickcode, sha1 } = params
    return this.submitTranscode('/?ct=play&ac=push', { op, pickcode, sha1 }, signal)
  }

  /** 查询视频所在目录中的未转码候选文件。 */
  async getTranscodeCandidates(params: Req.GetTranscodeCandidates, signal?: AbortSignal): Promise<Drive115Response<Res.TranscodeCandidates>> {
    return this.handle(
      this.fetchRequest.post(
        new URL('/files/is_transcoded', URL_115.WEB_API).href,
        { data: { pick_code: params.pick_code }, signal },
      ),
      TranscodeCandidatesResponseSchema,
      { signal },
    )
  }

  /** 使用 VIP 权益批量提交转码加速。 */
  async batchAccelerateTranscode(params: Req.BatchAccelerateTranscode, signal?: AbortSignal): Promise<Drive115Response<Res.TranscodeSubmission>> {
    const fileIds = TranscodeBatchFileIdsSchema.safeParse(params.file_ids)
    if (!fileIds.success) {
      throw new Drive115Error(
        `批量转码加速需要 1 至 ${TRANSCODE_BATCH_LIMIT} 个十进制文件 ID 字符串`,
        Drive115ErrorCode.Unknown,
        { cause: fileIds.error },
      )
    }
    return this.submitTranscode('/?ctl=play&ac=batch_push', { file_ids: fileIds.data.join(',') }, signal)
  }

  /** 获取 m3u8 根 url */
  getM3u8Url(pickcode: string): string {
    return new URL(`/api/video/m3u8/${encodeURIComponent(pickcode)}.m3u8`, URL_115.NORMAL).href
  }

  /** 解析 m3u8 列表 */
  async getM3u8Info(url: string, signal?: AbortSignal, options?: HandleOptions): Promise<M3u8Item[]> {
    signal?.throwIfAborted()
    const request = this.fetchRequest.get(url, {
      signal,
      headers: {
        'Content-Type': 'application/json',
      },
    }).then(async (response) => {
      const htmlText = await readM3u8Text(response, url, signal)
      return { response, htmlText }
    })
    const { response, htmlText } = await this.guard(request, options, signal)

    signal?.throwIfAborted()
    return parseM3u8(response, htmlText, url)
  }

  /** 获取 m3u8 列表 */
  async getM3u8(pickcode: string, signal?: AbortSignal, options?: HandleOptions): Promise<M3u8Item[]> {
    const url = this.getM3u8Url(pickcode)
    return this.getM3u8Info(url, signal, options)
  }

  /** 获取下载地址 */
  async getFileDownloadUrl(pickcode: string, signal?: AbortSignal, options?: DownloadOptions): Promise<DownloadResult> {
    signal?.throwIfAborted()
    try {
      return await this.proPostAppChromeDownurl(pickcode, signal, options)
    }
    catch (error) {
      signal?.throwIfAborted()
      if (options?.allowFallback === false)
        throw error
      if (error instanceof Drive115Error && (
        error.code === Drive115ErrorCode.RateLimited || error.action === 'relogin' || error.action === 'verify'
      )) {
        throw error
      }
      if (this.deps.allowDownloadFallback?.(error) === false)
        throw error
      this.deps.logger?.warn('第一种获取下载链接失败')
      return await this.webApiFilesDownload(pickcode, signal, options)
    }
  }

  private async submitTranscode(path: string, data: Record<string, string>, signal?: AbortSignal): Promise<Drive115Response<Res.TranscodeSubmission>> {
    return this.handle(
      this.fetchRequest.post(
        new URL(path, URL_115.NORMAL).href,
        { data, signal },
      ),
      TranscodeSubmissionResponseSchema,
      { signal },
    )
  }
}
