import type { Actor, NamedItem, NfoDocument, NfoMovie, NfoStream, Rating, UniqueId } from '../model/nfo.ts'
import type { XmlDocumentParser } from '../model/types.ts'
import { movieCode } from '@115master/utils'
import { parseMovieCode } from '../identify/movieCode.ts'
import { withoutTmdbId } from '../identify/tmdbQuery.ts'
import { ScraperError } from '../model/errors.ts'
import { parseActorSex, parseProductionDate } from '../model/nfo.ts'

function defaultXmlParser(raw: string): Document {
  return new DOMParser().parseFromString(raw, 'application/xml')
}

function children(element: Element | undefined, name?: string) {
  return Array.from(element?.children ?? []).filter(child => !name || child.localName.toLowerCase() === name)
}

function elementText(element: Element | undefined) {
  return element?.textContent.trim() || undefined
}

function text(element: Element | undefined, name: string) {
  return elementText(children(element, name)[0])
}

function number(value: string | null | undefined) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined
}

function flag(value: string | null) {
  return value === 'true' || value === '1'
}

function names(root: Element, tag: string, nested = 'name'): NamedItem[] {
  return children(root, tag).flatMap((element) => {
    const name = text(element, nested) ?? (element.childElementCount ? undefined : elementText(element))
    if (!name)
      return []
    const description = tag === 'tag' ? text(element, 'description') : undefined
    return [description ? { name, description } : { name }]
  })
}

function values(root: Element, tag: string) {
  return names(root, tag).map(({ name }) => name)
}

function parseArtwork(root: Element): NonNullable<NfoMovie['artwork']> {
  const artwork: NonNullable<NfoMovie['artwork']> = []
  function add(role: 'poster' | 'thumb' | 'fanart', item: Element) {
    const name = elementText(item)
    if (name)
      artwork.push({ role, name })
  }
  function visit(container: Element, allowArt: boolean) {
    for (const item of Array.from(container.children)) {
      const tag = item.localName.toLowerCase()
      if (tag === 'thumb') {
        const aspect = item.getAttribute('aspect')?.toLowerCase()
        if (aspect === 'poster')
          add('poster', item)
        else if (aspect === 'fanart')
          add('fanart', item)
        else
          add('thumb', item)
      }
      else if (tag === 'fanart') {
        const thumbs = children(item, 'thumb')
        for (const thumb of thumbs.length ? thumbs : [item])
          add('fanart', thumb)
      }
      else if (tag === 'poster') {
        add('poster', item)
      }
      else if (allowArt && tag === 'art') {
        visit(item, false)
      }
    }
  }
  visit(root, true)
  return artwork
}

