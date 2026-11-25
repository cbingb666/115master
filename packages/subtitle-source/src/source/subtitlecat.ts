import type { ProcessedSubtitle } from '../cache.ts'
import type { SubtitleDeps, SubtitleSearchOptions } from '../types.ts'
import md5 from 'blueimp-md5'

/**
 * subtitlecat 搜索结果
 */
interface SubtitleSearchResult {
  title: string
  /** 下载地址 */
  href: string
  downloads: number
  /** 1=赞, -1=踩, 0=无 */
  comment: 1 | -1 | 0
  originLanguage: string
  targetLanguage: string
}

/**
 * subtitlecat 字幕客户端
 */
export class SubtitleCat {
  private domain = 'https://www.subtitlecat.com'
  private request: SubtitleDeps['request']

  constructor(deps: SubtitleDeps) {
    this.request = deps.request
  }

  async getSubtitleBlob(url: string, signal?: AbortSignal): Promise<Blob> {
    const response = await this.request.get(url, { responseType: 'arraybuffer', redirect: 'follow', signal })
    if (!response.ok)
      throw new Error(`Subtitle request failed: ${response.status}`)
    return response.blob()
  }

  async fetchSubtitleUrl(url: string, language: string, signal?: AbortSignal): Promise<string | undefined> {
    /** 旧详情链接会跳转到 www 域名，覆盖 GM 请求默认的手动重定向。 */
    const response = await this.request.get(url, { redirect: 'follow', signal })
    if (!response.ok)
      throw new Error(`Subtitle request failed: ${response.status}`)
    const parser = new DOMParser()
    const doc = parser.parseFromString(
      await response.text(),
      'text/html',
    )
    return doc.querySelector(`#download_${language}`)?.getAttribute('href') || undefined
  }

  /** 搜索并下载字幕 */
  async fetchSubtitle(
    keyword: string,
    language: string,
    options: SubtitleSearchOptions = {},
  ): Promise<ProcessedSubtitle[]> {
    options.signal?.throwIfAborted()
    keyword = keyword.trim()
    if (!keyword)
      return []

    const response = await this.request.get(`${this.domain}/index.php?search=${encodeURIComponent(keyword)}`, { redirect: 'follow', signal: options.signal })
    if (!response.ok)
      throw new Error(`Subtitle request failed: ${response.status}`)
    const parser = new DOMParser()
    const doc = parser.parseFromString(
      await response.text(),
      'text/html',
    )
    const rows = Array.from(
      doc.querySelectorAll('.sub-table tbody tr'),
    ).slice(0, 5)

    const searchResults = rows
      .map(row => this.parseSubtitleRow(row, language))
      .filter(item =>
        item.title.toLowerCase().includes(keyword.toLowerCase()),
      )

    const processedResults = await Promise.all(
      searchResults.map(async (item) => {
        try {
          return await this.processSubtitleItem(item, options.signal)
        }
        catch {
          options.signal?.throwIfAborted()
          options.onDownloadError?.()
          return undefined
        }
      }),
    )

    const finalResults = this.sortResults(
      processedResults.filter(
        (item): item is ProcessedSubtitle => item !== undefined,
      ),
    )

    return finalResults
  }

  private parseSubtitleRow(
    row: Element,
    language: string,
  ): SubtitleSearchResult {
    const firstTd = row.querySelector('td:first-child')
    const link = firstTd?.querySelector('a')
    const title = link?.textContent || ''
    const href = link?.getAttribute('href') || ''

    const langMatch = firstTd?.textContent?.match(/translated from (\w+)/)
    const originLanguage = langMatch ? langMatch[1] : ''

    const hasThumbsDown
      = row.querySelector('td:nth-child(2) .fa-thumbs-down') !== null
    const hasThumbsUp
      = row.querySelector('td:nth-child(2) .fa-thumbs-up') !== null
    const comment = hasThumbsDown
      ? (-1 as const)
      : hasThumbsUp
        ? (1 as const)
        : (0 as const)

    const downloadsText
      = row.querySelector('td:nth-child(3)')?.textContent || ''
    const downloadsMatch = downloadsText.match(/\d+/)
    const downloads = downloadsMatch ? parseInt(downloadsMatch[0]) : 0

    return {
      title,
      href,
      downloads,
      comment,
      originLanguage,
      targetLanguage: language,
    }
  }

  private async processSubtitleItem(
    item: SubtitleSearchResult,
    signal?: AbortSignal,
  ): Promise<ProcessedSubtitle | undefined> {
    const detailUrl = new URL(item.href, this.domain).href
    const url = await this.fetchSubtitleUrl(detailUrl, item.targetLanguage, signal)
    if (!url)
      return undefined

    const resolvedUrl = new URL(url, detailUrl)
    const downloadUrl = resolvedUrl.href
    const blob = await this.getSubtitleBlob(downloadUrl, signal)

    return {
      ...item,
      id: md5(JSON.stringify(item)),
      raw: blob,
      format: 'srt',
      ...((resolvedUrl.protocol === 'http:' || resolvedUrl.protocol === 'https:') && { downloadUrl }),
    } satisfies ProcessedSubtitle
  }

  private sortResults(results: ProcessedSubtitle[]): ProcessedSubtitle[] {
    return results.sort((a, b) => {
      if (b.comment !== a.comment) {
        return b.comment - a.comment
      }
      return b.downloads - a.downloads
    })
  }
}
