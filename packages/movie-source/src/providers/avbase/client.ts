import type { HtmlDocumentParser, MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MovieSourceProvider } from '../types.ts'
import { parseMovieCode } from '@115master/movie-code'
import { z } from 'zod'
import { ScraperError } from '../../model/errors.ts'
import { AVBASE_IMAGE_ORIGINS, AVBASE_ORIGIN } from '../../registry/index.ts'
import { toProviderHttpError } from '../matching.ts'
import { filterAllowedAssetUrl, javIds, parseHtml, parsePremiered, parseRuntime } from '../shared.ts'

const text = z.string().trim().nullish()
const named = z.object({ name: text }).nullish()
const genreList = z.array(z.union([z.string().trim(), named])).nullish().catch(undefined)
const product = z.object({
  maker: named,
  label: named,
  series: named,
  image_url: text,
  thumbnail_url: text,
  sample_image_urls: z.array(z.object({ l: text, s: text })).nullish(),
  iteminfo: z.object({ director: text, description: text, volume: text }).nullish(),
})
const searchPage = z.object({
  q: z.string(),
  total: z.number().int().nonnegative(),
  works: z.array(z.object({
    id: z.number().int().positive(),
    prefix: z.string().regex(/^[\w-]*$/),
    work_id: z.string().regex(/^[\w-]+$/),
    tags: genreList,
    title: text,
    min_date: text,
    actors: z.array(z.object({ name: text, image_url: text })).nullish(),
    products: z.array(product),
  })),
})

export interface AVBaseClientOptions {
  transport: MovieTransport
  parseHtml?: HtmlDocumentParser
}

function searchUrl(code: string) {
  return `${AVBASE_ORIGIN}/works?${new URLSearchParams({ q: code })}`
}

/** 只容许字母系列的三位流水号补零。保留厂商数字前缀、系列内数字和分段边界。 */
function workKey(code: string) {
  return code.toUpperCase()
    .replace(/^(\d*[A-Z]+)[_-]?(\d+)$/, '$1-$2')
    .replace(/^([A-Z]+)-0+(\d{3})$/, '$1-$2')
}

function image(value?: string | null, portrait = false) {
  return filterAllowedAssetUrl(value, AVBASE_ORIGIN, AVBASE_IMAGE_ORIGINS, portrait)
}

function releaseDate(value?: string | null) {
  if (!value)
    return undefined
  const date = parsePremiered(value)
  if (date || !value.includes('GMT+0900'))
    return date
  /** AVBase 以日本当地时间序列化 min_date，不能按浏览器所在时区取日期。 */
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time + 9 * 3_600_000).toISOString().slice(0, 10) : undefined
}

function genresOf(root: ParentNode | null, tags: z.infer<typeof genreList>) {
  const names = new Set<string>()
  for (const tag of tags ?? []) {
    const name = typeof tag === 'string' ? tag : tag?.name
    if (name)
      names.add(name)
  }
  for (const link of root?.querySelectorAll('a[href*="/tags/"]') ?? []) {
    const href = link.getAttribute('href') ?? ''
    const name = link.textContent.trim()
    if (name && (href.startsWith('/tags/') || href.startsWith(`${AVBASE_ORIGIN}/tags/`)))
      names.add(name)
  }
  return names.size ? Array.from(names, name => ({ name })) : undefined
}

function pageProps(dom: Document): unknown {
  const data = dom.querySelector('script#__NEXT_DATA__')?.textContent
  if (!data && /just a moment|captcha/i.test(dom.title))
    throw new ScraperError('challenge', 'AVBase 需要验证', { kind: 'verification' })

  try {
    return JSON.parse(data ?? '').props.pageProps
  }
  catch {
    throw new ScraperError('invalid_data', 'AVBase 检索页面异常')
  }
}

