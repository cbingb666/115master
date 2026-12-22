import type { NfoImageRole, NfoMovie } from '../model/nfo.ts'
import { ScraperError } from '../model/errors.ts'

export const NFO_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'bmp',
  'webp',
  'ico',
  'svg',
  'tif',
  'tiff',
  'heic',
  'heif',
  'heif-srgb',
  'heif-srgb-alpha',
  'heif-srgb-alpha-heic',
  'heif-srgb-alpha-heif',
])

const VIDEO_EXTENSION_RE = /\.(?:mkv|mp4|avi|mov|wmv|m4v|m2ts|ts|flv|webm)$/i
const MAX_ARTWORK = 10

export interface NfoDirectoryFile {
  id: string
  parentId: string
  name: string
  isVideo?: boolean
  size?: number
  sha?: string
  updatedAt?: string | number
  /** 可用于按需解析本地配图地址的通用资产标识 */
  assetId?: string
  thumbnailUrl?: string
}

export type NfoArtworkMatch<TFile extends NfoDirectoryFile = NfoDirectoryFile> = NfoImageRole & { file: TFile }

export function isImageExtension(extension: string): boolean {
  return NFO_IMAGE_EXTENSIONS.has(extension.toLowerCase())
}

export function isNfoFilename(name: string): boolean {
  return /\.nfo$/i.test(name)
}

export function isVideoDirectoryFile(file: Pick<NfoDirectoryFile, 'isVideo' | 'name'>): boolean {
  return Boolean(file.isVideo) || VIDEO_EXTENSION_RE.test(file.name)
}

export function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase()
}

