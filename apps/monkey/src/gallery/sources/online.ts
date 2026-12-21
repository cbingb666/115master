import type { GallerySite } from '../preferences'
import type { SourceIO } from './io'
import type { Artwork, Movie, SourceContext } from './types'
import { movieCode } from '@115master/utils'
import { parseMovieCode } from '@/utils/movieCodeMatch'
import { rating } from './local'
import { galleryPortraitLimit, SourceError } from './types'

export function identify(filename: string) {
  const codes = new Set(movieCode.findAvNumbers(filename.replace(/\.[^.]+$/, '')).map(match => match.avNumber))
  if (codes.size > 1 || /(?:^|[^a-z\d])(?:s\d+(?:[ ._-]*e\d+)?|ep?\d+|\d{1,2}x\d{1,3})(?![a-z\d])|第\s*\d+\s*[季集]/i.test(filename))
    throw new SourceError('ambiguous')
  const code = movieCode.getAvNumber(filename)
  if (!code && !codes.size)
    return
  if (!code || !codes.has(code) || !parseMovieCode(code) || !/^[\w-]+$/.test(code))
    throw new SourceError('ambiguous')
  return code
}

function asset(raw: string, site: GallerySite, portrait = false) {
  const url = new URL(raw, site.origin)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || !site.images.includes(url.origin)
    || !/^\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|webp|png|avif)$/i.test(url.pathname)) {
    throw new SourceError('unavailable')
  }
  if (!portrait && /\/(?:avatars?|actress|actors?)\//i.test(url.pathname))
    return
  return url.href
}

function artworkId(url: string) {
  return url.replace(/[-_](?:small|medium|large|\d+x\d+)(?=\.\w+$)/i, '')
}

function detailPath(search: DocumentFragment, code: string) {
  const items = [...search.querySelectorAll('.movie-list .item')]
  if (!search.querySelector('.movie-list') || search.querySelector('[rel="next"], .pagination-next[href]'))
    throw new SourceError('incomplete')
  const matches = items.filter((item) => {
    const id = item.querySelector('.video-title strong, .video-title .uid, .uid')?.textContent.trim()
    if (!id)
      throw new SourceError('ambiguous')
    return parseMovieCode(id) === code
  })
  if (!matches.length)
    return
  const href = matches[0]?.querySelector('a')?.getAttribute('href')
  if (matches.length !== 1 || !href || !/^\/v\/[\da-z]+$/i.test(href))
    throw new SourceError('ambiguous')
  return href
}

function metadata(page: DocumentFragment, site: GallerySite, code: string): Movie {
  const db = site.name === 'JavDB'
  const fields = [...page.querySelectorAll(db ? '.panel-block strong' : '.movie .info .header')]
  function values(pattern: RegExp) {
    return fields.filter(node => pattern.test(node.textContent.trim())).map(node =>
      db ? node.parentElement?.querySelector('.value') : node.nextElementSibling)
  }
  const ids = values(/^(?:識別碼|识别码|番号|番號|ID)[:：]?$/i)
  if (ids.length !== 1 || parseMovieCode(ids[0]?.textContent) !== code)
    throw new SourceError('ambiguous')
  const title = page.querySelector(db ? '.current-title' : '.container h3')?.textContent.trim()
  const year = (db ? values(/^(?:日期|Released Date)/)[0]?.textContent : fields.find(node => /發行日期|发行日期/.test(node.textContent))?.parentElement?.textContent)?.match(/\b\d{4}\b/)?.[0]
  const genres = [...page.querySelectorAll(db ? '.panel-block a[href^="/tags"]' : '.info a[href*="/genre/"]')].map(node => node.textContent.trim()).filter(Boolean)
  const score = page.querySelector('[itemprop="aggregateRating"]')
  const field = (key: string) => {
    const node = score?.querySelector(`[itemprop="${key}"]`)
    return node?.getAttribute('content') ?? node?.textContent
  }
  return {
    source: site.name,
    title: title?.toUpperCase().startsWith(code) ? title.slice(code.length).trim() || undefined : title,
    year,
    genres: genres.length ? genres : undefined,
    plot: page.querySelector('[itemprop="description"]')?.textContent.trim(),
    rating: rating(site.name, field('ratingValue'), field('bestRating')),
  }
}

export async function onlineSource(site: GallerySite, code: string, ctx: SourceContext, io: SourceIO): Promise<Artwork> {
  async function read(path: string) {
    const bytes = await io.request(ctx, { kind: 'metadata', url: new URL(path, site.origin).href, online: true, limit: 1024 * 1024 })
    const template = document.createElement('template')
    template.innerHTML = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return template.content
  }
  if (!site.origin.startsWith('https://') || new URL(site.origin).origin !== site.origin)
    throw new SourceError('unavailable')
  const db = site.name === 'JavDB'
  const path = db ? detailPath(await read(`/search?q=${encodeURIComponent(code)}`), code) : `/${encodeURIComponent(code)}`
  if (!path)
    return { stills: [] }
  const page = await read(path).catch((error: unknown) => {
    if (!db && error instanceof Error && 'status' in error && error.status === 404)
      return
    throw error
  })
  if (!page || (!db && page.querySelector('.error-page')))
    return { stills: [] }
  const movie = metadata(page, site, code)
  const actors = page.querySelectorAll(db ? '.panel-block a[href^="/actors/"], .actors a' : '.star-box a, .star-name a')
  movie.actors = []
  for (const actor of actors) {
    const img = actor.querySelector('img')
    const name = actor.textContent.trim() || img?.getAttribute('alt')?.trim() || actor.getAttribute('title')?.trim()
    if (!name)
      continue
    const raw = img?.getAttribute('src')
    let portrait
    if (raw && movie.actors.length < galleryPortraitLimit) {
      try {
        const url = asset(raw, site, true)
        if (url)
          portrait = io.image(site.name, url, 'poster', url)
      }
      catch {}
    }
    movie.actors.push({ name, portrait })
  }
  const cover = page.querySelector(db ? 'img.video-cover' : '.bigImage img')?.getAttribute('src')
  const poster = cover ? asset(cover, site) : undefined
  const urls = new Map<string, string>()
  for (const node of page.querySelectorAll(db ? '.preview-images .tile-item' : '#sample-waterfall a')) {
    const raw = node.getAttribute('href') ?? node.querySelector('img')?.getAttribute('src')
    if (!raw)
      throw new SourceError('incomplete')
    const url = asset(raw, site)
    if (!url)
      continue
    const id = artworkId(url)
    if (!urls.has(id) && (!poster || artworkId(poster) !== id))
      urls.set(id, url)
  }
  return {
    movie,
    poster: poster ? io.image(site.name, poster, 'poster', poster) : undefined,
    stills: [...urls].map(([id, url]) => io.image(site.name, id, 'still', url)),
  }
}
