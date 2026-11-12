import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import type { DownloadResult, M3u8Item } from './model.ts'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'
import { normalizeResponse } from '../../core/response.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { QUALITY_CODE_MAP } from './constant.ts'
import { DownloadResultSchema } from './schema.ts'
import { getXUrl } from './url.ts'

/**
 * 视频相关 API
 */
export class VideoApiClient extends BaseApiClient {
  /** 获取原文件地址 (普通下载，有限制下载大小) */
  async webApiFilesDownload(pickcode: string, signal?: AbortSignal): Promise<DownloadResult> {
    const res = await this.handle<Res.FilesDownload>(
      this.fetchRequest.get(
        new URL(`/files/download?pickcode=${pickcode}`, URL_115.WEB_API).href,
        { signal },
      ).then(r => r.json()),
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
  ): Promise<DownloadResult> {
    const { tm, encoded, encodedData: data } = this.proApiEncodeData({ pickcode })

    const result = await this.guard(this.postDecoded(
      new URL(`/app/chrome/downurl?t=${tm}&c=9999`, URL_115.PRO_API).href,
      { body: data },
      async (response, observe) => {
        const payload: unknown = await response.json()
        observe(payload)
        const res = normalizeResponse<Res.FilesAppChromeDownurl>(payload)
        if (!res.state)
          throw new Drive115Error('获取下载地址失败', Drive115ErrorCode.Unknown)

        return JSON.parse(this.crypto115.m115_decode(res.data, encoded.key)) as Record<string, unknown>
      },
    ))
    const entry = Object.entries(result)[0]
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
      ).then(r => r.json()),
    )
  }

  /** 获取 m3u8 根 url */
  getM3u8Url(pickcode: string): string {
    return new URL(`/api/video/m3u8/${pickcode}.m3u8`, URL_115.NORMAL).href
  }

  /** 解析 m3u8 列表 */
  async getM3u8Info(url: string, signal?: AbortSignal): Promise<M3u8Item[]> {
    signal?.throwIfAborted()
    const response = await this.fetchRequest.get(url, {
      signal,
      headers: {
        'Content-Type': 'application/json',
      },
    })

    signal?.throwIfAborted()
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Drive115Error(
        `视频播放源加载失败（HTTP ${response.status}）`,
        Drive115ErrorCode.NetworkError,
        { url, statusCode: response.status, retryable: true },
      )
    }

    const htmlText = (await response.text()).trim()
    signal?.throwIfAborted()
    const unavailableSource = () => new Drive115Error(
      '未获取到可用的视频播放源',
      Drive115ErrorCode.DecodeError,
      { url },
    )
    if (!htmlText.startsWith('#EXTM3U')) {
      let res: unknown
      try {
        res = JSON.parse(htmlText)
      }
      catch {
        throw unavailableSource()
      }

      if (res && typeof res === 'object')
        await this.handle<Res.VideoM3u8>(Promise.resolve(res))
      throw unavailableSource()
    }
    const lines = htmlText.split('\n')
    const m3u8List: M3u8Item[] = []

    htmlText.split('\n').forEach((line, index) => {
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
            quality:
              QUALITY_CODE_MAP[name as unknown as keyof typeof QUALITY_CODE_MAP],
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

  /** 获取 m3u8 列表 */
  async getM3u8(pickcode: string, signal?: AbortSignal): Promise<M3u8Item[]> {
    const url = this.getM3u8Url(pickcode)
    return this.getM3u8Info(url, signal)
  }

  /** 获取下载地址 */
  async getFileDownloadUrl(pickcode: string): Promise<DownloadResult> {
    try {
      return await this.proPostAppChromeDownurl(pickcode)
    }
    catch (error) {
      if (this.deps.allowDownloadFallback?.(error) === false)
        throw error
      this.deps.logger?.warn('第一种获取下载链接失败')
      return await this.webApiFilesDownload(pickcode)
    }
  }
}
