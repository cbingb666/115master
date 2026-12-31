import type { ImageInfo, NamedItem, Rating, UniqueId } from '../model/nfo.ts'
import type { HtmlDocumentParser } from '../model/types.ts'
import { parseNamedRating } from '../model/nfo.ts'

export function defaultHtmlParser(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

export function javIds(avNumber?: string): UniqueId[] | undefined {
  return avNumber ? [{ type: 'jav', value: avNumber, default: true }] : undefined
}

export function getJavDBMovieId(detailUrl: string, baseUrl: string): string | undefined {
  if (!URL.canParse(detailUrl))
    return undefined
  const url = new URL(detailUrl)
  return url.origin === baseUrl ? /^\/v\/([a-z\d-]+)\/?$/i.exec(url.pathname)?.[1] : undefined
}

export function parsePremiered(text?: string): string | undefined {
  const parts = text?.match(/\b(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})\b/)
    ?? text?.match(/\b(\d{4})(\d{2})(\d{2})\b/)
  if (!parts)
    return undefined
  const date = parts.slice(1).map(part => part.padStart(2, '0')).join('-')
  const timestamp = Date.parse(date)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(date) ? date : undefined
}

export function parseRuntime(text?: string): number | undefined {
  const minutes = Number(text?.match(/\d+/)?.[0])
  return minutes > 0 ? minutes : undefined
}

export function parseUrl(value: string | null | undefined, baseUrl: string): string | undefined {
  if (!value?.trim() || !URL.canParse(value, baseUrl))
    return undefined
  const url = new URL(value, baseUrl)
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
}

export function parseNamedItems(container: Element | null | undefined, baseUrl: string): NamedItem[] | undefined {
  const links = container?.querySelectorAll('a')
  if (!links?.length)
    return undefined
  return Array.from(links, link => ({
    name: link.textContent.trim(),
    url: parseUrl(link.getAttribute('href'), baseUrl),
  }))
}

export function parseFanart(links: Iterable<Element>, baseUrl: string): ImageInfo[] | undefined {
  const images: ImageInfo[] = []
  for (const link of links) {
    const url = parseUrl(link.getAttribute('href'), baseUrl)
    const preview = parseUrl(link.querySelector('img')?.getAttribute('src'), baseUrl)
    if (url)
      images.push(preview ? { url, preview } : { url })
    else if (preview)
      images.push({ url: preview })
  }
  return images.length ? images : undefined
}

export function parseMicrodata(dom: ParentNode, sourceName: string): { plot?: string, ratings?: Rating[] } {
  const plot = dom.querySelector('[itemprop="description"]')?.textContent.trim() || undefined
  const score = dom.querySelector('[itemprop="aggregateRating"]')
  const field = (key: string) => {
    const node = score?.querySelector(`[itemprop="${key}"]`)
    return node?.getAttribute('content') ?? node?.textContent
  }
  const rating = parseNamedRating(sourceName, field('ratingValue'), field('bestRating'))
  const count = field('ratingCount')?.trim()
  if (rating && count && /^\d+$/.test(count) && Number.isSafeInteger(Number(count)) && Number(count) > 0)
    rating.votes = Number(count)
  return {
    plot,
    ratings: rating ? [rating] : undefined,
  }
}

/** 严格图片资源地址校验（供长廊/匿名模式使用）：只允许受信任 HTTPS 图床、无凭据/查询串/锚点、合法图片扩展名，非头像场景排除头像路径。 */
export function filterAllowedAssetUrl(
  raw: string | null | undefined,
  origin: string,
  allowedOrigins: readonly string[],
  portrait = false,
): string | undefined {
  const value = raw?.trim()
  if (!value)
    return undefined
  let url: URL
  try {
    url = new URL(value, origin)
  }
  catch {
    return undefined
  }
  if (url.protocol !== 'https:'
    || url.username
    || url.password
    || url.search
    || url.hash
    || !allowedOrigins.includes(url.origin)
    || !/^\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|webp|png|avif)$/i.test(url.pathname)) {
    return undefined
  }
  if (!portrait && /\/(?:avatars?|actress|actors?)\//i.test(url.pathname))
    return undefined
  return url.href
}

/** 宽松图片域白名单校验（供 StashDB / ThePornDB / TMDB 使用，允许不含扩展名的图床路径如 StashDB /photo）。 */
export function filterTrustedImageOriginUrl(
  raw: string | null | undefined,
  allowedOrigins: readonly string[],
): string | undefined {
  if (!raw || !URL.canParse(raw))
    return undefined
  const url = new URL(raw)
  if (url.protocol !== 'https:'
    || !allowedOrigins.includes(url.origin)
    || url.username
    || url.password
    || url.search
    || url.hash) {
    return undefined
  }
  return url.href
}

export function normalizeArtworkId(url: string): string {
  return url.replace(/[-_](?:small|medium|large|\d+x\d+)(?=\.\w+$)/i, '')
}

export function parseHtml(html: string, parser: HtmlDocumentParser = defaultHtmlParser): Document {
  return parser(html)
}
