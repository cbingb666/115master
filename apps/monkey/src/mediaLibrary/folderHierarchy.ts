import { reactive } from 'vue'

const STORAGE_PREFIX = '115Master_folder_parents_'
const STORAGE_VERSION = 2
/** 目录父子关系缓存有效期：过期后视为未知，由目录列表/扫描或搜索按需重新校准。 */
export const FOLDER_HIERARCHY_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** 同一目录边在该时间窗口内视为刚校准过，扫描无需重复请求目录信息。 */
export const FOLDER_HIERARCHY_REVALIDATE_MS = 5 * 60 * 1000
/** 单账号最多保留的目录边数量，避免本机存储无界增长。 */
export const FOLDER_HIERARCHY_MAX_EDGES = 1000
const EMPTY: Readonly<Record<string, string>> = Object.freeze({})
const EMPTY_CHECKED: Readonly<Record<string, number>> = Object.freeze({})
const state = reactive<Record<string, Record<string, string>>>({})
const seen: Record<string, Record<string, number>> = {}
const checked: Record<string, Record<string, number>> = {}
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

function validEdge(child: string | undefined, parent: string | undefined): boolean {
  return Boolean(child && parent && child !== parent && child !== '0')
}

function pruneSource(sourceId: string, now: number): boolean {
  const parents = state[sourceId]
  const stamps = seen[sourceId]
  if (!parents || !stamps)
    return false
  let changed = false
  for (const child of Object.keys(parents)) {
    const parent = parents[child]
    const seenAt = stamps[child]
    if (!validEdge(child, parent) || typeof seenAt !== 'number' || now - seenAt > FOLDER_HIERARCHY_TTL_MS) {
      delete parents[child]
      delete stamps[child]
      changed = true
    }
  }
  const entries = Object.entries(stamps)
  if (entries.length > FOLDER_HIERARCHY_MAX_EDGES) {
    entries.sort((a, b) => a[1] - b[1])
    const overflow = entries.length - FOLDER_HIERARCHY_MAX_EDGES
    for (let index = 0; index < overflow; index += 1) {
      const child = entries[index]![0]
      delete parents[child]
      delete stamps[child]
      changed = true
    }
  }
  return changed
}

function persist(sourceId: string) {
  try {
    if (typeof localStorage === 'undefined')
      return
    const parents = state[sourceId] ?? {}
    const stamps = seen[sourceId] ?? {}
    const edges: Record<string, { parent: string, seenAt: number }> = {}
    for (const [child, parent] of Object.entries(parents))
      edges[child] = { parent, seenAt: stamps[child] ?? Date.now() }
    const checks = checked[sourceId] ?? {}
    localStorage.setItem(storageKey(sourceId), JSON.stringify({
      version: STORAGE_VERSION,
      updatedAtMs: Date.now(),
      edges,
      ...(Object.keys(checks).length ? { checked: checks } : {}),
    }))
  }
  catch {
    // 忽略隐私模式或配额错误，内存缓存仍然有效。
  }
}

function ensureLoaded(sourceId: string) {
  if (!sourceId || loaded.has(sourceId))
    return
  loaded.add(sourceId)
  const parents: Record<string, string> = {}
  const stamps: Record<string, number> = {}
  const checks: Record<string, number> = {}
  const now = Date.now()
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(storageKey(sourceId))
    const parsed = raw ? JSON.parse(raw) as unknown : undefined
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const envelope = parsed as {
        checked?: unknown
        edges?: unknown
        version?: unknown
      }
      if (envelope.checked && typeof envelope.checked === 'object' && !Array.isArray(envelope.checked)) {
        for (const [rawCid, rawCheckedAt] of Object.entries(envelope.checked as Record<string, unknown>)) {
          const cid = normalizeId(rawCid)
          if (cid && typeof rawCheckedAt === 'number' && Number.isFinite(rawCheckedAt))
            checks[cid] = rawCheckedAt
        }
      }
      if (envelope.edges && typeof envelope.edges === 'object' && !Array.isArray(envelope.edges)) {
        for (const [rawChild, rawEdge] of Object.entries(envelope.edges as Record<string, unknown>)) {
          const child = normalizeId(rawChild)
          if (!child || !rawEdge || typeof rawEdge !== 'object')
            continue
          const edge = rawEdge as { parent?: unknown, seenAt?: unknown }
          const parent = normalizeId(edge.parent)
          const seenAt = typeof edge.seenAt === 'number' && Number.isFinite(edge.seenAt)
            ? edge.seenAt
            : now
          if (validEdge(child, parent)) {
            parents[child!] = parent!
            stamps[child!] = seenAt
          }
        }
      }
      else {
        // 兼容旧版纯 `{ child: parent }` 缓存，视作当前时间刚校准。
        for (const [rawChild, rawParent] of Object.entries(parsed as Record<string, unknown>)) {
          const child = normalizeId(rawChild)
          const parent = normalizeId(rawParent)
          if (validEdge(child, parent)) {
            parents[child!] = parent!
            stamps[child!] = now
          }
        }
      }
    }
  }
  catch {
    // 本地缓存损坏时按未知处理，后续目录信息会重新补齐。
  }
  state[sourceId] = parents
  seen[sourceId] = stamps
  checked[sourceId] = checks
  if (pruneSource(sourceId, now))
    persist(sourceId)
}

