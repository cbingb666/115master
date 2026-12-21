import type { Share } from '@115master/drive115'
import type { SourceIO } from './io'
import type { Artwork, Movie, SourceContext } from './types'
import { movieCode } from '@115master/utils'
import { parseMovieCode } from '@/utils/movieCodeMatch'
import { localArtworkName } from '@/utils/nfoArtwork'
import { withoutTmdbId } from '@/utils/tmdbQuery'
import { galleryPortraitLimit, SourceError } from './types'

type File = Share.Entity.FileItem

function stem(name: string) {
  return name.toLowerCase().replace(/\.[^.]+$/, '')
}

function unique(files: File[]): File | undefined {
  if (files.length > 1)
    throw new SourceError('ambiguous')
  return files[0]
}

export function rating(name?: string | null, score?: string | null, scale?: string | null) {
  const source = name?.trim()
  if (!source || /^nfo$/i.test(source) || !score?.trim() || !scale?.trim())
    return
  const max = Number(scale)
  const value = Number(score)
  if (Number.isFinite(value) && Number.isFinite(max) && max > 0 && value >= 0 && value <= max)
    return { name: source, value, max }
}

function localMovie(root: Element): Movie {
  const text = (name: string) => root.querySelector(`:scope > ${name}`)?.textContent.trim() || undefined
  const ratings = [...root.querySelectorAll(':scope > ratings > rating, :scope > rating')].map((node) => {
    const score = node.childElementCount ? node.querySelector('value')?.textContent : node.textContent
    return {
      preferred: ['true', '1'].includes(node.getAttribute('default') ?? ''),
      data: rating(node.getAttribute('name'), score, node.getAttribute('max')),
    }
  })
  const genres = [...root.querySelectorAll(':scope > genre')].map(item => item.textContent.trim()).filter(Boolean)
  return {
    source: 'NFO',
    tmdbIds: Array.from(root.querySelectorAll(':scope > uniqueid[type="tmdb" i], :scope > tmdbid'), node => node.textContent.trim()),
    title: text('title'),
    year: text('year') ?? text('premiered')?.match(/^\d{4}/)?.[0],
    genres: genres.length ? genres : undefined,
    plot: text('plot') ?? text('outline'),
    rating: ratings.find(item => item.preferred && item.data)?.data ?? ratings.find(item => item.data)?.data,
  }
}

function parse(bytes: Uint8Array, filename: string) {
  const encoding = new TextDecoder().decode(bytes.subarray(0, 256)).match(/^\s*<\?xml\s[^?]*\bencoding\s*=\s*["']([\w.-]+)["']/i)?.[1]
  const xml = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  if (/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet/i.test(xml))
    throw new SourceError('ambiguous')
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  if (!['movie', 'episodedetails'].includes(root.localName) || root.querySelector('parsererror'))
    throw new SourceError('ambiguous')
  const ids = new Map<string, string>()
  for (const node of root.querySelectorAll(':scope > uniqueid[type]')) {
    const type = node.getAttribute('type')!.trim().toLowerCase()
    const value = node.textContent.trim().toLowerCase()
    if (!value || !type)
      continue
    if (ids.has(type) && ids.get(type) !== value)
      throw new SourceError('ambiguous')
    ids.set(type, value)
  }
  const code = movieCode.getAvNumber(withoutTmdbId(filename))
  if (code && ids.has('jav') && parseMovieCode(ids.get('jav')) !== code)
    throw new SourceError('ambiguous')
  const episode = filename.match(/S(\d+)E(\d+)/i)
  if (root.localName === 'episodedetails' || episode) {
    if (!episode || Number(episode[1]) !== Number(root.querySelector('season')?.textContent)
      || Number(episode[2]) !== Number(root.querySelector('episode')?.textContent)) {
      throw new SourceError('ambiguous')
    }
  }
  return root
}

export async function localSource(video: File, files: File[], ctx: SourceContext, io: SourceIO): Promise<Artwork> {
  const name = stem(video.n)
  const videos = files.filter(file => file.iv === 1 || /\.(?:mkv|mp4|avi|mov|wmv|m4v|m2ts|ts|flv|webm)$/i.test(file.n))
  const current = unique(videos.filter(file => stem(file.n) === name))
  if (!current || current.fid !== video.fid || current.n !== video.n || current.sha !== video.sha || current.tu !== video.tu)
    throw new SourceError('incomplete')
  const byName = new Map<string, File[]>()
  for (const file of files) {
    const key = file.n.toLowerCase()
    const matches = byName.get(key)
    if (matches)
      matches.push(file)
    else
      byName.set(key, [file])
  }
  const named = (filename: string) => unique(byName.get(filename) ?? [])
  const own = name === 'movie' ? undefined : named(`${name}.nfo`)
  const nfo = own ?? (videos.length === 1 ? named('movie.nfo') : undefined)
  const root = nfo && parse(await io.file(ctx, nfo, 'nfo'), video.n)
  const images = files.filter(file => localArtworkName(file.n))
  const declared = (node: Element) => {
    const filename = localArtworkName(node.textContent.trim())
    return filename ? named(filename.toLowerCase()) : undefined
  }
  const posters = root?.querySelectorAll(':scope > poster, :scope > art > poster, :scope > thumb[aspect="poster"]')
  const poster = Array.from(posters ?? [], declared).find(Boolean)
    ?? unique(images.filter(file => stem(file.n) === `${name}-poster`))
    ?? (videos.length === 1 ? unique(images.filter(file => stem(file.n) === 'poster')) : undefined)
  const stills = new Map<string, File>()
  const key = (file: File) => file.sha ? `sha:${file.sha.toLowerCase()}` : file.fid
  function add(file?: File) {
    if (file && (!poster || key(file) !== key(poster)) && !stills.has(key(file)))
      stills.set(key(file), file)
  }
  for (const node of root?.querySelectorAll(':scope > fanart, :scope > art > fanart, :scope > thumb[aspect="fanart"]') ?? []) {
    if (!node.childElementCount)
      add(declared(node))
    for (const thumb of node.querySelectorAll(':scope > thumb'))
      add(declared(thumb))
  }
  const prefix = `${name}-fanart`
  const numbered = images.flatMap((file) => {
    const base = stem(file.n)
    const suffix = base.slice(prefix.length)
    return base.startsWith(prefix) && /^(?:[-_]?\d+)?$/.test(suffix)
      ? [{ file, order: Number(suffix.replace(/^[-_]/, '')) }]
      : []
  })
  for (const { file } of numbered.sort((a, b) => a.order - b.order))
    add(named(file.n.toLowerCase()))
  const movie = root && localMovie(root)
  if (movie && root) {
    movie.actors = []
    for (const node of root.querySelectorAll(':scope > actor')) {
      const name = node.querySelector('name')?.textContent.trim()
      if (!name)
        continue
      const thumb = node.querySelector('thumb')
      const filename = thumb && localArtworkName(thumb.textContent.trim())
      const matches = filename && byName.get(filename.toLowerCase())
      const file = matches && matches.length === 1 ? matches[0] : undefined
      if (file)
        stills.delete(key(file))
      const portrait = file && movie.actors.length < galleryPortraitLimit ? io.image('NFO', file.fid, 'poster', file) : undefined
      movie.actors.push({ name, portrait })
    }
  }
  return {
    movie,
    poster: poster && io.image('NFO', poster.fid, 'poster', poster),
    stills: [...stills.values()].map(file => io.image('NFO', file.fid, 'still', file)),
  }
}
