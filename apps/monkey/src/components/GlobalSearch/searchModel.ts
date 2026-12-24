import type { Share } from '@115master/drive115'
import type { CurrentFolderScope } from './scopeContext'
import type { LocalFilm, LocalFilmVersion, LocalSearchSnapshot } from '@/mediaLibrary/localSearch'
import { classifyEntryKind } from '@115master/file-index'
import { extractQualityTags } from '@115master/movie-code'
import { ALL_FILES_LABEL } from '@/constants'
import { pickDefaultFilmVersion } from '@/mediaLibrary/localSearch'
import { getFilesItemParent } from '@/utils/filesItem'

export type SearchScope
  = | { mode: 'all' }
    | { mode: 'current', folder: CurrentFolderScope }

export type RemoteSearchPhase = 'idle' | 'loading' | 'done' | 'error'

export interface SearchTagInput {
  id: string
  name: string
  count?: number
}

export type SearchFileKind = 'video' | 'subtitle' | 'nfo' | 'archive' | 'image' | 'audio' | 'document'

export interface SearchFilmResult {
  film: LocalFilm
  reason: string
  titleMatched: boolean
  rating?: number
  source: string
  versionCount: number
  defaultVersion?: LocalFilmVersion
}

export interface SearchFolderResult {
  key: string
  cid: string
  name: string
  parentId: string
}

export interface SearchFileResult {
  key: string
  fid?: string
  name: string
  parentId: string
  pickCode?: string
  sizeBytes: number
  modifiedAtMs: number
  kind: SearchFileKind
  ext: string
  qualityTags: string[]
  source: 'local' | 'remote' | 'both'
  path?: string
}

export interface SearchTagResult {
  id: string
  name: string
  count?: number
}

export interface FilmRow {
  type: 'film'
  key: string
  result: SearchFilmResult
}

export interface FolderRow {
  type: 'folder'
  key: string
  result: SearchFolderResult
}

export interface FileRow {
  type: 'file'
  key: string
  result: SearchFileResult
}

export interface TagRow {
  type: 'tag'
  key: string
  result: SearchTagResult
}

export interface MoreFilesRow {
  type: 'more-files'
  key: 'more-files'
  count: number
}

export interface ViewAllRow {
  type: 'view-all'
  key: 'view-all'
}

export type SearchRow = FilmRow | FolderRow | FileRow | TagRow | MoreFilesRow | ViewAllRow

export interface SearchGroup {
  kind: 'films' | 'files' | 'tags' | 'actions'
  label?: string
  count?: number
  rows: SearchRow[]
}

export interface SearchResults {
  query: string
  films: SearchFilmResult[]
  folders: SearchFolderResult[]
  files: SearchFileResult[]
  tags: SearchTagResult[]
  groups: SearchGroup[]
  rows: SearchRow[]
  total: number
  fileTotal: number
  remaining: number
  canViewAll: boolean
  specificQuery: boolean
}

export interface BuildSearchResultsInput {
  query: string
  scope: SearchScope
  local?: LocalSearchSnapshot
  /** 覆盖或补充本机快照里的目录父子关系，供当前文件夹范围判断子树。 */
  folderParents?: Readonly<Record<string, string>>
  remoteItems?: readonly Share.Entity.FilesItem[]
  remoteTotal?: number
  remotePhase?: RemoteSearchPhase
  tags?: readonly SearchTagInput[]
}

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase()
}

export interface QueryToken {
  raw: string
  lower: string
}

