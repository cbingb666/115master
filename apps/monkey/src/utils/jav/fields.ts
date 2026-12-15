import type { ImageInfo, NamedItem, NfoMovie, UniqueId } from '@/utils/nfo'

export function javIds(avNumber?: string): UniqueId[] | undefined {
  return avNumber ? [{ type: 'jav', value: avNumber, default: true }] : undefined
}

export function getAvNumber(movie: NfoMovie) {
  return movie.uniqueIds?.find(id => id.type === 'jav')?.value
}

export function getJavDBMovieId(detailUrl: string, baseUrl: string) {
  if (!URL.canParse(detailUrl))
    return undefined
  const url = new URL(detailUrl)
  return url.origin === baseUrl ? /^\/v\/([a-z\d-]+)\/?$/i.exec(url.pathname)?.[1] : undefined
}

export function parsePremiered(text?: string) {
  const parts = text?.match(/\b(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})\b/)
    ?? text?.match(/\b(\d{4})(\d{2})(\d{2})\b/)
  if (!parts)
    return undefined
  const date = parts.slice(1).map(part => part.padStart(2, '0')).join('-')
  const timestamp = Date.parse(date)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(date) ? date : undefined
}

export function parseRuntime(text?: string) {
  const minutes = Number(text?.match(/\d+/)?.[0])
  return minutes > 0 ? minutes : undefined
}

export function parseUrl(value: string | null | undefined, baseUrl: string) {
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

export function parseFanart(links: NodeListOf<Element>, baseUrl: string): ImageInfo[] | undefined {
  const images: ImageInfo[] = []
  for (const link of links) {
    const url = parseUrl(link.getAttribute('href'), baseUrl)
    const preview = parseUrl(link.querySelector('img')?.getAttribute('src'), baseUrl)
    if (url)
      images.push({ url, preview })
    else if (preview)
      images.push({ url: preview })
  }
  return images.length ? images : undefined
}
