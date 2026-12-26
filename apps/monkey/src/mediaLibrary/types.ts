import type { MediaLibrarySnapshot } from '@115master/media-library'

export type LibraryScopeMode = 'all' | 'folders'
export type LibraryIndexPhase = 'idle' | 'scanning_full' | 'syncing_incremental' | 'error'
export type LibraryErrorKind = 'network' | 'auth' | 'captcha' | 'rate_limit' | 'folder_unavailable' | 'unknown'

export interface LibraryScopeFolder {
  cid: string
  name: string
  /** 可选上级路径展示文本，用于区分同名目录 */
  path?: string
}

export interface LibraryScope {
  mode: LibraryScopeMode
  folders: LibraryScopeFolder[]
}

export interface DriveDirectoryEntry {
  cid: string
  parentId: string
  name: string
}

export interface DriveFolderInfo {
  cid: string
  name: string
  parentId?: string
  ancestorIds?: string[]
  parentNames?: string[]
  available: boolean
}

export interface OfflineCompletedNotice {
  dirId: string
  taskHash?: string
}

export interface HostLibraryErrorInfo {
  kind: LibraryErrorKind
  message: string
  unavailableFolderIds?: string[]
  /** 限流时建议的最短等待时间（毫秒） */
  retryAfterMs?: number
}

export interface HostScanProgress {
  /** 全量目录扫描中已发现的视频条目数（不含 nfo 等侧车文件） */
  discoveredVideos: number
  /** 单范围扫描时 115 首屏返回的视频总数提示 */
  totalHintVideos?: number
}

/**
 * 宿主影库展示快照：
 * 保持与 `@115master/media-library` `MediaLibrarySnapshot` 完全结构兼容，
 * 并附带 115 浏览器 UI 所需的账号、范围、索引阶段与分类错误字段。
 */
export interface HostMediaLibrarySnapshot extends Omit<MediaLibrarySnapshot, 'error'> {
  uid: string
  scope: LibraryScope
  indexPhase: LibraryIndexPhase
  /** 仅 indexPhase === 'scanning_full' 时提供，用于独立的扫描中展示 */
  scanProgress?: HostScanProgress
  lastSyncAt?: number
  error?: HostLibraryErrorInfo
}

export function normalizeLibraryScope(scope?: LibraryScope): LibraryScope {
  if (!scope || scope.mode !== 'folders')
    return { mode: 'all', folders: [] }
  const deduped = new Map<string, LibraryScopeFolder>()
  for (const folder of scope.folders) {
    const cid = folder.cid?.trim()
    if (!cid || cid === '0')
      continue
    deduped.set(cid, {
      cid,
      name: folder.name?.trim() || cid,
      ...(folder.path ? { path: folder.path } : {}),
    })
  }
  const folders = [...deduped.values()]
  if (!folders.length)
    return { mode: 'all', folders: [] }
  return { mode: 'folders', folders }
}