export function queryTokens(query: string): QueryToken[] {
  return query.trim().split(/\s+/).filter(Boolean).map(raw => ({ raw, lower: normalizeSearchText(raw) }))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export interface HighlightPart {
  text: string
  match: boolean
}

const HIGHLIGHT_CACHE_LIMIT = 8
const highlightCache = new Map<string, { tokens: string[], pattern?: RegExp }>()

function compileHighlight(query: string): { tokens: string[], pattern?: RegExp } {
  const cached = highlightCache.get(query)
  if (cached)
    return cached
  const tokens = [...new Set(query.trim().split(/\s+/).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
  const compiled = {
    tokens,
    ...(tokens.length ? { pattern: new RegExp(`(${tokens.join('|')})`, 'gi') } : {}),
  }
  if (highlightCache.size >= HIGHLIGHT_CACHE_LIMIT)
    highlightCache.delete(highlightCache.keys().next().value!)
  highlightCache.set(query, compiled)
  return compiled
}

/** 将文本按查询词（空格分词、忽略大小写）拆分，供标题/文件名高亮使用。 */
export function splitHighlight(text: string, query: string): HighlightPart[] {
  if (!text)
    return []
  const { pattern } = compileHighlight(query)
  if (!pattern)
    return [{ text, match: false }]
  return text.split(pattern)
    .map((piece, index) => ({ text: piece, match: index % 2 === 1 }))
    .filter(part => part.text !== '')
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.')
  return index > 0 && index < name.length - 1 ? name.slice(index + 1).toLowerCase() : ''
}

function splitNameExtension(name: string): { base: string, ext: string } {
  const index = name.lastIndexOf('.')
  if (index <= 0 || index >= name.length - 1)
    return { base: name, ext: '' }
  return { base: name.slice(0, index), ext: name.slice(index) }
}

export function splitFileNameForDisplay(name: string): { base: string, ext: string } {
  return splitNameExtension(name)
}

const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'part', 'iso'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'ape', 'wma'])

function classifySearchFile(name: string, isVideo: boolean): SearchFileKind {
  if (isVideo)
    return 'video'
  const kind = classifyEntryKind(name)
  if (kind === 'video' || kind === 'subtitle' || kind === 'nfo' || kind === 'image')
    return kind
  const ext = fileExtension(name)
  if (ARCHIVE_EXTENSIONS.has(ext))
    return 'archive'
  if (AUDIO_EXTENSIONS.has(ext))
    return 'audio'
  return 'document'
}

function isScopedToFolder(
  target: { parentId?: string, path?: string },
  folder: CurrentFolderScope,
  folderParents: Readonly<Record<string, string>> = {},
): boolean {
  if (folder.cid === '0')
    return true
  if (target.parentId === folder.cid)
    return true
  if (target.parentId) {
    const visited = new Set<string>()
    let current: string | undefined = target.parentId
    while (current && !visited.has(current)) {
      visited.add(current)
      if (current === folder.cid)
        return true
      current = folderParents[current]
    }
  }
  if (!target.path)
    return false
  const path = target.path.replace(/\\/g, '/').replace(/\/+$/, '')
  const fsPath = folder.fsPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!fsPath)
    return false
  return path === fsPath || path.startsWith(`${fsPath}/`)
}

function filmInScope(
  film: LocalFilm,
  folder: CurrentFolderScope,
  remoteFids: ReadonlySet<string>,
  folderParents: Readonly<Record<string, string>>,
): boolean {
  return film.versions.some(version =>
    isScopedToFolder({ parentId: version.parentId, path: version.path }, folder, folderParents)
    || (!!version.fid && remoteFids.has(version.fid)),
  )
}

function filmTitleText(film: LocalFilm): string {
  return normalizeSearchText([film.title, film.originalTitle ?? '', ...film.aliases].join(' '))
}

function filmHaystack(film: LocalFilm): string {
  return normalizeSearchText([
    film.title,
    film.originalTitle ?? '',
    ...film.aliases,
    film.year !== undefined ? String(film.year) : '',
    ...film.genres,
    ...film.actorNames,
    ...film.directors,
  ].join(' '))
}

