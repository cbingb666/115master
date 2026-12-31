import type { Actor, NamedItem, NfoMovie, Rating } from '../../model/nfo.ts'
import type { HtmlDocumentParser, MovieSourceResult } from '../../model/types.ts'
import { areMovieCodesEquivalent, parseMovieCode } from '@115master/movie-code'
import { ScraperError } from '../../model/errors.ts'
import { parseNamedRating } from '../../model/nfo.ts'
import { DEFAULT_JAV_ORIGINS, JAVDB_AVATAR_ORIGIN } from '../../registry/index.ts'
import {
  javIds,
  parseFanart,
  parseHtml,
  parseMicrodata,
  parseNamedItems,
  parsePremiered,
  parseRuntime,
  parseUrl,
} from '../shared.ts'

const JAVDB_DEFAULT_HOST = new URL(DEFAULT_JAV_ORIGINS.JavDB).hostname

export interface ParseJavDBSearchOptions {
  baseUrl: string
  strict?: boolean
  expectedCode?: string
  parseHtml?: HtmlDocumentParser
}

function itemCode(item: Element): string | undefined {
  return item.querySelector('.video-title strong, .video-title .uid, .uid')?.textContent.trim() || undefined
}

function resolveListDetailUrl(item: Element | null | undefined, baseUrl: string): string | undefined {
  const page = parseUrl(item?.querySelector('a')?.getAttribute('href'), baseUrl)
  if (!page)
    return undefined
  const url = new URL(page)
  return url.origin === baseUrl || url.hostname === JAVDB_DEFAULT_HOST
    ? `${baseUrl}${url.pathname}${url.search}${url.hash}`
    : undefined
}

export function parseJavDBSearchDetailUrl(html: string, options: ParseJavDBSearchOptions): string | undefined {
  const dom = parseHtml(html, options.parseHtml)
  const { baseUrl, strict = false, expectedCode } = options

  if (strict) {
    if (!dom.querySelector('.movie-list') || dom.querySelector('[rel="next"], .pagination-next[href]'))
      throw new ScraperError('invalid_data', 'incomplete', { kind: 'incomplete' })
    const items = Array.from(dom.querySelectorAll('.movie-list .item'))
    const matches = items.filter((item) => {
      const id = itemCode(item)
      if (!id)
        throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
      return areMovieCodesEquivalent(parseMovieCode(id), expectedCode)
    })
    if (!matches.length)
      return undefined
    const href = matches[0]?.querySelector('a')?.getAttribute('href')
    if (matches.length !== 1 || !href || !/^\/v\/[\da-z]+$/i.test(href))
      throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
    return new URL(href, baseUrl).href
  }

  const items = Array.from(dom.querySelectorAll('.movie-list .item'))
  if (expectedCode && items.length) {
    const matches = items.filter((item) => {
      const id = itemCode(item)
      return Boolean(id) && areMovieCodesEquivalent(parseMovieCode(id), expectedCode)
    })
    if (matches.length)
      return resolveListDetailUrl(matches[0], baseUrl)
  }
  return resolveListDetailUrl(items[0] ?? dom.querySelector('.movie-list .item'), baseUrl)
}

export interface ParseJavDBDetailOptions {
  baseUrl: string
  detailUrl?: string
  searchUrl?: string
  expectedCode?: string
  includeMicrodata?: boolean
  parseHtml?: HtmlDocumentParser
}

function parseActors(dom: Document, valueNode: Element | null | undefined, baseUrl: string): Actor[] | undefined {
  const primaryLinks = valueNode?.querySelectorAll('a')
  const links = primaryLinks?.length ? primaryLinks : dom.querySelectorAll('.panel-block a[href^="/actors/"], .actors a')
  if (!links.length)
    return undefined

  const actors: Actor[] = []
  for (const link of links) {
    const img = link.querySelector('img')
    const name = link.textContent.trim() || img?.getAttribute('alt')?.trim() || link.getAttribute('title')?.trim() || ''
    if (!name)
      continue
    const url = parseUrl(link.getAttribute('href'), baseUrl)
    const file = url && new URL(url).pathname.split('/').pop()
    const marker = link.nextElementSibling?.classList
    const imgSrc = parseUrl(img?.getAttribute('src'), baseUrl)
    actors.push({
      name,
      url,
      thumb: imgSrc ?? (file ? `${JAVDB_AVATAR_ORIGIN}/avatars/${file.slice(0, 2).toLowerCase()}/${file}.jpg` : undefined),
      sex: marker?.contains('female') ? 1 : marker?.contains('male') ? 0 : undefined,
    })
  }
  return actors.length ? actors : undefined
}

