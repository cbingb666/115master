import type { Share } from '@115master/drive115'
import type { NfoDirectoryFile, NfoDirectoryPort, NfoDocument, NfoImageRole, NfoMovie } from '@115master/movie-source'
import { getNfoDetails as buildNfoDetails, findVideoNfoWithPort, loadNfoWithPort, MAX_NFO_BYTES, NFO_SIZE_ERROR } from '@115master/movie-source'
import { imageUrl } from '@/components/FileInfo/image'
import { fetchDriveListPage } from '@/hooks/useDriveList/query'
import { drive115 } from '@/utils/drive115Instance'
import { convertToUtf8Blob } from '@/utils/encoding'
import { getFilesItemParent } from '@/utils/filesItem'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseResourceUrl } from '@/utils/resourceUrl'

export { NFO_SIZE_ERROR }

export type NfoArtwork = NfoImageRole & { file: Share.Entity.FileItem }

export interface DriveNfoFile extends NfoDirectoryFile {
  raw: Share.Entity.FileItem
}

export function toDriveNfoFile(item: Share.Entity.FileItem): DriveNfoFile {
  return {
    id: item.fid,
    parentId: getFilesItemParent(item),
    name: item.n,
    isVideo: item.iv === 1,
    size: Number(item.s),
    sha: item.sha,
    updatedAt: item.tu,
    pickCode: item.pc,
    thumbnailUrl: item.u,
    raw: item,
  }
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

function createDriveNfoPort(): NfoDirectoryPort<DriveNfoFile> {
  return {
    async readFileBytes(file, signal) {
      const item = file.raw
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
      const buffer = await response.arrayBuffer()
      signal.throwIfAborted()
      if (buffer.byteLength > MAX_NFO_BYTES)
        throw new RangeError(NFO_SIZE_ERROR)

      return {
        bytes: new Uint8Array(buffer),
        contentType: response.headers.get('content-type') ?? '',
      }
    },

    async decodeBytes(bytes, contentType) {
      const buffer = new Uint8Array(bytes).buffer
      const utf8 = await convertToUtf8Blob(buffer, contentType)
      return utf8.text()
    },

    async listDirectory(parentId, signal) {
      const page = await fetchDriveListPage(nfoDirectoryRequest(parentId), signal)
      const files = page.items.filter((entry): entry is Share.Entity.FileItem => entry.fc === 1).map(toDriveNfoFile)
      return { items: files, complete: page.items.length >= page.total }
    },

    async searchImages(parentId, keyword, signal) {
      const result = await fetchDriveListPage({
        ...nfoDirectoryRequest(parentId),
        search: true,
        keyword,
        type: '2',
        fc: '2',
        size: 50,
      }, signal)
      return result.items.filter((entry): entry is Share.Entity.FileItem => entry.fc === 1).map(toDriveNfoFile)
    },

    async resolveImageUrl(file, signal) {
      const result = await drive115.image.getFilesImage({ pickcode: file.raw.pc }, signal)
      if (!result?.state || !result.data)
        return undefined
      const { url, source_url, origin_url } = result.data
      return imageUrl(url) ?? imageUrl(source_url) ?? imageUrl(origin_url)
    },
  }
}

export async function findDriveVideoNfo(
  video: { file_id: string, parent_id: string, file_name: string },
  signal: AbortSignal,
) {
  const result = await findVideoNfoWithPort(
    { id: video.file_id, parentId: video.parent_id, name: video.file_name },
    signal,
    {
      async listDirectory(parentId, activeSignal) {
        const page = await fetchDriveListPage(nfoDirectoryRequest(parentId), activeSignal)
        const files = page.items.filter((entry): entry is Share.Entity.FileItem => entry.fc === 1).map(toDriveNfoFile)
        return { items: files, complete: page.items.length >= page.total }
      },
      async searchFiles(parentId, keyword, activeSignal) {
        const page = await fetchDriveListPage({
          ...nfoDirectoryRequest(parentId),
          search: true,
          keyword,
          fc: '2',
        }, activeSignal)
        return page.items.filter((entry): entry is Share.Entity.FileItem => entry.fc === 1).map(toDriveNfoFile)
      },
    },
  )
  if (!result)
    return undefined
  return {
    item: result.item.raw,
    items: result.items.map(entry => entry.raw),
    complete: result.complete,
  }
}

export async function loadDriveNfo(
  item: Share.Entity.FileItem,
  signal: AbortSignal,
  directory: () => {
    items: readonly Share.Entity.FilesItem[]
    coverage: 'complete' | 'firstPage' | 'partial'
  },
  onReady: (document: NfoDocument, artwork: NfoArtwork[]) => void,
): Promise<void> {
  const port = createDriveNfoPort()
  await loadNfoWithPort(
    toDriveNfoFile(item),
    signal,
    port,
    () => {
      const snapshot = directory()
      return {
        items: snapshot.items
          .filter((entry): entry is Share.Entity.FileItem => entry.fc === 1)
          .map(toDriveNfoFile),
        coverage: snapshot.coverage,
      }
    },
    (document, matched) => {
      const artwork: NfoArtwork[] = matched.map(({ file, ...role }) => ({
        ...role,
        file: file.thumbnailUrl === file.raw.u
          ? file.raw
          : { ...file.raw, u: file.thumbnailUrl ?? file.raw.u },
      }))
      onReady(document, artwork)
    },
  )
}

export function getDriveNfoDetails(movie: NfoMovie, artwork: NfoArtwork[]) {
  const mapped = artwork.map(({ file, ...role }) => ({ ...role, file: toDriveNfoFile(file) }))
  const details = buildNfoDetails(movie, mapped)
  if (!details)
    return undefined
  return { ...details, artwork }
}

export type DriveNfoDetailsData = NonNullable<ReturnType<typeof getDriveNfoDetails>>
