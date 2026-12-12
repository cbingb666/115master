import type { Share } from '@115master/drive115'
import type { NfoImageRole, NfoMovie } from './nfo'
import { getFilesItemParent, isNfoFile } from './filesItem'
import { isImageExtension } from './imageType'

export type NfoArtwork = NfoImageRole & { file: Share.Entity.FileItem }

const MAX_ARTWORK = 10
const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()

export function localArtworkName(value: string) {
  const name = value.replace(/^\.\//, '').trim()
  if (name.length <= 255 && !/[/\\:?\p{Cc}]/u.test(name) && isImageExtension(name.split('.').pop()?.toLowerCase() ?? ''))
    return name
}

export function matchNfoArtwork(
  item: Share.Entity.FileItem,
  declared: NfoMovie['artwork'],
  nearby: readonly Share.Entity.FilesItem[],
  complete = false,
): NfoArtwork[] {
  const parent = getFilesItemParent(item)
  if (!parent)
    return []
  const siblings = nearby.filter((file): file is Share.Entity.FileItem => file.fc === 1 && getFilesItemParent(file) === parent)
  const images = new Map<string, Share.Entity.FileItem>()
  for (const file of siblings) {
    if ((file.u || file.pc) && isImageExtension(file.n.split('.').pop()?.toLowerCase() ?? ''))
      images.set(file.n.toLowerCase(), file)
  }

  const found: NfoArtwork[] = []
  const used = new Set<string>()
  function add(image: NfoImageRole, file: Share.Entity.FileItem | undefined) {
    const limit = image.role === 'poster' || image.role === 'thumb' ? 1 : MAX_ARTWORK
    if (!file || used.has(file.fid) || found.filter(art => art.role === image.role).length >= limit)
      return
    found.push({ ...image, file })
    used.add(file.fid)
  }
  for (const { name, ...image } of declared ?? []) {
    const local = localArtworkName(name)
    if (local)
      add(image, images.get(local.toLowerCase()))
  }

  const filename = stem(item.n)
  const videoStems = new Set(siblings.filter(file => file.iv === 1).map(file => stem(file.n)))
  const canUseGeneric = complete
    && siblings.every(file => !isNfoFile(file) || file.fid === item.fid)
    && (videoStems.size === 0 || (videoStems.size === 1 && (videoStems.has(filename) || filename === 'movie')))
  const candidates = [...images.values()]
  const byStem = (key: string) => candidates.find(file => stem(file.n) === key)
  for (const role of ['poster', 'thumb'] as const) {
    add({ role }, byStem(`${filename}-${role}`))
    if (role === 'poster')
      add({ role }, byStem(filename))
    if (canUseGeneric)
      add({ role }, byStem(role))
  }

  function addFanart(prefix: string) {
    for (const { file } of candidates.flatMap((file) => {
      const key = stem(file.n)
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
