import { onScopeDispose, shallowReactive, watch } from 'vue'
import { ALL_FILES_LABEL } from '@/constants'
import { drive115 } from '@/utils/drive115Instance'

export interface SearchFolderMeta {
  /** 包含目录自身名称的完整展示路径。 */
  path: string
  /** 所在父目录展示路径，用于文件夹行副标题。 */
  parentPath: string
  /** 目录内文件与子文件夹总数（接口提供时）。 */
  count?: number
}

interface FolderInfoData {
  file_name?: unknown
  paths?: unknown
  count?: unknown
  folder_count?: unknown
}

function finiteCount(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '')
    return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined
}

function parseFolderMeta(data: FolderInfoData): SearchFolderMeta {
  const pathNodes = Array.isArray(data.paths) ? [...data.paths] : []
  const names: string[] = []
  for (const rawNode of pathNodes) {
    if (!rawNode || typeof rawNode !== 'object')
      continue
    const node = rawNode as { file_id?: unknown, cid?: unknown, file_name?: unknown, name?: unknown }
    const id = String(node.file_id ?? node.cid ?? '')
    const name = id === '0'
      ? ALL_FILES_LABEL
      : typeof node.file_name === 'string'
        ? node.file_name
        : typeof node.name === 'string' ? node.name : ''
    if (name)
      names.push(name)
  }
  const ownName = typeof data.file_name === 'string' ? data.file_name : ''
  if (ownName && names[names.length - 1] !== ownName)
    names.push(ownName)
  const fileCount = finiteCount(data.count)
  const folderCount = finiteCount(data.folder_count)
  const count = fileCount !== undefined || folderCount !== undefined
    ? (fileCount ?? 0) + (folderCount ?? 0)
    : undefined
  return {
    path: names.join(' / ') || ALL_FILES_LABEL,
    parentPath: names.length > 1 ? names.slice(0, -1).join(' / ') : ALL_FILES_LABEL,
    ...(count !== undefined ? { count } : {}),
  }
}

/** 按需读取结果行所在目录的路径与项数，串行排队并按 cid 缓存。 */
export function useSearchFolderMeta(active: () => boolean) {
  const metas = shallowReactive(new Map<string, SearchFolderMeta>())
  const queue = new Set<string>()
  const pending = new Map<string, AbortController>()
  const failed = new Set<string>()
  let disposed = false

  async function load(cid: string, controller: AbortController) {
    try {
      const result = await drive115.file.getFileInfo({ cid }, controller.signal)
      if (controller.signal.aborted || disposed)
        return
      if (!result?.state || !result.data)
        throw new Error('目录信息不可用')
      const meta = parseFolderMeta(result.data as FolderInfoData)
      metas.set(cid, meta)
    }
    catch {
      if (!controller.signal.aborted)
        failed.add(cid)
    }
    finally {
      pending.delete(cid)
      if (controller.signal.aborted && !disposed)
        queue.add(cid)
      drain()
    }
  }

  const MAX_PENDING = 1

  function drain() {
    if (disposed || !active())
      return
    for (const cid of queue) {
      if (pending.size >= MAX_PENDING)
        return
      queue.delete(cid)
      if (metas.has(cid))
        continue
      const controller = new AbortController()
      pending.set(cid, controller)
      void load(cid, controller)
    }
  }

  function resolve(cid: string) {
    if (disposed || !active() || !cid || cid === '0' || metas.has(cid) || pending.has(cid) || queue.has(cid) || failed.has(cid))
      return
    queue.add(cid)
    drain()
  }

  watch(active, (value) => {
    if (value)
      drain()
    else
      pending.forEach(controller => controller.abort())
  }, { flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    queue.clear()
    pending.forEach(controller => controller.abort())
  })

  return { metas, resolve }
}