function parseSearch(dom: Document, code: string) {
  const page = searchPage.safeParse(pageProps(dom))
  if (!page.success || page.data.q !== code)
    throw new ScraperError('invalid_data', 'AVBase 检索结果异常')
  const { works, total } = page.data
  /** 不用列表顺序、商品编号或相关作品猜测；未展示全部结果时也无法排除同号作品。 */
  const expected = workKey(code)
  const matches = works.filter(work => workKey(work.work_id) === expected)
  const work = matches[0]
  if (total !== works.length || matches.length !== 1 || !work?.title)
    return undefined

  const slug = work.prefix ? `${work.prefix}:${work.work_id}` : work.work_id
  const detailUrl = `${AVBASE_ORIGIN}/works/${slug}`
  const card = dom.querySelector(`a[data-slot="button"][href="/works/${slug}"]`)?.closest('div.relative')
  const premiered = releaseDate(work.min_date)
  const products = work.products
  function first<T>(read: (item: z.infer<typeof product>) => T | null | undefined): T | undefined {
    for (const item of products) {
      const value = read(item)
      if (value)
        return value
    }
    return undefined
  }
  const maker = first(item => item.maker?.name)
  const label = first(item => item.label?.name)
  const series = first(item => item.series?.name)
  const director = first(item => item.iteminfo?.director)
  const landscape = first(item => image(item.image_url))
  const poster = first(item => image(item.thumbnail_url))
  const fanart = first(item => item.sample_image_urls?.length ? item.sample_image_urls : undefined)?.flatMap((sample) => {
    const url = image(sample.l)
    return url ? [{ url, preview: image(sample.s) }] : []
  })

  const result: MovieSourceResult = {
    provider: { id: 'AVBase', name: 'AVBase', baseUrl: AVBASE_ORIGIN, detailUrl, searchUrl: searchUrl(code) },
    sources: ['AVBase'],
    movie: {
      uniqueIds: [...javIds(code) ?? [], { type: 'avbase', value: String(work.id) }],
      title: work.title,
      genres: genresOf(card ?? null, work.tags),
      premiered,
      year: premiered?.slice(0, 4),
      runtime: first(item => parseRuntime(item.iteminfo?.volume ?? undefined)),
      plot: first(item => item.iteminfo?.description),
      actors: work.actors?.flatMap(actor => actor.name ? [{ name: actor.name, thumb: image(actor.image_url, true) }] : []),
      directors: director ? [{ name: director }] : undefined,
      studios: maker ? [{ name: maker }] : undefined,
      sets: series ? [{ name: series }] : undefined,
      art: {
        landscape: landscape ? { url: landscape } : undefined,
        poster: poster ? { url: poster } : undefined,
        fanart,
      },
    },
    extra: label ? { publishers: [{ name: label }] } : undefined,
  }
  return { result, detailUrl, work }
}

const detailPage = z.object({
  work: z.object({
    id: z.number(),
    work_id: z.string(),
    prefix: z.string().optional(),
    tags: genreList,
  }),
})

export function createAVBaseClient(options: AVBaseClientOptions): MovieSourceProvider & { testConnection: (signal: AbortSignal) => Promise<boolean> } {
  return {
    id: 'AVBase',
    baseUrl: AVBASE_ORIGIN,
    getSearchUrl: searchUrl,
    async lookup(query, { signal }) {
      const raw = query.code?.normalize('NFKC').trim().toUpperCase()
      const code = parseMovieCode(raw)
      if (!code || !raw || workKey(raw.replaceAll(' ', '-')) !== workKey(code))
        return undefined
      const response = await options.transport(searchUrl(code), { method: 'GET', credentials: 'omit', redirect: 'manual', signal })
      if (response.status === 404)
        return undefined
      if (!response.ok)
        throw toProviderHttpError('AVBase', response, { sourceId: 'AVBase' })
      const match = parseSearch(parseHtml(await response.text(), options.parseHtml), code)
      if (!match || match.result.movie.genres)
        return match?.result

      const { result, detailUrl, work } = match
      signal.throwIfAborted()
      try {
        const detail = await options.transport(detailUrl, { method: 'GET', credentials: 'omit', redirect: 'manual', signal })
        if (!detail.ok)
          throw toProviderHttpError('AVBase', detail, { sourceId: 'AVBase' })
        const dom = parseHtml(await detail.text(), options.parseHtml)
        const props = detailPage.safeParse(pageProps(dom))
        const item = props.data?.work
        if (item && item.id === work.id && item.work_id === work.work_id && (item.prefix === undefined || item.prefix === work.prefix))
          result.movie.genres = genresOf(dom, item.tags)
      }
      catch (error) {
        signal.throwIfAborted()
        // 补题材失败时保留已命中的作品，验证和限流仍交给来源调度器。
        if (error instanceof ScraperError && (error.code === 'challenge' || error.code === 'rate_limited' || error.code === 'unauthorized'))
          throw error
      }
      return result
    },
    async testConnection(signal) {
      const response = await options.transport(`${AVBASE_ORIGIN}/search`, { credentials: 'omit', redirect: 'manual', signal })
      return response.ok && Boolean(parseHtml(await response.text(), options.parseHtml).querySelector('script#__NEXT_DATA__'))
    },
  }
}
