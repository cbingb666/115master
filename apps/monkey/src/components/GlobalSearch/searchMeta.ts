import type { SearchRequestGate } from './searchRequestGate'
import { onScopeDispose, shallowReactive, watch } from 'vue'
import { ALL_FILES_LABEL } from '@/constants'
import { rememberFolderMetaIds } from '@/mediaLibrary/folderHierarchy'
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
  parent_id?: unknown
  paths?: unknown
  count?: unknown
  folder_count?: unknown
}

interface PathNode {
  id: string
  name: string
}

function finiteCount(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '')
    return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined
}

function normalizeId(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number')
    return ''
  return String(raw).trim()
}

function parsePathNodes(rawPaths: unknown, ownCid: string): PathNode[] {
  const nodes: PathNode[] = []
  if (!Array.isArray(rawPaths))
    return nodes
  for (const rawNode of rawPaths) {
    if (!rawNode || typeof rawNode !== 'object')
      continue
    const node = rawNode as { file_id?: unknown, cid?: unknown, id?: unknown, file_name?: unknown, name?: unknown }
    const id = normalizeId(node.file_id ?? node.cid ?? node.id)
    const rawName = typeof node.file_name === 'string'
      ? node.file_name
      : typeof node.name === 'string' ? node.name : ''
    const name = id === '0' ? ALL_FILES_LABEL : rawName.trim()
    if (!id && !name)
      continue
    nodes.push({ id, name })
  }
  /** 部分真实响应会把目标目录自身也放进 paths；展示父路径时去掉尾部自身节点。 */
  const last = nodes[nodes.length - 1]
  if (last && ownCid && last.id === ownCid)
    nodes.pop()
  return nodes
}

function displayPathFromNames(names: readonly string[]): string {
  return names.filter(Boolean).join(' / ') || ALL_FILES_LABEL
}

function parseFolderInfo(cid: string, data: FolderInfoData) {
  const nodes = parsePathNodes(data.paths, cid)
  const names = nodes.map(node => node.name).filter(Boolean)
  const ownName = typeof data.file_name === 'string' ? data.file_name.trim() : ''
  if (ownName && names[names.length - 1] !== ownName)
    names.push(ownName)
  const fileCount = finiteCount(data.count)
  const folderCount = finiteCount(data.folder_count)
  const count = fileCount !== undefined || folderCount !== undefined
    ? (fileCount ?? 0) + (folderCount ?? 0)
    : undefined
  const meta: SearchFolderMeta = {
    path: displayPathFromNames(names),
    parentPath: names.length > 1 ? displayPathFromNames(names.slice(0, -1)) : ALL_FILES_LABEL,
    ...(count !== undefined ? { count } : {}),
  }

  const ancestorNames: string[] = []
  const ancestors: Array<readonly [string, SearchFolderMeta]> = []
  for (const node of nodes) {
    if (!node.name)
      continue
    ancestorNames.push(node.name)
    if (!node.id || node.id === '0' || node.id === cid)
      continue
    ancestors.push([node.id, {
      path: displayPathFromNames(ancestorNames),
      parentPath: ancestorNames.length > 1
        ? displayPathFromNames(ancestorNames.slice(0, -1))
        : ALL_FILES_LABEL,
    }])
  }

  return {
    meta,
    ancestors,
    pathIds: nodes.map(node => node.id).filter(Boolean),
  }
}

export interface UseSearchFolderMetaOptions {
  active: () => boolean
  gate: Pick<SearchRequestGate, 'run'>
  sourceId?: () => string | undefined
}

/**
 * 按需读取结果行父目录的路径与项数。
 *
 * - 由调用方传入仍缺路径的目录 ID（同一父目录只请求一次，不逐行请求）；
 * - 所有请求经搜索请求闸门串行排队，可被查询变化/关闭取消；
 * - 失败不永久缓存，后续重新需要时可再次尝试；
 * - 接口返回的祖先路径同时缓存，并记录目录父子关系供当前文件夹范围离线过滤。
 */
export function useSearchFolderMeta(options: UseSearchFolderMetaOptions) {
  const { active, gate, sourceId } = options
  const metas = shallowReactive(new Map<string, SearchFolderMeta>())
  const controllers = new Map<string, AbortController>()
  const queue: string[] = []
  const desired = new Set<string>()
  let activeCid: string | undefined
  let disposed = false

  function forget(cid: string, controller: AbortController) {
    if (controllers.get(cid) !== controller)
      return
    controllers.delete(cid)
    const index = queue.indexOf(cid)
    if (index >= 0)
      queue.splice(index, 1)
    if (activeCid === cid)
      activeCid = undefined
  }

  async function load(cid: string, controller: AbortController) {
    try {
      const result = await gate.run(controller.signal, () => drive115.file.getFileInfo({ cid }, controller.signal))
      if (controller.signal.aborted || disposed)
        return
      if (!result?.state || !result.data)
        throw new Error('目录信息不可用')
      const data = result.data as FolderInfoData
      const parsed = parseFolderInfo(cid, data)
      metas.set(cid, parsed.meta)
      for (const [ancestorId, ancestorMeta] of parsed.ancestors) {
        if (!metas.has(ancestorId))
          metas.set(ancestorId, ancestorMeta)
      }
      const sid = sourceId?.()
      if (sid)
        rememberFolderMetaIds(sid, cid, parsed.pathIds, data.parent_id)
    }
    catch {
      // 限流、网络或接口失败不写入永久失败缓存；保留已有缓存并允许下次重新请求。
    }
    finally {
      forget(cid, controller)
      if (!disposed)
        drain()
    }
  }

  function drain() {
    if (disposed || !active() || activeCid)
      return
    while (queue.length) {
      const cid = queue.shift()!
      if (!desired.has(cid) || metas.has(cid))
        continue
      const controller = new AbortController()
      controllers.set(cid, controller)
      activeCid = cid
      void load(cid, controller)
      return
    }
  }

  function cancelAll() {
    desired.clear()
    queue.length = 0
    const pending = [...controllers.values()]
    controllers.clear()
    activeCid = undefined
    for (const controller of pending)
      controller.abort()
  }

  /** 声明当前界面仍需要的父目录 ID 集合；未在集合中的排队或进行中请求会被取消。 */
  function sync(cids: readonly string[]) {
    if (disposed)
      return
    if (!active()) {
      cancelAll()
      return
    }
    desired.clear()
    const wanted = new Set<string>()
    for (const rawCid of cids) {
      const cid = normalizeId(rawCid)
      if (!cid || cid === '0' || metas.has(cid))
        continue
      wanted.add(cid)
      desired.add(cid)
    }
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (!wanted.has(queue[index]!))
        queue.splice(index, 1)
    }
    if (activeCid && !wanted.has(activeCid) && !metas.has(activeCid)) {
      const controller = controllers.get(activeCid)
      if (controller) {
        forget(activeCid, controller)
        controller.abort()
      }
    }
    for (const cid of wanted) {
      if (!controllers.has(cid))
        queue.push(cid)
    }
    drain()
  }

  watch(active, (value) => {
    if (!value)
      cancelAll()
    else
      drain()
  }, { flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    cancelAll()
  })

  return { metas, sync }
}
