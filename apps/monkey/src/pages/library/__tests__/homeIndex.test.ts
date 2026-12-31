import type { FileUid, IndexedEntry } from '@115master/file-index'
import type { MediaBinding, MediaKey, MediaRecordRow, MediaVersionGroup } from '@115master/media-library'
import type { HomePreview, HomeRank } from '@115master/media-library/idb'
import { createFileUid, createSourceId } from '@115master/file-index'
import { buildMediaBindingFromEntry, buildMediaVersionGroup, createMediaKey } from '@115master/media-library'
import { describe, expect, it, vi } from 'vitest'
import { readHome, readPersonalRows } from '../homeIndex'
import { buildLibraryFilms, heroCandidates, highRatedFilms } from '../model'

function fixture() {
  const sourceId = createSourceId('115', 'test')
  const entries = new Map<FileUid, IndexedEntry>()
  const bindings = new Map<FileUid, MediaBinding>()
  const groups = new Map<MediaKey, MediaVersionGroup>()
  const uid = (id: number) => createFileUid(sourceId, String(id))
  const key = (id: number) => createMediaKey(`movie:${id}`)
  for (let id = 0; id < 100; id++) {
    const mediaKey = key(id)
    const items = (id === 5 ? [id, 105] : [id]).map((file) => {
      const fileUid = uid(file)
      const entry: IndexedEntry = {
        uid: fileUid,
        sourceId,
        nativeId: String(file),
        parentNativeId: '0',
        name: `影片${file}.mkv`,
        kind: 'video',
        sizeBytes: 1024,
        modifiedAtMs: file,
        scanEpoch: 1,
        ext: { pickCode: `pick-${file}` },
      }
      entries.set(fileUid, entry)
      const item = buildMediaBindingFromEntry(entry, { policyVersion: 1, nowMs: 1 })
      item.mediaKey = mediaKey
      item.status = 'matched'
      bindings.set(fileUid, item)
      return item
    })
    const record: MediaRecordRow = {
      mediaKey,
      title: `影片${id % 30}`,
      mediaType: 'movie',
      aliases: [],
      ids: {},
      genres: [],
      tags: [],
      countries: [],
      languages: [],
      directors: [],
      actors: [],
      actorNames: [],
      stills: [],
      sources: [],
      schemaVersion: 1,
      ratings: [],
      primaryRating: id < 25 ? 9 : 7,
      updatedAtMs: 60,
      scrapedAtMs: 50,
    }
    groups.set(mediaKey, buildMediaVersionGroup(mediaKey, items, record))
  }
  let state: { revision: number, preview?: HomePreview, dirty: MediaKey[] } = { revision: 0, dirty: [] }
  let ranks: HomeRank[] = []
  const source = {
    sourceId,
    listGroups: vi.fn(async () => [...groups.values()]),
    fileIndexStore: {
      getEntries: vi.fn(async (ids: readonly FileUid[]) => ids.map(id => entries.get(id)!)),
      listEntriesBySource: vi.fn(async () => [...entries.values()]),
      readChangesSince: vi.fn(async () => ({ headSeq: 0, minAvailableSeq: 0, storeIncarnation: 'files', events: [] })),
    },
    libraryStore: {
      getHomeIndex: async () => state,
      getHomeRanks: vi.fn(async () => ranks),
      saveHomeIndex: vi.fn(async (revision: number, preview: HomePreview, next: HomeRank[]) => {
        state = { revision: revision + 1, preview, dirty: [] }
        ranks = next
        return true
      }),
      getBindings: async (ids: readonly FileUid[]) => ids.map(id => bindings.get(id)!),
      getVersionGroups: vi.fn(async (_source: string, keys: readonly MediaKey[]) => keys.flatMap(key => groups.get(key) ?? [])),
    },
  }
  const all = () => buildLibraryFilms({ groups: [...groups.values()], entries: [...entries.values()], recent: [] })
  return { source, groups, entries, uid, key, all }
}

describe('首页影片索引', () => {
  it('升级后只取首页版本，主推、高分、同分标题和最近加入顺序与全库一致', async () => {
    const { source, all, groups, key, uid } = fixture()
    const first = await readHome(source)
    const complete = all()
    expect(first.preview).toMatchObject({ total: 100, highRated: 25 })
    expect(first.preview.keys.length).toBeLessThanOrEqual(32)
    expect(first.entries.some(item => item.uid === uid(105))).toBe(true)
    source.fileIndexStore.getEntries.mockClear()
    const second = await readHome(source)
    expect(source.listGroups).toHaveBeenCalledTimes(1)
    expect(source.libraryStore.getHomeRanks).not.toHaveBeenCalled()
    expect(source.fileIndexStore.getEntries.mock.calls[0]![0].length).toBeLessThanOrEqual(33)
    const films = buildLibraryFilms({ ...second, recent: [] })
    expect(films.slice(0, 16)).toEqual(complete.slice(0, 16))
    expect(heroCandidates(films)).toEqual(heroCandidates(complete))
    expect(highRatedFilms(films).slice(0, 16)).toEqual(highRatedFilms(complete).slice(0, 16))

    groups.delete(key(5))
    groups.get(key(65))!.record!.primaryRating = 10
    const state = await source.libraryStore.getHomeIndex()
    state.dirty.push(key(5), key(65))
    const changed = await readHome(source)
    expect(changed.preview.total).toBe(99)
    expect(heroCandidates(buildLibraryFilms({ ...changed, recent: [] }))).toEqual(heroCandidates(all()))
    expect(source.listGroups).toHaveBeenCalledTimes(1)
    expect(source.libraryStore.getHomeRanks).toHaveBeenCalledTimes(1)
    expect(await readHome(source)).toEqual(changed)
  })

  it('本次浏览只补读之前展示的有效版本，不把临时顺序写回索引', async () => {
    const { source, key, groups } = fixture()
    const { preview } = await readHome(source)
    const pinned = key(40)
    const removed = key(41)
    groups.delete(removed)
    const more = await readHome(source, [pinned, removed, preview.keys[0]!])
    expect(more.groups.map(group => group.mediaKey)).toEqual([...preview.keys, pinned])
    expect(source.listGroups).toHaveBeenCalledOnce()
    expect(source.libraryStore.saveHomeIndex).toHaveBeenCalledOnce()
    expect((await readHome(source)).preview).toEqual(preview)
  })

  it('继续观看和收藏只补充片架以外的影片，收藏数按组去重', async () => {
    const { source, key, uid } = fixture()
    const { preview } = await readHome(source)
    const recent = [{ eventId: '1', fid: '44', name: '影片44', tags: [], seconds: 20, duration: 100 }]
    const favorites = new Map([[uid(5), 0], [uid(105), 1], [uid(50), 2]])
    const more = await readPersonalRows(source, preview, recent, favorites)
    expect(more.favorites).toBe(2)
    expect(more.groups.map(row => row.mediaKey)).toEqual([key(44), key(50)])
    expect(source.fileIndexStore.listEntriesBySource).not.toHaveBeenCalled()
  })

  it('文件库重建或日志截断时重新生成排序，缓存写入失败仍可展示', async () => {
    const { source } = fixture()
    const first = await readHome(source)
    source.fileIndexStore.readChangesSince.mockResolvedValueOnce({ storeIncarnation: 'files', headSeq: 30, minAvailableSeq: 31, events: [] })
    source.libraryStore.saveHomeIndex.mockRejectedValueOnce(new Error('quota'))
    expect((await readHome(source)).groups).toEqual(first.groups)
    expect(source.listGroups).toHaveBeenCalledTimes(2)
  })
})