/** 判断某条目录边是否在有效窗口内刚被校准过。 */
export function isFolderEdgeFresh(
  sourceId: string,
  child: string,
  maxAgeMs = FOLDER_HIERARCHY_REVALIDATE_MS,
): boolean {
  if (!sourceId || !child)
    return false
  ensureLoaded(sourceId)
  if (pruneSource(sourceId, Date.now()))
    persist(sourceId)
  const parent = state[sourceId]?.[child]
  const seenAt = seen[sourceId]?.[child]
  return Boolean(parent && typeof seenAt === 'number' && Date.now() - seenAt <= maxAgeMs)
}

/** 读取某账号来源已知的目录父子关系（nativeId -> parentNativeId）。 */
export function folderParentsFor(sourceId: string): Readonly<Record<string, string>> {
  if (!sourceId)
    return EMPTY
  ensureLoaded(sourceId)
  if (pruneSource(sourceId, Date.now()))
    persist(sourceId)
  return state[sourceId] ?? EMPTY
}

/** 返回某账号来源各目录最近一次扫描校准的单调时间戳（未知目录不在表中）。 */
export function folderLastCheckedFor(sourceId: string): Readonly<Record<string, number>> {
  if (!sourceId)
    return EMPTY_CHECKED
  ensureLoaded(sourceId)
  return checked[sourceId] ?? EMPTY_CHECKED
}

/**
 * 记录一批目录刚被扫描校准/尝试过，时间戳保持单调递增，使超过单次上限的目录能按最久未校验轮转。
 * 仅用于扫描排序，不参与范围判定；同样受单账号容量上限约束。
 */
export function rememberFolderChecks(sourceId: string, cids: readonly string[], checkedAt = Date.now()) {
  if (!sourceId || !cids.length)
    return
  ensureLoaded(sourceId)
  const map = checked[sourceId] ?? (checked[sourceId] = {})
  const unique: string[] = []
  for (const rawCid of cids) {
    const cid = normalizeId(rawCid)
    if (cid && cid !== '0' && !unique.includes(cid))
      unique.push(cid)
  }
  if (!unique.length)
    return
  let maxExisting = 0
  for (const value of Object.values(map)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > maxExisting)
      maxExisting = value
  }
  const base = Math.max(Math.floor(checkedAt), maxExisting + 1)
  for (let index = 0; index < unique.length; index += 1)
    map[unique[index]!] = base + index
  const entries = Object.entries(map)
  if (entries.length > FOLDER_HIERARCHY_MAX_EDGES) {
    entries.sort((a, b) => a[1] - b[1])
    const overflow = entries.length - FOLDER_HIERARCHY_MAX_EDGES
    for (let index = 0; index < overflow; index += 1)
      delete map[entries[index]![0]]
  }
  persist(sourceId)
}

/** 记录若干目录父子边（新值覆盖旧值，同时刷新校准时间），供当前文件夹范围离线判断子树。 */
export function rememberFolderEdges(
  sourceId: string,
  edges: readonly (readonly [string, string])[],
  options: { seenAt?: number } = {},
) {
  if (!sourceId || !edges.length)
    return
  ensureLoaded(sourceId)
  const map = state[sourceId] ?? (state[sourceId] = {})
  const stamps = seen[sourceId] ?? (seen[sourceId] = {})
  const observedAt = options.seenAt ?? Date.now()
  let changed = false
  for (const [rawChild, rawParent] of edges) {
    const child = normalizeId(rawChild)
    const parent = normalizeId(rawParent)
    if (!validEdge(child, parent))
      continue
    if (map[child!] !== parent || stamps[child!] !== observedAt) {
      // 先写校准时间再写响应式边，避免同步 watcher 在两者之间读到无时间戳的新边并误清理。
      stamps[child!] = observedAt
      map[child!] = parent!
      changed = true
    }
  }
  if (!changed)
    return
  pruneSource(sourceId, observedAt)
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
 * 兼容 paths 含或不含自身目录两种响应形状；成功响应会用最新 parent_id / 路径链校准旧边。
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
    const last = clean[clean.length - 1]
    if (last !== own) {
      const parent = normalizeId(parentId) || last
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
    delete seen[id]
    delete checked[id]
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
  for (const id of Object.keys(seen))
    clearOne(id)
  for (const id of Object.keys(checked))
    clearOne(id)
}
