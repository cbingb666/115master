import { reactive } from 'vue'

const STORAGE_PREFIX = '115Master_folder_parents_'
const EMPTY: Readonly<Record<string, string>> = Object.freeze({})
const state = reactive<Record<string, Record<string, string>>>({})
const loaded = new Set<string>()

function storageKey(sourceId: string): string {
  return `${STORAGE_PREFIX}${sourceId}`
}

function normalizeId(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number')
    return undefined
  const value = String(raw).trim()
  return value || undefined
}

function ensureLoaded(sourceId: string) {
  if (!sourceId || loaded.has(sourceId))
    return
  loaded.add(sourceId)
  const map: Record<string, string> = {}
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(storageKey(sourceId))
    const parsed = raw ? JSON.parse(raw) as unknown : undefined
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [child, parent] of Object.entries(parsed as Record<string, unknown>)) {
        const normalizedChild = normalizeId(child)
        const normalizedParent = normalizeId(parent)
        if (normalizedChild && normalizedParent && normalizedChild !== normalizedParent && normalizedChild !== '0')
          map[normalizedChild] = normalizedParent
      }
    }
  }
  catch {
    // 本地缓存损坏时按未知处理，后续目录信息会重新补齐。
  }
  state[sourceId] = map
}

function persist(sourceId: string) {
  try {
    if (typeof localStorage === 'undefined')
      return
    localStorage.setItem(storageKey(sourceId), JSON.stringify(state[sourceId] ?? {}))
  }
  catch {
    // 忽略隐私模式或配额错误，内存缓存仍然有效。
  }
}

/** 读取某账号来源已知的目录父子关系（nativeId -> parentNativeId）。 */
export function folderParentsFor(sourceId: string): Readonly<Record<string, string>> {
  if (!sourceId)
    return EMPTY
  ensureLoaded(sourceId)
  return state[sourceId] ?? EMPTY
}

/** 记录若干目录父子边，供当前文件夹范围按 nativeId 关系判断子树。 */
export function rememberFolderEdges(sourceId: string, edges: readonly (readonly [string, string])[]) {
  if (!sourceId || !edges.length)
    return
  ensureLoaded(sourceId)
  const map = state[sourceId] ?? (state[sourceId] = {})
  let changed = false
  for (const [rawChild, rawParent] of edges) {
    const child = normalizeId(rawChild)
    const parent = normalizeId(rawParent)
    if (!child || !parent || child === parent || child === '0')
      continue
    if (map[child] !== parent) {
      map[child] = parent
      changed = true
    }
  }
  if (changed)
    persist(sourceId)
}

/** 记录一条根到当前目录的路径（如 `0 -> 100 -> 103`）中相邻目录的父子边。 */
export function rememberFolderPathIds(sourceId: string, pathIds: readonly unknown[]) {
  const clean = pathIds.map(normalizeId).filter((id): id is string => !!id)
  if (clean.length < 2)
    return
  const edges: Array<readonly [string, string]> = []
  for (let index = 1; index < clean.length; index += 1)
    edges.push([clean[index]!, clean[index - 1]!])
  rememberFolderEdges(sourceId, edges)
}

/**
 * 从 `getFileInfo` 返回的 `paths`（根在前）与自身 cid 推导目录父子边。
 * 兼容 paths 含或不含自身目录两种响应形状。
 */
export function rememberFolderMetaIds(sourceId: string, cid: string, pathIds: readonly unknown[], parentId?: unknown) {
  if (!sourceId)
    return
  const own = normalizeId(cid)
  const clean = pathIds.map(normalizeId).filter((id): id is string => !!id)
  const edges: Array<readonly [string, string]> = []
  for (let index = 1; index < clean.length; index += 1)
    edges.push([clean[index]!, clean[index - 1]!])
  if (own) {
    if (clean[clean.length - 1] === own) {
      // paths 已包含自身，相邻边已覆盖。
    }
    else {
      const parent = normalizeId(parentId) || clean[clean.length - 1]
      if (parent && parent !== own)
        edges.push([own, parent])
    }
  }
  rememberFolderEdges(sourceId, edges)
}

/** 清空内存与本地缓存（账号切换清理或测试隔离）。 */
export function clearFolderHierarchy(sourceId?: string) {
  const clearOne = (id: string) => {
    delete state[id]
    loaded.delete(id)
    try {
      if (typeof localStorage !== 'undefined')
        localStorage.removeItem(storageKey(id))
    }
    catch {
      // ignore
    }
  }
  if (sourceId) {
    clearOne(sourceId)
    return
  }
  for (const id of Object.keys(state))
    clearOne(id)
  for (const id of [...loaded])
    clearOne(id)
}
