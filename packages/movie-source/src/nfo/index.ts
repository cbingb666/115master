import type { NfoDocument, NfoMovie } from '../model/nfo.ts'
import type { ArtworkHandle, MovieSourceResult, XmlDocumentParser } from '../model/types.ts'
import type { NfoArtworkMatch, NfoDirectoryFile } from './artwork.ts'
import { findStrictVideoNfo, isNfoFilename, localArtworkName, matchNfoArtwork, matchStrictNfoArtwork } from './artwork.ts'
import { decodeNfoCp437, detectXmlDeclaredEncoding } from './encoding.ts'
import { parseNfo, parseStrictNfoBytes } from './parse.ts'

export const MAX_NFO_BYTES = 2 * 1024 * 1024
export const NFO_SIZE_ERROR = 'NFO 文件超过 2 MiB，无法预览'
const MAX_IMAGE_LOOKUPS = 4

export interface NfoDirectorySnapshot<TFile extends NfoDirectoryFile> {
  items: readonly TFile[]
  coverage: 'complete' | 'firstPage' | 'partial'
}

/** 宿主目录与文件下载端口：将网盘目录分页、搜索与配图直链策略与核心 NFO 引擎解耦。 */
export interface NfoDirectoryPort<TFile extends NfoDirectoryFile = NfoDirectoryFile> {
  readFileBytes: (file: TFile, signal: AbortSignal) => Promise<{ bytes: Uint8Array, contentType?: string }>
  decodeBytes?: (bytes: Uint8Array, contentType: string) => Promise<string>
  listDirectory?: (parentId: string, signal: AbortSignal) => Promise<{ items: readonly TFile[], complete: boolean }>
  searchImages?: (parentId: string, keyword: string, signal: AbortSignal) => Promise<readonly TFile[]>
  resolveImageUrl?: (file: TFile, signal: AbortSignal) => Promise<string | undefined>
  parseXml?: XmlDocumentParser
}

export async function decodeNfoDocument(
  bytes: Uint8Array,
  contentType = '',
  options: { decodeBytes?: (bytes: Uint8Array, contentType: string) => Promise<string>, parseXml?: XmlDocumentParser } = {},
): Promise<NfoDocument> {
  const cp437 = decodeNfoCp437(bytes)
  if (cp437 !== undefined)
    return parseNfo(cp437, options.parseXml)

  const encoding = detectXmlDeclaredEncoding(bytes)
  const charset = encoding ? `text/xml; charset=${encoding}` : contentType
  const raw = options.decodeBytes
    ? await options.decodeBytes(bytes, charset)
    : new TextDecoder(encoding ?? 'utf-8').decode(bytes)
  return parseNfo(raw, options.parseXml)
}

/** 播放页与 .nfo 预览使用的渐进式 NFO 加载器：先回调正文，再按需补找目录配图和缩略图直链。 */
export async function loadNfoWithPort<TFile extends NfoDirectoryFile>(
  item: TFile,
  signal: AbortSignal,
  port: NfoDirectoryPort<TFile>,
  getDirectory: () => NfoDirectorySnapshot<TFile>,
  onReady: (document: NfoDocument, artwork: NfoArtworkMatch<TFile>[]) => void,
): Promise<void> {
  if ((item.size ?? 0) > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)
  const { bytes, contentType } = await port.readFileBytes(item, signal)
  signal.throwIfAborted()
  if (bytes.byteLength > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)

  const document = await decodeNfoDocument(bytes, contentType, {
    decodeBytes: port.decodeBytes,
    parseXml: port.parseXml,
  })
  signal.throwIfAborted()
  if (!document.movie) {
    onReady(document, [])
    return
  }

  const { items: nearby, coverage } = getDirectory()
  const complete = coverage === 'complete'
  const declared = document.movie.artwork
  let artwork = matchNfoArtwork(item, declared, nearby, complete)
  function emit() {
    if (!signal.aborted)
      onReady(document, artwork.filter(image => image.file.thumbnailUrl))
  }
  emit()

  if (!complete && item.parentId && (port.listDirectory || port.searchImages)) {
    artwork = await findExtraArtwork(item, declared, nearby, signal, coverage === 'firstPage', port).catch(() => artwork)
    emit()
  }

  if (!port.resolveImageUrl)
    return

  for (const image of artwork.filter(entry => !entry.file.thumbnailUrl).slice(0, MAX_IMAGE_LOOKUPS)) {
    signal.throwIfAborted()
    const src = await port.resolveImageUrl(image.file, signal).catch(() => undefined)
    if (!src)
      continue
    image.file = { ...image.file, thumbnailUrl: src }
    emit()
  }
}

async function findExtraArtwork<TFile extends NfoDirectoryFile>(
  item: TFile,
  declared: NfoMovie['artwork'],
  nearby: readonly TFile[],
  signal: AbortSignal,
  hasFirstPage: boolean,
  port: NfoDirectoryPort<TFile>,
): Promise<NfoArtworkMatch<TFile>[]> {
  signal.throwIfAborted()
  let siblings = nearby
  if (!hasFirstPage && port.listDirectory) {
    const page = await port.listDirectory(item.parentId, signal)
    if (page.complete)
      return matchNfoArtwork(item, declared, page.items, true)
    siblings = [...nearby, ...page.items]
  }

  if (!port.searchImages)
    return matchNfoArtwork(item, declared, siblings)

  const stem = item.name.slice(0, -4)
  const keywords = new Set(stem ? [stem] : [])
  for (const { name } of declared ?? []) {
    const filename = localArtworkName(name)
    if (filename && !siblings.some(file => file.name === filename && file.parentId === item.parentId))
      keywords.add(filename)
    if (keywords.size >= MAX_IMAGE_LOOKUPS)
      break
  }
  const matches = await Promise.all(Array.from(keywords, keyword =>
    port.searchImages!(item.parentId, keyword, signal).catch(() => [] as readonly TFile[])))
  signal.throwIfAborted()
  return matchNfoArtwork(item, declared, [...siblings, ...matches.flat()])
}

