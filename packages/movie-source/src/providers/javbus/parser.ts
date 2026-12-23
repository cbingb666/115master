import type { Actor, NamedItem, NfoMovie } from '../../model/nfo.ts'
import type { HtmlDocumentParser, MovieSourceExtra, MovieSourceResult } from '../../model/types.ts'
import { areMovieCodesEquivalent, parseMovieCode } from '@115master/movie-code'
import { ScraperError } from '../../model/errors.ts'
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

export interface ParseJavBusOptions {
  baseUrl: string
  detailUrl?: string
  searchUrl?: string
  expectedCode?: string
  includeMicrodata?: boolean
  parseHtml?: HtmlDocumentParser
}

function parseActors(dom: Document, labelContainer: Element | null | undefined, baseUrl: string): Actor[] | undefined {
  const listItems = labelContainer?.querySelectorAll('li')
  if (listItems?.length) {
    return Array.from(listItems, (item) => {
      const link = item.querySelector('a')
      const img = item.querySelector('img')
      const thumb = parseUrl(img?.getAttribute('src'), baseUrl)
      return {
        name: img?.getAttribute('title') ?? link?.getAttribute('title') ?? link?.textContent.trim() ?? '',
        url: parseUrl(link?.getAttribute('href'), baseUrl),
        thumb: thumb && !new URL(thumb).pathname.endsWith('/nowprinting.gif') ? thumb : undefined,
      }
    })
  }

  const fallbackLinks = dom.querySelectorAll('.star-box a, .star-name a')
  if (!fallbackLinks.length)
    return undefined
  const actors: Actor[] = []
  for (const link of fallbackLinks) {
    const img = link.querySelector('img')
    const name = link.textContent.trim() || img?.getAttribute('alt')?.trim() || link.getAttribute('title')?.trim()
    if (!name)
      continue
    const thumb = parseUrl(img?.getAttribute('src'), baseUrl)
    actors.push({
      name,
      url: parseUrl(link.getAttribute('href'), baseUrl),
      thumb: thumb && !new URL(thumb).pathname.endsWith('/nowprinting.gif') ? thumb : undefined,
    })
  }
  return actors.length ? actors : undefined
}

function parseGenres(dom: Document, labelHeader: Element | undefined, baseUrl: string): NamedItem[] | undefined {
  const fromLabel = parseNamedItems(labelHeader?.nextElementSibling, baseUrl)
  if (fromLabel?.length)
    return fromLabel
  const links = dom.querySelectorAll('.info a[href*="/genre/"]')
  if (!links.length)
    return undefined
  const genres = Array.from(links, link => ({
    name: link.textContent.trim(),
    url: parseUrl(link.getAttribute('href'), baseUrl),
  })).filter(item => item.name)
  return genres.length ? genres : undefined
}

export function parseJavBusHtml(html: string, options: ParseJavBusOptions): MovieSourceResult | undefined {
  const dom = parseHtml(html, options.parseHtml)
  if (dom.querySelector('.error-page'))
    return undefined

  const { baseUrl, detailUrl = '', searchUrl = '', expectedCode, includeMicrodata = true } = options
  const headers = Array.from(dom.querySelectorAll(
    '.container .movie .info p > span.header, .container .movie .info p.header, .movie .info .header',
  ))
  const labels = new Map<string, Element>()
  for (const header of headers) {
    const key = header.textContent.replace(/[:：]/, '').trim()
    if (!labels.has(key))
      labels.set(key, header)
  }

  if (expectedCode) {
    const idNodes = headers
      .filter(node => /^(?:識別碼|识别码|番号|番號|ID)[:：]?$/i.test(node.textContent.trim()))
      .map(node => node.nextElementSibling)
    if (idNodes.length !== 1 || !areMovieCodesEquivalent(parseMovieCode(idNodes[0]?.textContent ?? undefined), expectedCode))
      throw new ScraperError('ambiguous', '无法确认唯一匹配的影片编号')
  }

  const avNumber = (labels.get('識別碼') ?? labels.get('识别码'))?.nextElementSibling?.textContent?.trim() || undefined
  const rawTitle = dom.querySelector('.container h3')?.textContent.trim()
  const stripCode = expectedCode ?? avNumber
  const title = stripCode && rawTitle?.toUpperCase().startsWith(stripCode.toUpperCase())
    ? rawTitle.slice(stripCode.length).trim() || undefined
    : rawTitle || undefined

  const dateText = (labels.get('發行日期') ?? labels.get('发行日期'))?.parentElement?.textContent
  const premiered = parsePremiered(dateText)
  const year = premiered?.slice(0, 4) ?? dateText?.match(/\b\d{4}\b/)?.[0]
  const runtime = parseRuntime((labels.get('長度') ?? labels.get('长度'))?.parentElement?.textContent)
  const directors = parseNamedItems((labels.get('導演') ?? labels.get('导演'))?.parentElement, baseUrl)
  const actors = parseActors(dom, (labels.get('演員') ?? labels.get('演员'))?.parentElement?.nextElementSibling, baseUrl)
  const studios = parseNamedItems((labels.get('製作商') ?? labels.get('制作商'))?.parentElement, baseUrl)
  const publishers = parseNamedItems((labels.get('發行商') ?? labels.get('发行商'))?.parentElement, baseUrl)
  const sets = parseNamedItems(labels.get('系列')?.parentElement, baseUrl)
  const genres = parseGenres(dom, labels.get('類別') ?? labels.get('类别'), baseUrl)

  const cover = (dom.querySelector('.container .bigImage img') ?? dom.querySelector('.bigImage img'))?.getAttribute('src')
  const landscape = parseUrl(cover, baseUrl)
  const poster = parseUrl(cover?.replace('_b', '').replace('cover', 'thumb'), baseUrl)
  const fanart = parseFanart(dom.querySelectorAll('#sample-waterfall a'), baseUrl)
  const microdata = includeMicrodata ? parseMicrodata(dom, 'JavBus') : {}

  const movie: NfoMovie = {
    uniqueIds: javIds(avNumber),
    title,
    plot: microdata.plot,
    premiered,
    year,
    runtime,
    directors,
    actors,
    studios,
    sets,
    genres,
    ratings: microdata.ratings,
    art: {
      landscape: landscape
        ? { url: landscape, referer: cover?.startsWith('https://') ? undefined : detailUrl }
        : undefined,
      poster: poster ? { url: poster, referer: searchUrl } : undefined,
      fanart,
    },
  }

  const extra: MovieSourceExtra | undefined = publishers ? { publishers } : undefined

  return {
    movie,
    provider: {
      id: 'JavBus',
      name: 'JavBus',
      baseUrl,
      detailUrl,
      searchUrl,
    },
    sources: ['JavBus'],
    extra,
  }
}
