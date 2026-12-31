import type { FileIndexStore, FileUid, IndexedEntry, SourceId } from '@115master/file-index'
import type { MediaKey, MediaVersionGroup } from '@115master/media-library'
import type { HomePreview, HomeRank, IdbMediaLibraryStore } from '@115master/media-library/idb'
import type { RecentItem } from '@/pages/recent/model'
import { createFileUid } from '@115master/file-index'
import { compareFeatured, filmRank, sortFilmRanks } from './model'

export const LIBRARY_RAIL_PREVIEW_LIMIT = 16

interface HomeSource {
  sourceId: SourceId
  fileIndexStore: Pick<FileIndexStore, 'readChangesSince' | 'getEntries' | 'listEntriesBySource'>
  libraryStore: Pick<IdbMediaLibraryStore, 'getHomeIndex' | 'getHomeRanks' | 'saveHomeIndex' | 'getBindings' | 'getVersionGroups'>
  listGroups: () => Promise<MediaVersionGroup[]>
}

export interface LibraryRows {
  groups: MediaVersionGroup[]
  entries: IndexedEntry[]
}

async function readRows(source: HomeSource, keys?: MediaKey[]): Promise<LibraryRows> {
  const groups = keys
    ? await source.libraryStore.getVersionGroups(source.sourceId, keys)
    : await source.listGroups()
  const entries = await source.fileIndexStore.getEntries(groups.flatMap(group => group.versions.map(version => version.fileUid)))
  return { groups, entries }
}

function rankRows({ groups, entries }: LibraryRows) {
  const times = new Map(entries.map(entry => [entry.uid, entry.modifiedAtMs]))
  return groups.map(group => filmRank(group, group.versions.map(version => ({
    ...version,
    modifiedAtMs: times.get(version.fileUid),
  }))))
}

function selectPreview(ranks: HomeRank[]) {
  const added = sortFilmRanks(ranks, 'added')
  const featured = [...added].sort(compareFeatured)
  const top = featured.filter(row => (row.rating ?? 0) >= 8)
  const keys = new Set([
    ...added.slice(0, LIBRARY_RAIL_PREVIEW_LIMIT),
    ...featured.slice(0, 3),
    ...top.slice(0, LIBRARY_RAIL_PREVIEW_LIMIT),
  ].map(row => row.mediaKey))
  return { total: ranks.length, highRated: top.length, keys: [...keys] }
}

async function groupKeys(source: HomeSource, uids: FileUid[]) {
  const bindings = await source.libraryStore.getBindings(uids)
  return new Set(bindings.flatMap(binding => binding.sourceId === source.sourceId
    && binding.presence === 'present' && binding.mediaKey
    ? [binding.mediaKey]
    : []))
}

async function preparePreview(source: HomeSource, retry = true): Promise<HomePreview> {
  const { sourceId, libraryStore, fileIndexStore } = source
  const { revision, preview, dirty } = await libraryStore.getHomeIndex()
  const { storeIncarnation, headSeq, events } = await fileIndexStore.readChangesSince(sourceId, preview?.headSeq ?? Number.MAX_SAFE_INTEGER, 256)
  let ranks: HomeRank[] | undefined
  if (preview?.sourceId === sourceId && preview.storeIncarnation === storeIncarnation && headSeq - preview.headSeq === events.length) {
    if (!events.length && !dirty.length)
      return preview
    /** 文件库与影库独立提交，绑定尚未同步时也要使用最新文件时间。 */
    const changed = await groupKeys(source, events.flatMap(event => event.previousUid ? [event.previousUid, event.uid] : [event.uid]))
    for (const key of dirty)
      changed.add(key)
    const previous = await libraryStore.getHomeRanks()
    if (previous?.length === preview.total) {
      const updates = await readRows(source, [...changed])
      ranks = previous.filter(row => !changed.has(row.mediaKey)).concat(rankRows(updates))
    }
  }
  // 旧库、重建或变更日志缺失时才全读，不生成全库卡片、演员档案或搜索模型。
  ranks ??= rankRows(await readRows(source))
  const next = { sourceId, storeIncarnation, headSeq, ...selectPreview(ranks) }
  /** 缓存写入失败（例如空间不足）不影响本次浏览。 */
  const saved = await libraryStore.saveHomeIndex(revision, next, ranks).catch(() => undefined)
  if (saved === false && retry)
    return preparePreview(source, false)
  return next
}

export async function readHome(source: HomeSource, retained?: MediaKey[]) {
  const latest = await preparePreview(source)
  /** 仅本次浏览补读扫描开始时的卡片，重新校验有效版本。持久索引仍保存最新排序。 */
  const preview = retained?.length ? { ...latest, keys: [...new Set([...latest.keys, ...retained])] } : latest
  const rows = await readRows(source, preview.keys)
  return { ...rows, preview }
}

export async function readPersonalRows(source: HomeSource, preview: HomePreview, recent: RecentItem[], favorites: Map<string, number>) {
  const watching = recent.filter(item => !item.blocked && !item.done && item.seconds && item.duration && item.seconds < item.duration)
  const uids = watching.flatMap(item => item.fid ? [createFileUid(source.sourceId, item.fid)] : [])
  const codes = new Set(watching.flatMap(item => !item.fid && item.pickCode ? [item.pickCode] : []))
  if (codes.size) {
    /** 少数旧历史只有提取码，须保留同码歧义判断。 */
    const entries = await source.fileIndexStore.listEntriesBySource(source.sourceId)
    for (const entry of entries) {
      if (typeof entry.ext?.pickCode === 'string' && codes.has(entry.ext.pickCode.trim()))
        uids.push(entry.uid)
    }
  }
  const [historyKeys, favoriteKeys] = await Promise.all([
    groupKeys(source, uids),
    groupKeys(source, [...favorites].sort((a, b) => a[1] - b[1]).map(([uid]) => uid as FileUid)),
  ])
  const keys = new Set([...historyKeys, ...[...favoriteKeys].slice(0, LIBRARY_RAIL_PREVIEW_LIMIT)])
  for (const key of preview.keys)
    keys.delete(key)
  return { ...await readRows(source, [...keys]), favorites: favoriteKeys.size }
}
