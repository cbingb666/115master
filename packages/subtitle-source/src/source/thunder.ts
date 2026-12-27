import type { SubtitleDeps, SubtitleSearchOptions } from '../types.ts'
import md5 from 'blueimp-md5'
import { requestSubtitle } from './request.ts'

const searchOrigin = 'https://api-shoulei-ssl.xunlei.com'
const downloadOrigins = ['https://subtitle.v.geilijiasu.com']

/**
 * 迅雷字幕 API 返回的单个字幕项
 */
interface ThunderItem {
  /** 全局内容ID */
  gcid: string
  /** 内容ID */
  cid: string
  url: string
  ext: string
  name: string
  /** 视频时长（毫秒） */
  duration: number
  languages: string[]
  source: number
  score: number
  /** 指纹评分 */
  fingerprintf_score: number
  /** 额外名称（如"网友上传"） */
  extra_name: string
  /** 媒体类型 */
  mt: number
}

/**
 * 迅雷字幕 API 响应
 */
interface ThunderSubtitleResponse {
  code: number
  data: ThunderItem[]
  result: string
}

/**
 * 处理后的迅雷字幕
 */
export interface ProcessedThunder {
  id: string
  raw: Blob
  format: string
  title: string
  extraName: string
  score: number
  /** 原始字幕文件下载地址 */
  downloadUrl: string
}

/**
 * 迅雷字幕客户端
 */
export class Thunder {
  private request: SubtitleDeps['request']

  constructor(deps: SubtitleDeps) {
    this.request = deps.request
  }

  /** 搜索字幕 */
  async fetchSubtitle(keyword: string, options: SubtitleSearchOptions = {}): Promise<ProcessedThunder[]> {
    options.signal?.throwIfAborted()
    keyword = keyword.trim()
    if (!keyword)
      return []

    const url = `${searchOrigin}/oracle/subtitle?name=${encodeURIComponent(keyword)}`
    const { response } = await requestSubtitle(this.request, url, [searchOrigin], { signal: options.signal })
    const data: ThunderSubtitleResponse = await response.json()

    if (data.code !== 0 || data.result !== 'ok')
      throw new Error(`Thunder API error: code=${data.code}, result=${data.result}`)

    if (!data.data?.length)
      return []

    const results = await Promise.all(
      data.data.map(async (item) => {
        if (typeof item.ext === 'string' && item.ext.toLowerCase() === 'smi')
          return null

        try {
          return {
            id: md5(item.gcid + item.cid),
            raw: await this.getSubtitleBlob(item.url, options.signal),
            title: item.name,
            extraName: item.extra_name,
            score: item.score,
            format: item.ext,
            downloadUrl: item.url,
          }
        }
        catch {
          options.signal?.throwIfAborted()
          options.onDownloadError?.()
          return null
        }
      }),
    )

    return results
      .filter((v): v is ProcessedThunder => v !== null)
      .sort((a, b) => b.score - a.score)
  }

  private async getSubtitleBlob(url: string, signal?: AbortSignal): Promise<Blob> {
    /** 保留原始字节，避免请求层在识别字幕编码前按 UTF-8 解码。 */
    const { response } = await requestSubtitle(this.request, url, downloadOrigins, { responseType: 'arraybuffer', signal })
    return response.blob()
  }
}
