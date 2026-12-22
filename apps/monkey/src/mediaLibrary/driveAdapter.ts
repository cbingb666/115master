import type { Drive115, Share } from '@115master/drive115'
import type {
  DriveDirectoryEntry,
  DriveListVideosRequest,
  DriveVideoEntry,
  DriveVideoPage,
  LibraryDrivePort,
} from '@115master/media-library/legacy'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'

function toTimestampSeconds(raw: unknown): number {
  const num = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : 0
  if (!Number.isFinite(num) || num <= 0)
    return 0
  return num > 10_000_000_000 ? Math.floor(num / 1000) : Math.floor(num)
}

export function filesItemToDriveVideoEntry(item: Share.Entity.FileItem): DriveVideoEntry {
  const updatedAt = Math.max(toTimestampSeconds(item.t), toTimestampSeconds(item.tu))
  return {
    fid: getFilesItemId(item),
    parentId: getFilesItemParent(item) || '0',
    pickCode: item.pc || '',
    fileName: item.n || '',
    sizeBytes: Number(item.s) || 0,
    ...(item.sha ? { sha1: item.sha } : {}),
    ...(typeof item.play_long === 'number' && item.play_long > 0 ? { videoDurationSec: item.play_long } : {}),
    ...(typeof item.vdi === 'number' ? { vdi: item.vdi } : {}),
    updatedAt,
  }
}

export function createMonkeyDrivePort(drive: Drive115): LibraryDrivePort {
  return {
    async listVideos(req: DriveListVideosRequest): Promise<DriveVideoPage> {
      const response = await drive.file.getFiles({
        aid: 1,
        cid: req.cid,
        offset: req.offset,
        limit: req.limit,
        type: 4,
        show_dir: 0,
        cur: req.cur ?? 0,
        o: req.order ?? 'user_ptime',
        asc: req.asc ?? 0,
        custom_order: 1,
      }, req.signal)

      if (!response?.state) {
        const err = new Error(response?.error || '暂时无法连接网盘') as Error & { code?: number }
        if (response?.errNo)
          err.code = Number(response.errNo)
        throw err
      }

      const items: DriveVideoEntry[] = []
      for (const raw of response.data ?? []) {
        if (raw.fc !== 1)
          continue
        items.push(filesItemToDriveVideoEntry(raw))
      }

      const totalCount = typeof response.count === 'number' && Number.isFinite(response.count)
        ? response.count
        : undefined
      const hasMore = totalCount !== undefined
        ? req.offset + items.length < totalCount
        : items.length >= req.limit

      return { items, totalCount, hasMore }
    },

    async listSubfolders(cid: string, signal: AbortSignal): Promise<DriveDirectoryEntry[]> {
      const result: DriveDirectoryEntry[] = []
      let offset = 0
      const limit = 1150

      while (true) {
        signal.throwIfAborted()
        const response = await drive.file.getFiles({
          aid: 1,
          cid,
          offset,
          limit,
          show_dir: 1,
          cur: 1,
          fc_mix: 0,
          o: 'file_name',
          asc: 1,
          custom_order: 1,
        }, signal)
        if (!response?.state)
          throw new Error(response?.error || '无法加载目录列表')

        const pageItems = response.data ?? []
        for (const item of pageItems) {
          if (item.fc === 0) {
            result.push({
              cid: item.cid,
              parentId: item.pid || cid,
              name: item.n,
            })
          }
        }
        offset += pageItems.length
        const total = typeof response.count === 'number' ? response.count : undefined
        if (!pageItems.length || (total !== undefined && offset >= total) || pageItems.length < limit)
          break
      }

      return result
    },

    async getFolderInfo(cid: string, signal: AbortSignal) {
      if (!cid || cid === '0') {
        return { cid: '0', name: '全部文件', parentId: '0', parentNames: [], available: true }
      }
      const response = await drive.file.getFileInfo({ cid }, signal)
      if (!response?.state || !response.data)
        return { cid, name: cid, available: false }
      const data = response.data
      const available = data.availability_state !== 1 && data.file_category === 0
      const paths = Array.isArray(data.paths) ? data.paths : []
      const parentNames = [...paths]
        .reverse()
        .map(node => node.file_name)
        .filter((name): name is string => Boolean(name && name !== '全部文件'))
      return {
        cid: String(data.file_id || cid),
        name: data.file_name || cid,
        parentId: data.parent_id ? String(data.parent_id) : undefined,
        parentNames,
        available,
      }
    },
  }
}