function filmReason(film: LocalFilm, tokens: readonly QueryToken[], titleMatched: boolean): string {
  if (titleMatched)
    return ''
  for (const token of tokens) {
    if (film.actorNames.some(name => normalizeSearchText(name).includes(token.lower)))
      return `主演 ${token.raw}`
    if (film.directors.some(name => normalizeSearchText(name).includes(token.lower)))
      return `导演 ${token.raw}`
    if (film.genres.some(genre => normalizeSearchText(genre).includes(token.lower)))
      return `类型 ${token.raw}`
    if (film.year !== undefined && String(film.year).includes(token.lower))
      return `${film.year} 年`
  }
  return ''
}

function matchFilms(
  films: readonly LocalFilm[],
  tokens: readonly QueryToken[],
  query: string,
  scope: SearchScope,
  remoteFids: ReadonlySet<string>,
  folderParents: Readonly<Record<string, string>>,
): SearchFilmResult[] {
  const q = normalizeSearchText(query.trim())
  const results: SearchFilmResult[] = []
  for (const film of films) {
    if (scope.mode === 'current' && !filmInScope(film, scope.folder, remoteFids, folderParents))
      continue
    const haystack = filmHaystack(film)
    if (!tokens.every(token => haystack.includes(token.lower)))
      continue
    const titleMatched = !!q && filmTitleText(film).includes(q)
    const defaultVersion = film.defaultVersion ?? pickDefaultFilmVersion(film.versions)
    results.push({
      film,
      reason: filmReason(film, tokens, titleMatched),
      titleMatched,
      ...(film.rating !== undefined ? { rating: film.rating } : {}),
      source: film.source ?? '',
      versionCount: film.versions.length,
      ...(defaultVersion ? { defaultVersion } : {}),
    })
  }
  results.sort((a, b) => {
    if (a.titleMatched !== b.titleMatched)
      return a.titleMatched ? -1 : 1
    const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0)
    if (ratingDiff)
      return ratingDiff
    return a.film.title.localeCompare(b.film.title)
  })
  return results
}

function matchTags(
  tags: readonly SearchTagInput[],
  tokens: readonly QueryToken[],
  scope: SearchScope,
): SearchTagResult[] {
  if (scope.mode === 'current')
    return []
  const result: SearchTagResult[] = []
  for (const tag of tags) {
    const name = normalizeSearchText(tag.name)
    if (!tokens.every(token => name.includes(token.lower)))
      continue
    result.push({
      id: tag.id,
      name: tag.name,
      ...(tag.count !== undefined ? { count: tag.count } : {}),
    })
  }
  return result
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value))
    return value > 0 && value < 100_000_000_000 ? Math.floor(value * 1000) : Math.floor(value)
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed)
      return numeric > 0 && numeric < 100_000_000_000 ? numeric * 1000 : numeric
    }
    const parsed = Date.parse(trimmed)
    if (Number.isFinite(parsed))
      return parsed
  }
  return 0
}

function remoteModifiedAt(item: Share.Entity.FilesItem): number {
  return parseTimestampMs(item.tu) || parseTimestampMs(item.t)
}

function remoteFilePath(parentId: string, name: string): string | undefined {
  return parentId ? `${parentId}/${normalizeSearchText(name)}` : normalizeSearchText(name)
}

function localFileKey(parentId: string, name: string, fid?: string): string {
  return fid ? `file:${fid}` : `file:${parentId}/${name}`
}

