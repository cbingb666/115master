import type { Share } from '@115master/drive115'
import type { NfoDocument, NfoMovie } from '@/utils/nfo'
import type { NfoArtwork } from '@/utils/nfoArtwork'
import { imageUrl } from '@/components/FileInfo/image'
import { fetchDriveListPage } from '@/hooks/useDriveList/query'
import { drive115 } from '@/utils/drive115Instance'
import { convertToUtf8Blob } from '@/utils/encoding'
import { getFilesItemParent } from '@/utils/filesItem'
import { parseNfo } from '@/utils/nfo'
import { localArtworkName, matchNfoArtwork } from '@/utils/nfoArtwork'
import { decodeNfoCp437 } from '@/utils/nfoEncoding'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseResourceUrl } from '@/utils/resourceUrl'

const MAX_NFO_BYTES = 2 * 1024 * 1024
const MAX_IMAGE_LOOKUPS = 4
export const NFO_SIZE_ERROR = 'NFO 文件超过 2 MiB，无法预览'

async function readNfo(item: Share.Entity.FileItem, signal: AbortSignal) {
  if (Number(item.s) > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)
  if (!item.pc.trim())
    throw new Error('缺少文件提取码，请刷新文件列表后重试')

  const result = await drive115.video.getFileDownloadUrl(item.pc, signal)
  signal.throwIfAborted()
  if (Number(result.file_size) > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)
  const href = parseResourceUrl(result.url.url).href
  const response = await GMRequestInstance.get(href, {
    signal,
    responseType: 'arraybuffer',
    redirect: 'follow',
    maxResponseBytes: MAX_NFO_BYTES,
  })
  signal.throwIfAborted()
  if (!response.ok)
    throw new Error(`NFO 加载失败（${response.status}），请重试`)
  if (Number(response.headers.get('content-length')) > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  if (bytes.byteLength > MAX_NFO_BYTES)
    throw new RangeError(NFO_SIZE_ERROR)

  const cp437 = decodeNfoCp437(new Uint8Array(bytes))
  if (cp437 !== undefined)
    return parseNfo(cp437)

  const prefix = String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 512)))
  const encoding = prefix.match(/^\s*<\?xml\s[^?]*\bencoding\s*=\s*(["'])([\w.-]+)\1/i)?.[2]
  const charset = encoding ? `text/xml; charset=${encoding}` : response.headers.get('content-type') ?? ''
  const utf8 = await convertToUtf8Blob(bytes, charset)
  const raw = await utf8.text()
  signal.throwIfAborted()
  return parseNfo(raw)
}

export function nfoDirectoryRequest(cid: string) {
  return {
    area: 'all',
    cid,
    search: false,
    page: 1,
    size: 200,
    order: '',
    asc: 0,
    fcMix: 0,
    suffix: '',
    type: '',
    fc: '',
    nf: '',
    keyword: '',
    tags: '',
    date: '',
    star: '',
  }
}

async function findArtwork(
  item: Share.Entity.FileItem,
  declared: NfoMovie['artwork'],
  nearby: readonly Share.Entity.FilesItem[],
  signal: AbortSignal,
  hasFirstPage: boolean,
) {
  signal.throwIfAborted()
  const cid = getFilesItemParent(item)
  if (!cid)
    return []
  const request = nfoDirectoryRequest(cid)
  let siblings = nearby
  if (!hasFirstPage) {
    const page = await fetchDriveListPage(request, signal)
    if (page.items.length >= page.total)
      return matchNfoArtwork(item, declared, page.items, true)
    siblings = [...nearby, ...page.items]
  }

  const stem = item.n.slice(0, -4)
  const keywords = new Set(stem ? [stem] : [])
  for (const { name } of declared ?? []) {
    const filename = localArtworkName(name)
    if (filename && !siblings.some(file => file.n === filename && getFilesItemParent(file) === cid))
      keywords.add(filename)
    if (keywords.size >= MAX_IMAGE_LOOKUPS)
      break
  }
  const matches = await Promise.all(Array.from(keywords, async (keyword) => {
    try {
      const result = await fetchDriveListPage({ ...request, search: true, keyword, type: '2', fc: '2', size: 50 }, signal)
      return result.items
    }
    catch {
      return []
    }
  }))
  signal.throwIfAborted()
  return matchNfoArtwork(item, declared, [...siblings, ...matches.flat()])
}

export async function loadNfo(
  item: Share.Entity.FileItem,
  signal: AbortSignal,
  directory: () => {
    items: readonly Share.Entity.FilesItem[]
    coverage: 'complete' | 'firstPage' | 'partial'
  },
  onReady: (document: NfoDocument, artwork: NfoArtwork[]) => void,
) {
  const document = await readNfo(item, signal)
  signal.throwIfAborted()
  if (!document.movie) {
    onReady(document, [])
    return
  }
  const { items: nearby, coverage } = directory()
  const complete = coverage === 'complete'
  const declared = document.movie.artwork
  let artwork = matchNfoArtwork(item, declared, nearby, complete)
  function show() {
    if (!signal.aborted)
      onReady(document, artwork.filter(image => image.file.u))
  }
  show()
  if (!complete) {
    artwork = await findArtwork(item, declared, nearby, signal, coverage === 'firstPage').catch(() => artwork)
    show()
  }
  for (const image of artwork.filter(image => !image.file.u).slice(0, MAX_IMAGE_LOOKUPS)) {
    signal.throwIfAborted()
    const result = await drive115.image.getFilesImage({ pickcode: image.file.pc }, signal).catch(() => undefined)
    if (!result?.state || !result.data)
      continue
    const { url, source_url, origin_url } = result.data
    const src = imageUrl(url) ?? imageUrl(source_url) ?? imageUrl(origin_url)
    if (!src)
      continue
    image.file = { ...image.file, u: src }
    show()
  }
}