export interface VideoNfoLookupPort<TFile extends NfoDirectoryFile = NfoDirectoryFile> {
  listDirectory: (parentId: string, signal: AbortSignal) => Promise<{ items: readonly TFile[], complete: boolean }>
  searchFiles?: (parentId: string, keyword: string, signal: AbortSignal) => Promise<readonly TFile[]>
}

export interface VideoNfoLookupTarget {
  id: string
  parentId: string
  name: string
}

export interface VideoNfoLookupResult<TFile extends NfoDirectoryFile = NfoDirectoryFile> {
  item: TFile
  items: readonly TFile[]
  complete: boolean
}

/** 播放页等非严格场景下的本地 NFO 定位策略：先列首屏匹配同名 .nfo，不全则按完整文件名补查，完整单视频目录兜底 movie.nfo。 */
export async function findVideoNfoWithPort<TFile extends NfoDirectoryFile>(
  video: VideoNfoLookupTarget,
  signal: AbortSignal,
  port: VideoNfoLookupPort<TFile>,
): Promise<VideoNfoLookupResult<TFile> | undefined> {
  if (!video.parentId || !video.name)
    return undefined
  const { items, complete } = await port.listDirectory(video.parentId, signal)
  signal.throwIfAborted()

  const filename = `${video.name.replace(/\.[^.]+$/, '')}.nfo`
  const match = (files: readonly TFile[], name: string) =>
    files.find(file =>
      file.parentId === video.parentId
      && isNfoFilename(file.name)
      && file.name.toLowerCase() === name.toLowerCase(),
    )

  let item = match(items, filename)
  if (!item && !complete && port.searchFiles) {
    const searched = await port.searchFiles(video.parentId, filename, signal)
    signal.throwIfAborted()
    item = match(searched, filename)
  }
  if (!item && complete) {
    const videos = items.filter(file => file.parentId === video.parentId && Boolean(file.isVideo))
    if (videos.length === 1 && videos[0]?.id === video.id)
      item = match(items, 'movie.nfo')
  }
  if (item)
    return { item, items, complete }
  return undefined
}

export interface StrictLocalNfoPort<TFile extends NfoDirectoryFile, Ctx> {
  readNfoBytes: (file: TFile, ctx: Ctx) => Promise<Uint8Array>
  createImageHandle: (role: 'poster' | 'fanart' | 'actor', file: TFile, actor?: string) => ArtworkHandle<Ctx>
  parseXml?: XmlDocumentParser
  portraitLimit?: number
}

/** 严格本地 NFO 解析入口（供长廊与未来影库）：产出完整标准 NfoMovie 与按需懒加载配图句柄。 */
export async function loadStrictLocalNfo<TFile extends NfoDirectoryFile, Ctx>(
  video: TFile,
  files: readonly TFile[],
  ctx: Ctx,
  port: StrictLocalNfoPort<TFile, Ctx>,
): Promise<{ result?: MovieSourceResult<Ctx>, poster?: ArtworkHandle<Ctx>, stills: ArtworkHandle<Ctx>[], portraits: ArtworkHandle<Ctx>[] }> {
  const { nfo, videos, byName } = findStrictVideoNfo(video, files)
  const document = nfo
    ? parseStrictNfoBytes(await port.readNfoBytes(nfo, ctx), video.name, port.parseXml)
    : undefined
  const matched = matchStrictNfoArtwork(video, document?.movie, files, videos, byName, port.portraitLimit ?? 3)
  const poster = matched.poster ? port.createImageHandle('poster', matched.poster) : undefined
  const stills = matched.stills.map(file => port.createImageHandle('fanart', file))
  const portraits = [...matched.actorPortraits.entries()].map(([actor, file]) => port.createImageHandle('actor', file, actor))

  if (!document?.movie)
    return { poster, stills, portraits }

  return {
    result: {
      movie: document.movie,
      provider: { id: 'NFO', name: 'NFO' },
      sources: ['NFO'],
      artwork: { poster, stills, portraits },
    },
    poster,
    stills,
    portraits,
  }
}

export {
  fileStem,
  findStrictVideoNfo,
  isImageExtension,
  isNfoFilename,
  isVideoDirectoryFile,
  localArtworkName,
  matchNfoArtwork,
  matchStrictNfoArtwork,
  NFO_IMAGE_EXTENSIONS,
} from './artwork.ts'
export type { NfoArtworkMatch, NfoDirectoryFile, StrictDirectoryArtwork } from './artwork.ts'
export { getNfoDetails } from './details.ts'
export type { NfoDetailsData } from './details.ts'
export { decodeNfoCp437, detectXmlDeclaredEncoding } from './encoding.ts'
export {
  parseNfo,
  parseStrictNfoBytes,
  parseStrictNfoFacts,
  STRICT_NFO_PARSER_REV,
  verifyStrictNfoFactsForVideo,
} from './parse.ts'
export type { StrictNfoFacts } from './parse.ts'