function mergeFiles(
  localSnapshot: LocalSearchSnapshot | undefined,
  scope: SearchScope,
  tokens: readonly QueryToken[],
  remoteItems: readonly Share.Entity.FilesItem[] | undefined,
  remoteReady: boolean,
  folderParents: Readonly<Record<string, string>>,
) {
  const folders = new Map<string, SearchFolderResult>()
  const files = new Map<string, SearchFileResult>()
  const byFid = new Map<string, string>()
  const byPath = new Map<string, string>()

  for (const entry of localSnapshot?.entries ?? []) {
    if (scope.mode === 'current' && !isScopedToFolder({ parentId: entry.parentId, path: entry.path }, scope.folder, folderParents))
      continue
    const name = normalizeSearchText(entry.name)
    if (!tokens.every(token => name.includes(token.lower)))
      continue
    const key = localFileKey(entry.parentId, entry.name, entry.fid)
    const result: SearchFileResult = {
      key,
      fid: entry.fid,
      name: entry.name,
      parentId: entry.parentId,
      ...(entry.pickCode ? { pickCode: entry.pickCode } : {}),
      sizeBytes: entry.sizeBytes,
      modifiedAtMs: entry.modifiedAtMs,
      kind: entry.kind === 'video' ? 'video' : 'nfo',
      ext: fileExtension(entry.name),
      qualityTags: entry.kind === 'video' ? extractQualityTags(entry.name) : [],
      source: 'local',
      ...(entry.path ? { path: entry.path } : {}),
    }
    files.set(key, result)
    byFid.set(entry.fid, key)
    byPath.set(remoteFilePath(entry.parentId, entry.name)!, key)
  }

  if (remoteItems && remoteReady) {
    for (const item of remoteItems) {
      const name = item.n || ''
      if (!name)
        continue
      if (item.fc === 0) {
        const cid = String(item.cid ?? '')
        if (!cid)
          continue
        const key = `folder:${cid}`
        if (!folders.has(key)) {
          folders.set(key, {
            key,
            cid,
            name,
            parentId: getFilesItemParent(item) || '0',
          })
        }
        continue
      }
      const fid = item.fid !== undefined ? String(item.fid) : undefined
      const remoteParentId = getFilesItemParent(item)
      const lookupParentId = remoteParentId || '0'
      const pathKey = remoteFilePath(lookupParentId, name)!
      const existingKey = (fid ? byFid.get(fid) : undefined) ?? (remoteParentId ? byPath.get(pathKey) : undefined)
      const remote: SearchFileResult = {
        key: existingKey ?? localFileKey(lookupParentId, name, fid),
        ...(fid ? { fid } : {}),
        name,
        parentId: lookupParentId,
        ...(item.pc ? { pickCode: item.pc } : {}),
        sizeBytes: Number(item.s) > 0 ? Number(item.s) : 0,
        modifiedAtMs: remoteModifiedAt(item),
        kind: classifySearchFile(name, item.iv === 1),
        ext: fileExtension(name) || (item.ico ?? '').toLowerCase(),
        qualityTags: item.iv === 1 ? extractQualityTags(name) : [],
        source: 'remote',
      }
      if (existingKey) {
        const existing = files.get(existingKey)!
        const kind = existing.kind === 'video' || remote.kind === 'video'
          ? 'video'
          : existing.kind === 'nfo' || remote.kind === 'nfo'
            ? 'nfo'
            : remote.kind
        const merged: SearchFileResult = {
          ...existing,
          ...(remote.fid ? { fid: remote.fid } : {}),
          name: remote.name || existing.name,
          pickCode: remote.pickCode ?? existing.pickCode,
          parentId: remoteParentId || existing.parentId,
          sizeBytes: remote.sizeBytes || existing.sizeBytes,
          modifiedAtMs: remote.modifiedAtMs || existing.modifiedAtMs,
          kind,
          ext: remote.ext || existing.ext,
          qualityTags: remote.qualityTags.length ? remote.qualityTags : existing.qualityTags,
          source: 'both',
        }
        if (merged.parentId !== existing.parentId || merged.name !== existing.name)
          delete merged.path
        files.set(existingKey, merged)
        if (merged.fid)
          byFid.set(merged.fid, existingKey)
        byPath.set(remoteFilePath(merged.parentId, merged.name) ?? pathKey, existingKey)
      }
      else {
        files.set(remote.key, remote)
        if (fid)
          byFid.set(fid, remote.key)
        byPath.set(pathKey, remote.key)
      }
    }
  }

  return { folders, files }
}

function isVideoFile(result: SearchFileResult): boolean {
  return result.kind === 'video'
}

