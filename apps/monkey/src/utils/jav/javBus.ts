import type { JavInfo } from './jav'
import type { Actor } from '@/utils/nfo'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { javIds, parseFanart, parseNamedItems, parsePremiered, parseRuntime, parseUrl } from './fields'
import { Jav, JAV_SOURCE } from './jav'

export class JavBus extends Jav {
  readonly source = JAV_SOURCE.JAVBUS

  constructor(readonly baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus) {
    super()
  }

  getSearchUrl(avNumber: string) {
    return new URL(`/search/${encodeURIComponent(avNumber)}`, this.baseUrl).href
  }

  async getInfoByAvNumber(avNumber: string) {
    const detailUrl = new URL(`/${encodeURIComponent(avNumber)}`, this.baseUrl).href
    const searchUrl = this.getSearchUrl(avNumber)
    return this.parseInfo(await this.getPage(detailUrl), { detailUrl, searchUrl })
  }

  protected parseMovie(dom: Document, provider: JavInfo['provider']): JavInfo | undefined {
    if (dom.querySelector('.error-page'))
      return undefined

    const headers = dom.querySelectorAll(
      '.container .movie .info p > span.header, .container .movie .info p.header',
    )
    const labels = new Map(Array.from(headers, header => [header.textContent.replace(/[:：]/, '').trim(), header]))
    const avNumber = labels.get('識別碼')?.nextElementSibling?.textContent?.trim()
    const title = dom.querySelector('.container h3')?.textContent.trim()
    const publishers = parseNamedItems(labels.get('發行商')?.parentElement, this.baseUrl)
    const cover = dom.querySelector('.container .bigImage img')?.getAttribute('src')
    const landscape = parseUrl(cover, this.baseUrl)
    const poster = parseUrl(cover?.replace('_b', '').replace('cover', 'thumb'), this.baseUrl)
    const fanart = parseFanart(dom.querySelectorAll('#sample-waterfall a'), this.baseUrl)

    return {
      provider,
      uniqueIds: javIds(avNumber),
      title: avNumber && title?.toUpperCase().startsWith(avNumber.toUpperCase())
        ? title.slice(avNumber.length).trim()
        : title,
      premiered: parsePremiered(labels.get('發行日期')?.parentElement?.textContent),
      runtime: parseRuntime(labels.get('長度')?.parentElement?.textContent),
      directors: parseNamedItems(labels.get('導演')?.parentElement, this.baseUrl),
      actors: this.parseActors(labels.get('演員')?.parentElement?.nextElementSibling),
      studios: parseNamedItems(labels.get('製作商')?.parentElement, this.baseUrl),
      sets: parseNamedItems(labels.get('系列')?.parentElement, this.baseUrl),
      genres: parseNamedItems(labels.get('類別')?.nextElementSibling, this.baseUrl),
      extra: publishers ? { publishers } : undefined,
      art: {
        landscape: landscape ? { url: landscape, referer: cover?.startsWith('https://') ? undefined : provider.detailUrl } : undefined,
        poster: poster ? { url: poster, referer: provider.searchUrl } : undefined,
        fanart,
      },
    }
  }

  private parseActors(container?: Element | null): Actor[] | undefined {
    const actors = container?.querySelectorAll('li')
    if (!actors?.length)
      return undefined
    return Array.from(actors, (item) => {
      const link = item.querySelector('a')
      const img = item.querySelector('img')
      const thumb = parseUrl(img?.getAttribute('src'), this.baseUrl)
      return {
        name: img?.getAttribute('title') ?? link?.getAttribute('title') ?? link?.textContent.trim() ?? '',
        url: parseUrl(link?.getAttribute('href'), this.baseUrl),
        thumb: thumb && !new URL(thumb).pathname.endsWith('/nowprinting.gif') ? thumb : undefined,
      }
    })
  }
}