function parseGenres(dom: Document, valueNode: Element | null | undefined, baseUrl: string): NamedItem[] | undefined {
  const fromValue = parseNamedItems(valueNode, baseUrl)
  if (fromValue?.length)
    return fromValue
  const links = dom.querySelectorAll('.panel-block a[href^="/tags"]')
  if (!links.length)
    return undefined
  const genres = Array.from(links, link => ({
    name: link.textContent.trim(),
    url: parseUrl(link.getAttribute('href'), baseUrl),
  })).filter(item => item.name)
  return genres.length ? genres : undefined
}

/** JavDB 详情的评分行使用五星制，星形图标只作装饰，数值和人数均取自明文。 */
function detailRatings(dom: Document, structured?: Rating[]): Rating[] | undefined {
  if (structured?.[0]?.votes)
    return structured
  const header = Array.from(dom.querySelectorAll('.movie-panel-info .panel-block > strong'))
    .find(node => /^(?:評分|评分|Rating|Score)\s*[:：]?$/i.test(node.textContent.trim()))
  const text = header?.parentElement?.querySelector('.value')?.textContent.trim()
  const match = text?.match(/^(\d+(?:\.\d+)?)(?:\s*分)?(?:[,，]?\s*(?:由|by)\s*(\d+(?:,\d{3})*)\s*(?:人評價|人评价|users?|votes?))?$/i)
  const visible = parseNamedRating('JavDB', match?.[1], '5')
  const rating = structured?.[0] ?? visible
  if (!rating)
    return
  const votes = Number(match?.[2]?.replaceAll(',', ''))
  if (visible && rating.max === visible.max && rating.value === visible.value && Number.isSafeInteger(votes) && votes > 0)
    return [{ ...rating, votes }]
  return [rating]
}

export function parseJavDBHtml(html: string, options: ParseJavDBDetailOptions): MovieSourceResult {
  const dom = parseHtml(html, options.parseHtml)
  const { baseUrl, detailUrl = '', searchUrl = '', expectedCode, includeMicrodata = true } = options

  const headers = Array.from(dom.querySelectorAll('.panel-block strong'))
  const labels = new Map<string, Element>()
  for (const header of headers) {
    const key = header.textContent.trim().replace(/[:：]$/, '').trimEnd()
    labels.set(key, header)
  }

  function getValue(...names: string[]) {
    const name = names.find(candidate => labels.has(candidate))
    return name ? labels.get(name)?.parentElement?.querySelector('.value') : undefined
  }

  if (expectedCode) {
    const idNodes = headers
      .filter(node => /^(?:識別碼|识别码|番号|番號|ID)[:：]?$/i.test(node.textContent.trim()))
      .map(node => node.parentElement?.querySelector('.value'))
    if (idNodes.length !== 1 || !areMovieCodesEquivalent(parseMovieCode(idNodes[0]?.textContent ?? undefined), expectedCode))
      throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
  }

  const avNumber = getValue('番號', '番号', 'ID')?.textContent.trim() || undefined
  const rawTitle = dom.querySelector('.current-title')?.textContent.trim()
  const title = expectedCode && rawTitle?.toUpperCase().startsWith(expectedCode.toUpperCase())
    ? rawTitle.slice(expectedCode.length).trim() || undefined
    : rawTitle || undefined

  const dateText = getValue('日期', 'Released Date')?.textContent
  const premiered = parsePremiered(dateText)
  const year = premiered?.slice(0, 4) ?? dateText?.match(/\b\d{4}\b/)?.[0]
  const landscape = parseUrl(dom.querySelector('img.video-cover')?.getAttribute('src'), baseUrl)
  const fanart = parseFanart(dom.querySelectorAll('.preview-images .tile-item'), baseUrl)
  const microdata = includeMicrodata ? parseMicrodata(dom, 'JavDB') : {}

  const movie: NfoMovie = {
    uniqueIds: javIds(avNumber),
    title,
    plot: microdata.plot,
    premiered,
    year,
    runtime: parseRuntime(getValue('時長', '时长', 'Duration')?.textContent),
    directors: parseNamedItems(getValue('導演', '导演', 'Director'), baseUrl),
    actors: parseActors(dom, getValue('演員', '演员', 'Actor(s)'), baseUrl),
    studios: parseNamedItems(getValue('片商', 'Maker'), baseUrl),
    sets: parseNamedItems(getValue('系列', 'Series'), baseUrl),
    genres: parseGenres(dom, getValue('類別', '类别', 'Tags'), baseUrl),
    ratings: includeMicrodata ? detailRatings(dom, microdata.ratings) : undefined,
    art: {
      landscape: landscape ? { url: landscape, referer: detailUrl } : undefined,
      fanart,
    },
  }

  return {
    movie,
    provider: {
      id: 'JavDB',
      name: 'JavDB',
      baseUrl,
      detailUrl,
      searchUrl,
    },
    sources: ['JavDB'],
  }
}