export function buildSearchResults(input: BuildSearchResultsInput): SearchResults {
  const query = input.query.trim()
  const tokens = queryTokens(query)
  const empty: SearchResults = {
    query,
    films: [],
    folders: [],
    files: [],
    tags: [],
    groups: [],
    rows: [],
    total: 0,
    fileTotal: 0,
    remaining: 0,
    canViewAll: false,
    specificQuery: /[./]/.test(query),
  }
  if (!tokens.length)
    return empty

  const remoteReady = input.remotePhase === undefined
    ? input.remoteItems !== undefined
    : input.remotePhase === 'done'
  const remoteItems = remoteReady ? input.remoteItems : undefined
  const folderParents: Record<string, string> = {
    ...input.local?.folderParents,
    ...input.folderParents,
  }
  const remoteFids = new Set<string>()
  for (const item of remoteItems ?? []) {
    if (item.fc !== 0 && 'fid' in item && item.fid !== undefined)
      remoteFids.add(String(item.fid))
  }
  const films = matchFilms(input.local?.films ?? [], tokens, query, input.scope, remoteFids, folderParents)
  const tags = matchTags(input.tags ?? [], tokens, input.scope)
  const { folders, files } = mergeFiles(input.local, input.scope, tokens, remoteItems, remoteReady, folderParents)

  let fileList = [...files.values()]
  const specificQuery = /[./]/.test(query)
  let hiddenVersionCount = 0
  if (!specificQuery && films.length) {
    const hiddenFids = new Set<string>()
    const hiddenNames = new Set<string>()
    const hiddenMatchedVersions = new Set<string>()
    for (const film of films) {
      for (const version of film.film.versions) {
        if (version.fid)
          hiddenFids.add(version.fid)
        hiddenNames.add(normalizeSearchText(version.fileName))
        const matchesQuery = tokens.every(token => normalizeSearchText(version.fileName).includes(token.lower))
        if (!matchesQuery)
          continue
        if (input.scope.mode === 'current' && !isScopedToFolder(
          { parentId: version.parentId, path: version.path },
          input.scope.folder,
          folderParents,
        ) && !(version.fid && remoteFids.has(version.fid))) {
          continue
        }
        hiddenMatchedVersions.add(version.fid || `${version.parentId}:${normalizeSearchText(version.fileName)}`)
      }
    }
    hiddenVersionCount = hiddenMatchedVersions.size
    fileList = fileList.filter((file) => {
      if (file.kind !== 'video')
        return true
      if (file.fid && hiddenFids.has(file.fid))
        return false
      if (hiddenNames.has(normalizeSearchText(file.name)))
        return false
      return true
    })
  }

  const q = normalizeSearchText(query)
  const folderList = [...folders.values()].sort((a, b) => {
    const aStarts = normalizeSearchText(a.name).startsWith(q) ? 0 : 1
    const bStarts = normalizeSearchText(b.name).startsWith(q) ? 0 : 1
    return aStarts - bStarts || a.name.localeCompare(b.name) || a.cid.localeCompare(b.cid)
  })
  fileList.sort((a, b) => {
    const aVideo = isVideoFile(a) ? 0 : 1
    const bVideo = isVideoFile(b) ? 0 : 1
    if (aVideo !== bVideo)
      return aVideo - bVideo
    const aStarts = normalizeSearchText(a.name).startsWith(q) ? 0 : 1
    const bStarts = normalizeSearchText(b.name).startsWith(q) ? 0 : 1
    if (aStarts !== bStarts)
      return aStarts - bStarts
    return b.modifiedAtMs - a.modifiedAtMs || a.name.localeCompare(b.name)
  })

  const shownFolders = folderList.slice(0, 3)
  const shownFiles = fileList.slice(0, 6)
  /** 只统计当前可见的文件/文件夹；隐藏的影片版本不得进入分组计数或「还有 N」行。 */
  const visibleFileTotal = folderList.length + fileList.length
  const remoteRawTotal = remoteReady && typeof input.remoteTotal === 'number' && Number.isFinite(input.remoteTotal)
    ? Math.max(0, Math.floor(input.remoteTotal))
    : 0
  /** 远端原始命中总数扣除被隐藏的影片版本，剩余可见命中用于总数与剩余提示。 */
  const remoteVisibleTotal = Math.max(0, remoteRawTotal - hiddenVersionCount)
  const fileTotal = Math.max(visibleFileTotal, remoteVisibleTotal)
  const remaining = Math.max(0, fileTotal - shownFolders.length - shownFiles.length)
  const total = films.length + fileTotal + tags.length
  /** 可见命中或远端原始命中可查看全部；仅标题命中的影片保留入口，但隐藏版本不制造文件分组或剩余行。 */
  const canViewAll = fileTotal > 0 || remoteRawTotal > 0 || hiddenVersionCount > 0

  const groups: SearchGroup[] = []
  if (films.length) {
    groups.push({
      kind: 'films',
      label: '影片',
      count: films.length,
      rows: films.map(result => ({ type: 'film', key: `film:${result.film.mediaKey}`, result })),
    })
  }
  if (shownFolders.length || shownFiles.length) {
    const rows: SearchRow[] = [
      ...shownFolders.map(result => ({ type: 'folder' as const, key: result.key, result })),
      ...shownFiles.map(result => ({ type: 'file' as const, key: result.key, result })),
      ...(remaining > 0 ? [{ type: 'more-files' as const, key: 'more-files' as const, count: remaining }] : []),
    ]
    groups.push({ kind: 'files', label: '文件与文件夹', count: fileTotal, rows })
  }
  if (tags.length) {
    groups.push({
      kind: 'tags',
      label: '标签',
      count: tags.length,
      rows: tags.slice(0, 3).map(result => ({ type: 'tag', key: `tag:${result.id}`, result })),
    })
  }
  if (canViewAll) {
    groups.push({
      kind: 'actions',
      rows: [{ type: 'view-all', key: 'view-all' }],
    })
  }

  return {
    query,
    films,
    folders: folderList,
    files: fileList,
    tags,
    groups,
    rows: groups.flatMap(group => group.rows),
    total,
    fileTotal,
    remaining,
    canViewAll,
    specificQuery,
  }
}