export function parseNfo(raw: string, parseXml: XmlDocumentParser = defaultXmlParser): NfoDocument {
  if (!raw.trimStart().startsWith('<') || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw))
    return { raw }
  const doc = parseXml(raw)
  const root = doc.documentElement
  const kind = root.localName.toLowerCase()
  if (doc.querySelector('parsererror') || (kind !== 'movie' && kind !== 'tvshow' && kind !== 'episodedetails'))
    return { raw }

  const legacyId = text(root, 'num') ?? text(root, 'number') ?? text(root, 'id')
  const uniqueIds = children(root, 'uniqueid').flatMap((item): UniqueId[] => {
    const value = elementText(item)
    return value ? [{ type: item.getAttribute('type') ?? '', value, default: flag(item.getAttribute('default')) }] : []
  })
  const tmdbId = text(root, 'tmdbid')
  if (kind === 'movie' && tmdbId && !uniqueIds.some(id => id.type.toLowerCase() === 'tmdb' && id.value === tmdbId))
    uniqueIds.push({ type: 'tmdb', value: tmdbId })
  if (legacyId && !uniqueIds.some(id => id.value === legacyId))
    uniqueIds.push({ type: '', value: legacyId })

  const ratings = children(children(root, 'ratings')[0], 'rating').flatMap((item): Rating[] => {
    const value = number(text(item, 'value'))
    if (value === undefined)
      return []
    const rawMax = number(item.getAttribute('max'))
    return [{
      name: item.getAttribute('name') ?? '',
      value,
      max: rawMax ?? 10,
      votes: number(text(item, 'votes')),
      default: flag(item.getAttribute('default')),
      ...(rawMax === undefined ? { explicitMax: false } : {}),
    }]
  })
  const ratingElement = children(root, 'rating')[0]
  const rating = number(elementText(ratingElement))
  if (rating !== undefined && !ratings.length) {
    const rawMax = number(ratingElement?.getAttribute('max'))
    ratings.push({
      name: ratingElement?.getAttribute('name') ?? '',
      value: rating,
      max: rawMax ?? 10,
      votes: number(text(root, 'votes')),
      ...(rawMax === undefined ? { explicitMax: false } : {}),
    })
  }

  const artwork = parseArtwork(root)
  const actors = children(root, 'actor').flatMap((item): Actor[] => {
    const name = text(item, 'name') ?? (item.childElementCount ? undefined : elementText(item))
    const thumb = text(item, 'thumb')
    if (name && thumb)
      artwork.push({ role: 'actor', actor: name, name: thumb })
    return name ? [{ name, role: text(item, 'role'), order: number(text(item, 'order')), sex: parseActorSex(text(item, 'gender')) }] : []
  })

  const streams = children(children(children(root, 'fileinfo')[0], 'streamdetails')[0]).flatMap((item): NfoStream[] => {
    const type = item.localName.toLowerCase()
    if (type !== 'video' && type !== 'audio' && type !== 'subtitle')
      return []
    const codec = text(item, 'codec')
    const language = text(item, 'language')
    const width = number(text(item, 'width'))
    const height = number(text(item, 'height'))
    const channels = number(text(item, 'channels'))
    return codec || language || width || height || channels ? [{ type, codec, language, width, height, channels }] : []
  })

  const premiered = text(root, 'premiered') ?? text(root, 'releasedate') ?? text(root, 'aired') ?? text(root, 'released')
  const year = text(root, 'year') ?? premiered?.match(/^\d{4}/)?.[0]

  return {
    raw,
    movie: {
      kind,
      code: text(root, 'code'),
      title: text(root, 'title'),
      originalTitle: text(root, 'originaltitle'),
      sortTitle: text(root, 'sorttitle'),
      showTitle: text(root, 'showtitle'),
      season: number(text(root, 'season')),
      episode: number(text(root, 'episode')),
      year,
      plot: text(root, 'plot'),
      outline: text(root, 'outline'),
      tagline: text(root, 'tagline'),
      premiered,
      productionDate: parseProductionDate(text(root, 'productiondate')),
      runtime: number(text(root, 'runtime')),
      directors: names(root, 'director'),
      writers: [...names(root, 'credits'), ...names(root, 'writer')],
      actors,
      studios: names(root, 'studio'),
      sets: names(root, 'set'),
      genres: names(root, 'genre'),
      tags: names(root, 'tag'),
      countries: values(root, 'country'),
      mpaa: text(root, 'mpaa'),
      ratings,
      userRating: number(text(root, 'userrating')),
      uniqueIds,
      streams,
      artwork,
    },
  }
}

/** 严格解析并核验本地 NFO（供长廊与影库批量消费）：拒绝 DOCTYPE/ENTITY/xml-stylesheet、同名 uniqueid 冲突、番号不一致及剧集错位。 */
export function parseStrictNfoBytes(
  bytes: Uint8Array,
  filename: string,
  parseXml: XmlDocumentParser = defaultXmlParser,
): Required<NfoDocument> {
  const encoding = new TextDecoder().decode(bytes.subarray(0, 256)).match(/^\s*<\?xml\s[^?]*\bencoding\s*=\s*["']([\w.-]+)["']/i)?.[1]
  let xml: string
  try {
    xml = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  }
  catch (cause) {
    throw new ScraperError('invalid_data', '无法解析返回的资料', { cause })
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet/i.test(xml))
    throw new ScraperError('ambiguous')

  const doc = parseXml(xml)
  const root = doc.documentElement
  const rootName = root.localName
  if ((rootName !== 'movie' && rootName !== 'episodedetails') || doc.querySelector('parsererror'))
    throw new ScraperError('ambiguous')

  const ids = new Map<string, string>()
  for (const node of children(root, 'uniqueid')) {
    const rawType = node.getAttribute('type')
    if (rawType === null)
      continue
    const type = rawType.trim().toLowerCase()
    const value = node.textContent.trim().toLowerCase()
    if (!value || !type)
      continue
    if (ids.has(type) && ids.get(type) !== value)
      throw new ScraperError('ambiguous')
    ids.set(type, value)
  }

  const code = movieCode.getAvNumber(withoutTmdbId(filename))
  if (code && ids.has('jav') && parseMovieCode(ids.get('jav')) !== code)
    throw new ScraperError('ambiguous')

  const episode = filename.match(/S(\d+)E(\d+)/i)
  if (rootName === 'episodedetails' || episode) {
    const season = Number(text(root, 'season'))
    const ep = Number(text(root, 'episode'))
    if (!episode || Number(episode[1]) !== season || Number(episode[2]) !== ep)
      throw new ScraperError('ambiguous')
  }

  const parsed = parseNfo(xml, parseXml)
  if (!parsed.movie)
    throw new ScraperError('ambiguous')

  return { raw: parsed.raw, movie: parsed.movie }
}