export function localArtworkName(value: string): string | undefined {
  const name = value.replace(/^\.\//, '').trim()
  if (name.length <= 255 && !/[/\\:?\p{Cc}]/u.test(name) && isImageExtension(name.split('.').pop()?.toLowerCase() ?? ''))
    return name
  return undefined
}

/** 通用 NFO 本地配图匹配（供播放页与 .nfo 文件预览使用）。 */
export function matchNfoArtwork<TFile extends NfoDirectoryFile>(
  item: TFile,
  declared: NfoMovie['artwork'],
  nearby: readonly TFile[],
  complete = false,
): NfoArtworkMatch<TFile>[] {
  if (!item.parentId)
    return []
  const siblings = nearby.filter(file => file.parentId === item.parentId)
  const images = new Map<string, TFile>()
  for (const file of siblings) {
    if ((file.thumbnailUrl || file.assetId) && isImageExtension(file.name.split('.').pop()?.toLowerCase() ?? ''))
      images.set(file.name.toLowerCase(), file)
  }

  const found: NfoArtworkMatch<TFile>[] = []
  const used = new Set<string>()
  function add(image: NfoImageRole, file: TFile | undefined) {
    const limit = image.role === 'poster' || image.role === 'thumb' ? 1 : MAX_ARTWORK
    if (!file || used.has(file.id) || found.filter(art => art.role === image.role).length >= limit)
      return
    found.push({ ...image, file })
    used.add(file.id)
  }

  for (const { name, ...image } of declared ?? []) {
    const local = localArtworkName(name)
    if (local)
      add(image, images.get(local.toLowerCase()))
  }

  const filename = fileStem(item.name)
  const videoStems = new Set(siblings.filter(file => file.isVideo).map(file => fileStem(file.name)))
  const canUseGeneric = complete
    && siblings.every(file => !isNfoFilename(file.name) || file.id === item.id)
    && (videoStems.size === 0 || (videoStems.size === 1 && (videoStems.has(filename) || filename === 'movie')))
  const candidates = [...images.values()]
  const byStem = (key: string) => candidates.find(file => fileStem(file.name) === key)
  for (const role of ['poster', 'thumb'] as const) {
    add({ role }, byStem(`${filename}-${role}`))
    if (role === 'poster')
      add({ role }, byStem(filename))
    if (canUseGeneric)
      add({ role }, byStem(role))
  }

  function addFanart(prefix: string) {
    for (const { file } of candidates.flatMap((file) => {
      const key = fileStem(file.name)
      if (!key.startsWith(prefix))
        return []
      const suffix = key.slice(prefix.length)
      return /^(?:[-_]?\d+)?$/.test(suffix) ? [{ file, order: Number(suffix.replace(/^[-_]/, '')) }] : []
    }).sort((a, b) => a.order - b.order))
      add({ role: 'fanart' }, file)
  }
  addFanart(`${filename}-fanart`)
  if (canUseGeneric && !found.some(image => image.role === 'fanart'))
    addFanart('fanart')

  const order = { poster: 0, thumb: 1, fanart: 2, actor: 3 }
  return found.sort((a, b) => order[a.role] - order[b.role])
}

export interface StrictDirectoryArtwork<TFile extends NfoDirectoryFile> {
  poster?: TFile
  stills: TFile[]
  actorPortraits: Map<string, TFile>
}

function uniqueFile<TFile>(files: TFile[]): TFile | undefined {
  if (files.length > 1)
    throw new ScraperError('ambiguous')
  return files[0]
}

/** 在完整目录快照中查找视频对应的唯一 NFO 文件，防同名冲突与多视频误匹配 movie.nfo。 */
export function findStrictVideoNfo<TFile extends NfoDirectoryFile>(
  video: TFile,
  files: readonly TFile[],
): { nfo?: TFile, videos: TFile[], byName: Map<string, TFile[]> } {
  const name = fileStem(video.name)
  const videos = files.filter(isVideoDirectoryFile)
  const current = uniqueFile(videos.filter(file => fileStem(file.name) === name))
  if (!current || current.id !== video.id || current.name !== video.name || current.sha !== video.sha || current.updatedAt !== video.updatedAt)
    throw new ScraperError('invalid_data', 'incomplete', { kind: 'incomplete' })

  const byName = new Map<string, TFile[]>()
  for (const file of files) {
    const key = file.name.toLowerCase()
    const matches = byName.get(key)
    if (matches)
      matches.push(file)
    else
      byName.set(key, [file])
  }
  const named = (filename: string) => uniqueFile(byName.get(filename) ?? [])
  const own = name === 'movie' ? undefined : named(`${name}.nfo`)
  const nfo = own ?? (videos.length === 1 ? named('movie.nfo') : undefined)
  return { nfo, videos, byName }
}

/** 严格模式本地配图匹配（供长廊与影库批量消费）：同名冲突报错、同 SHA 去重、演员头像与剧照隔离。 */
export function matchStrictNfoArtwork<TFile extends NfoDirectoryFile>(
  video: TFile,
  movie: NfoMovie | undefined,
  files: readonly TFile[],
  videos: readonly TFile[],
  byName: ReadonlyMap<string, TFile[]>,
  portraitLimit = 3,
): StrictDirectoryArtwork<TFile> {
  const name = fileStem(video.name)
  const named = (filename: string) => uniqueFile(byName.get(filename) ?? [])
  const images = files.filter(file => localArtworkName(file.name))

  const declared = (rawName: string) => {
    const filename = localArtworkName(rawName)
    return filename ? named(filename.toLowerCase()) : undefined
  }

  const declaredPosters = (movie?.artwork ?? []).filter(art => art.role === 'poster')
  const poster = declaredPosters.map(art => declared(art.name)).find(Boolean)
    ?? uniqueFile(images.filter(file => fileStem(file.name) === `${name}-poster`))
    ?? (videos.length === 1 ? uniqueFile(images.filter(file => fileStem(file.name) === 'poster')) : undefined)

  const stills = new Map<string, TFile>()
  const fileKey = (file: TFile) => file.sha ? `sha:${file.sha.toLowerCase()}` : file.id
  function addStill(file?: TFile) {
    if (file && (!poster || fileKey(file) !== fileKey(poster)) && !stills.has(fileKey(file)))
      stills.set(fileKey(file), file)
  }

  for (const art of movie?.artwork ?? []) {
    if (art.role === 'fanart')
      addStill(declared(art.name))
  }

  const prefix = `${name}-fanart`
  const numbered = images.flatMap((file) => {
    const base = fileStem(file.name)
    const suffix = base.slice(prefix.length)
    return base.startsWith(prefix) && /^(?:[-_]?\d+)?$/.test(suffix)
      ? [{ file, order: Number(suffix.replace(/^[-_]/, '')) }]
      : []
  })
  for (const { file } of numbered.sort((a, b) => a.order - b.order))
    addStill(named(file.name.toLowerCase()))

  const actorPortraits = new Map<string, TFile>()
  if (movie?.actors?.length) {
    const actorArtwork = new Map<string, string>()
    for (const art of movie.artwork ?? []) {
      if (art.role === 'actor' && !actorArtwork.has(art.actor))
        actorArtwork.set(art.actor, art.name)
    }
    movie.actors.forEach((actor, index) => {
      const thumbName = actorArtwork.get(actor.name)
      const filename = thumbName && localArtworkName(thumbName)
      const matches = filename ? byName.get(filename.toLowerCase()) : undefined
      const file = matches && matches.length === 1 ? matches[0] : undefined
      if (file)
        stills.delete(fileKey(file))
      if (file && index < portraitLimit && !actorPortraits.has(actor.name))
        actorPortraits.set(actor.name, file)
    })
  }

  return {
    poster,
    stills: [...stills.values()],
    actorPortraits,
  }
}