export const MAX_SCOPE_CANDIDATE_PARENT_IDS = 3

export interface ScopeCandidateOptions {
  /** 当前文件夹范围：用于排除明确在该范围外的路径，并优先解析范围内候选。 */
  folder?: CurrentFolderScope
  /** 单次最多解析的未知父目录数量，避免常见词把全库目录都排进串行请求。 */
  limit?: number
}

function isCurrentFolderScope(value: ScopeCandidateOptions | CurrentFolderScope): value is CurrentFolderScope {
  return typeof (value as CurrentFolderScope).cid === 'string' && 'fsPath' in value
}

function pathScopeRelation(path: string | undefined, folder: CurrentFolderScope | undefined): 'in' | 'out' | 'unknown' {
  if (!path || !folder)
    return 'unknown'
  const normalizedPath = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const fsPath = folder.fsPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!fsPath || !normalizedPath)
    return 'unknown'
  return normalizedPath === fsPath || normalizedPath.startsWith(`${fsPath}/`) ? 'in' : 'out'
}

/**
 * 当前文件夹范围下，本机匹配项所在目录尚未连到已知祖先链时，返回需要按需解析的目录 ID。
 * 若只已知部分父子边，返回链上最靠近未知祖先的目录；已连到根或当前范围的目录不再请求。
 * 传入当前文件夹范围时，明确在范围外的路径不会入队，并按路径相关度 + 上限截断，避免全库扇出。
 */
export function scopeCandidateParentIds(
  local: LocalSearchSnapshot | undefined,
  query: string,
  folderParents: Readonly<Record<string, string>> = {},
  optionsOrFolder: ScopeCandidateOptions | CurrentFolderScope = {},
): string[] {
  const tokens = queryTokens(query)
  if (!tokens.length || !local)
    return []
  const options: ScopeCandidateOptions = isCurrentFolderScope(optionsOrFolder)
    ? { folder: optionsOrFolder }
    : optionsOrFolder
  const folder = options.folder
  const limit = Math.max(0, Math.floor(options.limit ?? MAX_SCOPE_CANDIDATE_PARENT_IDS))
  if (limit === 0)
    return []
  /** 同一目录在部分条目上带 path 时，可帮助同目录无 path 的真实条目判断范围关系。 */
  const pathHintsByParent = new Map<string, string>()
  const rememberPathHint = (parentId: string | undefined, path: string | undefined) => {
    if (parentId && path && !pathHintsByParent.has(parentId))
      pathHintsByParent.set(parentId, path)
  }
  for (const entry of local.entries)
    rememberPathHint(entry.parentId, entry.path)
  for (const film of local.films) {
    for (const version of film.versions)
      rememberPathHint(version.parentId, version.path)
  }
  /** 已持久化目录图中的节点可见度：能连出已知边的候选或已有已知子目录的父目录更可能是范围相关目录。 */
  const knownFolders = new Set<string>()
  const knownParents = new Set<string>()
  const incomingEdgeCount = new Map<string, number>()
  for (const [child, parent] of Object.entries(folderParents)) {
    if (!child || !parent || parent === '0')
      continue
    knownFolders.add(child)
    knownParents.add(parent)
    incomingEdgeCount.set(parent, (incomingEdgeCount.get(parent) ?? 0) + 1)
  }
  const candidates = new Map<string, { priority: number, links: number, order: number }>()
  let order = 0
  const add = (parentId: string | undefined, path: string | undefined) => {
    if (!parentId || parentId === '0')
      return
    const relation = pathScopeRelation(path ?? pathHintsByParent.get(parentId), folder)
    if (relation === 'out')
      return
    const visited = new Set<string>()
    let current: string | undefined = parentId
    let knownLinks = 0
    while (current && !visited.has(current)) {
      if (folder && current === folder.cid)
        return
      visited.add(current)
      const next: string | undefined = folderParents[current]
      if (next === undefined) {
        const graphLinked = knownLinks > 0 || knownFolders.has(current) || knownParents.has(current)
        let priority: number
        if (relation === 'in')
          priority = 0
        else if (folder && graphLinked)
          priority = 1
        else
          priority = folder ? 2 : 1
        const links = knownLinks + (incomingEdgeCount.get(current) ?? 0)
        const existing = candidates.get(current)
        if (!existing) {
          candidates.set(current, { priority, links, order: order++ })
        }
        else {
          existing.priority = Math.min(existing.priority, priority)
          existing.links = Math.max(existing.links, links)
        }
        return
      }
      if (next === '0')
        return
      knownLinks += 1
      current = next
    }
  }
  for (const entry of local.entries) {
    const name = normalizeSearchText(entry.name)
    if (tokens.every(token => name.includes(token.lower)))
      add(entry.parentId, entry.path)
  }
  for (const film of local.films) {
    const haystack = filmHaystack(film)
    if (!tokens.every(token => haystack.includes(token.lower)))
      continue
    for (const version of film.versions)
      add(version.parentId, version.path)
  }
  return [...candidates.entries()]
    .sort((a, b) => a[1].priority - b[1].priority || b[1].links - a[1].links || a[1].order - b[1].order)
    .slice(0, limit)
    .map(([cid]) => cid)
}

export function fileDisplayPath(path: string | undefined): string {
  if (!path)
    return ALL_FILES_LABEL
  const cleaned = path.replace(/^全部文件\s*\/\s*/, '').replace(/^\/+/, '')
  return cleaned || ALL_FILES_LABEL
}

export function isVideoSearchFile(result: SearchFileResult): boolean {
  return result.kind === 'video'
}
