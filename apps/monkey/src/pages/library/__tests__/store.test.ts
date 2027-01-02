// @vitest-environment jsdom
import type { IndexedEntry } from '@115master/file-index'
import type { MediaRecordRow, MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import type { HostMediaLibrarySnapshot } from '@/mediaLibrary'
import type { RecentItem } from '@/pages/recent/model'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { historyAccount, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import * as homeIndex from '../homeIndex'
import { useLibraryDataStore } from '../store'

const mocks = vi.hoisted(() => ({
  media: {
    snapshot: null as unknown as HostMediaLibrarySnapshot,
    localCatalog: { kind: 'ready' } as ReturnType<typeof useMediaLibraryStore>['localCatalog'],
    recordRevision: 0,
    getHomeSource: vi.fn(() => ({})),
    whenFilmIndexReady: vi.fn(async () => {}),
    listVersionGroups: vi.fn(async (): Promise<MediaVersionGroup[]> => []),
    queryAudit: vi.fn(async () => ({ rows: [], total: 0, counts: makeCounts() })),
    getIndexedEntries: vi.fn(async (uids: readonly string[]): Promise<IndexedEntry[]> => uids.map(uid => ({
      uid,
      nativeId: uid.split('::').pop(),
      parentNativeId: '10',
      modifiedAtMs: 1_000,
      ext: { pickCode: `pick-${uid}`, durationSec: 7_200, vdi: 1 },
    }) as unknown as IndexedEntry)),
    getFavoriteVideoUids: vi.fn(async (): Promise<string[]> => []),
    getFolderInfo: vi.fn(async (): Promise<{ name: string } | undefined> => undefined),
    getFolderFileLabels: vi.fn(async (): Promise<unknown[]> => []),
    invalidateFolderLabels: vi.fn(),
  },
  tags: {
    tags: [] as { id: string, name: string, color: string }[],
    loading: false,
    load: vi.fn(async () => {}),
  },
  fetchRecentPage: vi.fn(async () => ({ items: [] as RecentItem[] })),
}))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  return { useMediaLibraryStore: () => reactive(mocks.media) }
})

vi.mock('@/store/tagList', async () => {
  const { reactive } = await import('vue')
  return { useTagStore: () => reactive(mocks.tags) }
})

vi.mock('@/pages/recent/model', () => ({
  fetchRecentPage: () => mocks.fetchRecentPage(),
  mergeRecent: (_previous: unknown, items: unknown[]) => [...items],
}))

vi.mock('@/pages/video/data/historyAccount', async () => {
  const { ref } = await import('vue')
  return {
    historyAccount: ref({ uid: '100000001', signal: new AbortController().signal }),
    historySessionSignal: ref(new AbortController().signal),
    verifyHistoryAccount: vi.fn(async () => ({ uid: '100000001' })),
  }
})

function makeCounts(overrides: Partial<HostMediaLibrarySnapshot['counts']> = {}): HostMediaLibrarySnapshot['counts'] {
  return {
    totalFiles: 0,
    presentFiles: 0,
    missingFiles: 0,
    matched: 0,
    unmatched: 0,
    failed: 0,
    pending: 0,
    processed: 0,
    pendingRetry: 0,
    retrying: 0,
    ...overrides,
  }
}

function makeSnapshot(overrides: Partial<HostMediaLibrarySnapshot> = {}): HostMediaLibrarySnapshot {
  return {
    uid: '100000001',
    enabled: true,
    backgroundPaused: false,
    scope: { mode: 'all', folders: [] },
    indexPhase: 'idle',
    syncing: false,
    totalKnown: true,
    counts: makeCounts({ matched: 2, processed: 2 }),
    hasPendingWork: false,
    activeSources: [],
    policyVersion: 1,
    isLeader: true,
    ...overrides,
  }
}

function makeGroups(changed = false): MediaVersionGroup[] {
  const version = (uid: string, fileName: string): MediaVersionItem => ({
    fileUid: uid,
    sourceId: 'drive',
    fileName,
    sizeBytes: 1_000,
    presence: 'present',
    qualityTags: [],
  }) as unknown as MediaVersionItem
  const group = (mediaKey: string, title: string, uid: string, fileName: string): MediaVersionGroup => ({
    mediaKey,
    record: {
      mediaKey,
      mediaType: 'movie',
      title,
      aliases: [],
      genres: [],
      tags: [],
      countries: [],
      languages: [],
      ratings: [],
      directors: [],
      actors: [],
      actorNames: [],
      stills: [],
      sources: [],
      updatedAtMs: 100,
    } as unknown as MediaRecordRow,
    versions: [version(uid, fileName)],
    totalCount: 1,
    presentCount: 1,
  }) as unknown as MediaVersionGroup
  return [
    group('douban:a', changed ? '影片甲修订' : '影片甲', 'drive::1', changed ? '影片甲修订.mkv' : '影片甲.mkv'),
    group('douban:b', '影片乙', 'drive::2', '影片乙.mkv'),
  ]
}

function wait(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

describe('library data store refresh and folder metadata', () => {
  let pinia: ReturnType<typeof createPinia>
  let mediaLibrary: ReturnType<typeof useMediaLibraryStore>

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    mediaLibrary = useMediaLibraryStore()
    mediaLibrary.snapshot = makeSnapshot()
    reactive(mocks.media).localCatalog = { kind: 'ready' }
    mediaLibrary.recordRevision = 0
    mocks.media.whenFilmIndexReady.mockReset().mockResolvedValue(undefined)
    mediaLibrary.listVersionGroups = vi.fn(async () => makeGroups(false))
    mediaLibrary.getIndexedEntries = vi.fn(async (uids: readonly string[]) => uids.map(uid => ({
      uid,
      nativeId: uid.split('::').pop(),
      parentNativeId: '10',
      modifiedAtMs: 1_000,
      ext: { pickCode: `pick-${uid}`, durationSec: 7_200, vdi: 1 },
    }) as unknown as IndexedEntry))
    mocks.fetchRecentPage.mockReset()
    mocks.fetchRecentPage.mockResolvedValue({ items: [] })
    mocks.tags.load.mockClear()
    mocks.media.queryAudit.mockClear()
    mocks.media.getFavoriteVideoUids.mockReset()
    mocks.media.getFolderInfo.mockReset()
    mocks.media.getFolderFileLabels.mockReset()
    mocks.media.invalidateFolderLabels.mockReset()
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.useRealTimers()
  })

  it('首页先发布本地卡片，播放历史未返回时切换账号会丢弃旧结果', async () => {
    const store = useLibraryDataStore()
    let finish!: () => void
    mocks.fetchRecentPage.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ items: [{ eventId: 'old', name: '旧账号历史', fid: '1', tags: [] }] })
    }))
    const groups = makeGroups()
    const entries = await mediaLibrary.getIndexedEntries(groups.flatMap(group => group.versions.map(version => version.fileUid)))
    const preview = {
      sourceId: groups[0]!.versions[0]!.sourceId,
      storeIncarnation: 'initial',
      headSeq: 0,
      total: 500,
      highRated: 100,
      keys: groups.map(group => group.mediaKey),
    }
    const read = vi.spyOn(homeIndex, 'readHome').mockResolvedValueOnce({ groups, entries, preview })
    try {
      store.openHome(true)
      await vi.waitFor(() => expect(mocks.fetchRecentPage).toHaveBeenCalledOnce())
      expect(store.films).toHaveLength(2)
      expect(store.preview?.total).toBe(500)
      expect(store.indexReading).toBe(false)
      expect(mediaLibrary.listVersionGroups).not.toHaveBeenCalled()
      mediaLibrary.snapshot = makeSnapshot({ uid: 'next', enabled: false })
      finish()
      await nextTick()
      expect(store.films).toEqual([])
      expect(store.recent).toEqual([])
      expect(store.preview).toBeUndefined()
    }
    finally {
      read.mockRestore()
    }
  })
  it('收藏网络失败不缓存失败结果，再次进入可以恢复', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const read = mocks.media.getFavoriteVideoUids.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(['drive::1'])
    await store.refreshFavorites()
    expect(store.favoritesError).toBeTruthy()
    await store.refreshFavorites()
    expect(read).toHaveBeenCalledTimes(2)
    expect(store.favoritesError).toBeFalsy()
    expect(store.favoriteRanks.has('drive::1')).toBe(true)
  })

  it('收藏读取合并并发、覆盖索引并接收本地变更，过期后以服务端空收藏为准', async () => {
    vi.useFakeTimers()
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const first = () => store.films.find(film => film.mediaKey === 'douban:a')!.versions[0]!
    const read = mocks.media.getFavoriteVideoUids.mockResolvedValueOnce(['drive::1'])
    await Promise.all([store.refreshFavorites(), store.refreshFavorites()])
    expect(first().starred).toBe(true)
    store.setVersionStars(['drive::2'], true)
    expect(store.favoriteRanks.get('drive::2')).toBeLessThan(store.favoriteRanks.get('drive::1')!)
    store.setVersionStars(['drive::1'], false)
    expect(first().starred).toBe(false)
    store.setVersionStars(['drive::1'], true)
    expect(store.favoriteRanks.get('drive::1')).toBeLessThan(store.favoriteRanks.get('drive::2')!)
    await store.refreshFavorites()
    expect(read).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(30_000)
    await store.refreshFavorites()
    expect(read).toHaveBeenCalledTimes(2)
    expect(store.favoriteRanks.size).toBe(0)
    expect(first().starred).toBe(false)
  })

  it.each([{ status: 418 }, { code: 770004 }, { code: 911 }, { code: 99 }])('收藏读取遇到 %o 后停止当前账号的元数据队列', async (error) => {
    vi.useFakeTimers()
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const read = mocks.media.getFavoriteVideoUids.mockRejectedValueOnce(error)
    await Promise.all([store.refreshFavorites(), store.ensureFolderLabels(['10'])])
    expect(mocks.media.getFolderFileLabels).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    await store.refreshFavorites()
    expect(read).toHaveBeenCalledOnce()
    expect(store.films).toHaveLength(2)
  })

  it('收藏响应不能回滚请求期间的取消收藏或写入另一个账号', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    mocks.media.getFavoriteVideoUids.mockImplementationOnce(async () => {
      store.setVersionStars(['drive::1'], false)
      return ['drive::1', 'drive::2']
    })
    await store.refreshFavorites()
    expect([...store.favoriteRanks.keys()]).toEqual(['drive::2'])
    mediaLibrary.snapshot = makeSnapshot({ uid: 'second' })
    expect(store.favoriteRanks.size).toBe(0)
    mocks.media.getFavoriteVideoUids.mockImplementationOnce(async () => {
      mediaLibrary.snapshot = makeSnapshot({ uid: 'third' })
      return ['drive::1']
    })
    await store.refreshFavorites()
    expect(store.favoriteRanks.size).toBe(0)
  })

  it('waits for the account index before resolving a film deep link', async () => {
    let openIndex!: () => void
    mocks.media.whenFilmIndexReady.mockReturnValueOnce(new Promise<void>((resolve) => {
      openIndex = resolve
    }))
    mediaLibrary.snapshot = makeSnapshot({ enabled: false })
    const store = useLibraryDataStore()
    const lookup = store.loadFilm('douban:a')
    await nextTick()
    expect(mediaLibrary.listVersionGroups).not.toHaveBeenCalled()

    mediaLibrary.snapshot = makeSnapshot()
    openIndex()
    await expect(lookup).resolves.toMatchObject({ title: '影片甲' })
    expect(mediaLibrary.listVersionGroups).toHaveBeenCalledTimes(1)
  })

  it('does not confirm a missing film when the index read fails', async () => {
    const store = useLibraryDataStore()
    vi.mocked(mediaLibrary.listVersionGroups).mockRejectedValueOnce(new Error('本地索引不可用'))
    await expect(store.loadFilm('douban:a')).rejects.toThrow('本地索引不可用')
    await expect(store.loadFilm('douban:a', { retry: true })).resolves.toMatchObject({ title: '影片甲' })
  })

  it('reads films added during the first playback history request before returning', async () => {
    let finishRecent!: () => void
    mocks.fetchRecentPage.mockReturnValueOnce(new Promise((resolve) => {
      finishRecent = () => resolve({ items: [] })
    }))
    mocks.media.listVersionGroups.mockResolvedValueOnce(makeGroups().slice(0, 1))
    const store = useLibraryDataStore()
    const lookup = store.loadFilm('douban:b')
    await vi.waitFor(() => expect(store.films).toHaveLength(1))

    mediaLibrary.recordRevision += 1
    await nextTick()
    finishRecent()
    await expect(lookup).resolves.toMatchObject({ title: '影片乙' })
    expect(store.films).toHaveLength(2)
    expect(mocks.fetchRecentPage).toHaveBeenCalledTimes(1)
  })

  it('reuses unchanged film objects and replaces only the changed film after a revision refresh', async () => {
    let changed = false
    mocks.media.listVersionGroups = vi.fn(async () => makeGroups(changed))
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const initialA = store.films.find(film => film.mediaKey === 'douban:a')!
    const initialB = store.films.find(film => film.mediaKey === 'douban:b')!
    expect(initialA.title).toBe('影片甲')

    changed = true
    mediaLibrary.recordRevision += 1
    await nextTick()
    await wait(260)
    await nextTick()

    const nextA = store.films.find(film => film.mediaKey === 'douban:a')!
    const nextB = store.films.find(film => film.mediaKey === 'douban:b')!
    expect(nextA.title).toBe('影片甲修订')
    expect(nextA).not.toBe(initialA)
    expect(nextB).toBe(initialB)
  })

  it('大库批量读取当前来源的视频，只保留已入库版本并沿用版本顺序', async () => {
    mediaLibrary.snapshot = makeSnapshot({ counts: makeCounts({ matched: 10000, presentFiles: 11000 }) })
    const groups = makeGroups()
    const items = await mocks.media.getIndexedEntries(['drive::2', 'drive::3', 'drive::1'])
    mocks.media.getIndexedEntries.mockClear()
    const queryEntries = vi.fn(async () => ({ items, total: items.length }))
    mocks.media.getHomeSource.mockReturnValueOnce({
      sourceId: 'drive',
      listGroups: async () => groups,
      fileIndexStore: { queryEntries },
    })
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    expect(queryEntries).toHaveBeenCalledExactlyOnceWith({ sourceId: 'drive', kinds: ['video'] })
    expect(mediaLibrary.getIndexedEntries).not.toHaveBeenCalled()
    expect(store.entries.map(entry => entry.uid)).toEqual(['drive::1', 'drive::2'])
    expect(store.films.map(film => film.defaultVersion?.pickCode)).toEqual(['pick-drive::1', 'pick-drive::2'])
  })

  it('大量视频还未匹配时只读取已匹配的文件', async () => {
    mediaLibrary.snapshot = makeSnapshot({ counts: makeCounts({ matched: 1000, presentFiles: 10000 }) })
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    expect(mediaLibrary.getIndexedEntries).toHaveBeenCalledExactlyOnceWith(['drive::1', 'drive::2'])
  })

  it('loads films without querying the audit log or drive folders', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    expect(store.films).toHaveLength(2)
    expect(mediaLibrary.queryAudit).not.toHaveBeenCalled()
    expect(mediaLibrary.getFolderInfo).not.toHaveBeenCalled()
    expect(mediaLibrary.getFolderFileLabels).not.toHaveBeenCalled()
  })

  it('只要第一部已入库就立即显示，不等待整轮匹配', async () => {
    vi.useFakeTimers()
    const store = useLibraryDataStore()
    mediaLibrary.listVersionGroups = vi.fn().mockResolvedValueOnce([]).mockResolvedValue(makeGroups())
    mediaLibrary.snapshot = makeSnapshot({ syncing: true, counts: makeCounts({ matched: 0, pending: 3 }) })
    await store.ensureLoaded()
    expect(store.films).toHaveLength(0)
    mediaLibrary.snapshot = makeSnapshot({ syncing: true, counts: makeCounts({ matched: 2, pending: 1 }) })
    await vi.advanceTimersByTimeAsync(0)
    expect(store.films).toHaveLength(2)
  })

  it('扫描连续入库不会反复推迟刷新，纯进度变化不重读', async () => {
    vi.useFakeTimers()
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const listVersionGroups = vi.fn(async () => makeGroups(false))
    mocks.media.listVersionGroups = listVersionGroups

    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 2, pending: 1, processed: 2 }) })
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)
    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 3, pending: 1, processed: 3 }) })
    await nextTick()
    await vi.advanceTimersByTimeAsync(499)
    expect(listVersionGroups).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(listVersionGroups).toHaveBeenCalledTimes(1)

    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 3, pending: 1, processed: 4 }) })
    await nextTick()
    await vi.advanceTimersByTimeAsync(820)
    expect(listVersionGroups).toHaveBeenCalledTimes(1)

    mediaLibrary.snapshot = makeSnapshot({ syncing: false, indexPhase: 'idle', counts: makeCounts({ matched: 3, pending: 1, processed: 4 }) })
    await nextTick()
    await vi.advanceTimersByTimeAsync(260)
    expect(listVersionGroups).toHaveBeenCalledTimes(2)
  })

  it('serializes folder name and label requests and caches completed metadata', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const getFolderInfo = vi.fn(async (cid: string) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await wait(10)
      inFlight -= 1
      return { name: `目录${cid}` }
    })
    const getFolderFileLabels = vi.fn(async (cid: string) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await wait(10)
      inFlight -= 1
      return [{ fid: `fid-${cid}`, labels: [{ id: `tag-${cid}`, name: '演示素材', color: '#2670FC' }] }]
    })
    mediaLibrary.getFolderInfo = getFolderInfo as unknown as typeof mediaLibrary.getFolderInfo
    mediaLibrary.getFolderFileLabels = getFolderFileLabels as unknown as typeof mediaLibrary.getFolderFileLabels

    const store = useLibraryDataStore()
    await Promise.all([
      store.ensureFolderNames(['10', '11']),
      store.ensureFolderLabels(['10', '11']),
      store.ensureFolderName('10'),
      store.ensureFolderName('12'),
    ])

    expect(maxInFlight).toBe(1)
    expect(getFolderInfo).toHaveBeenCalledTimes(3)
    expect(getFolderFileLabels).toHaveBeenCalledTimes(2)
    expect(store.folderNames).toEqual({ 10: '目录10', 11: '目录11', 12: '目录12' })
    expect(store.labelsByFid['fid-10']?.[0]?.name).toBe('演示素材')
    expect(store.labelsByFid['fid-11']?.[0]?.name).toBe('演示素材')

    await Promise.all([
      store.ensureFolderNames(['10', '11', '12']),
      store.ensureFolderLabels(['10', '11']),
      store.ensureFolderName('12'),
    ])
    expect(getFolderInfo).toHaveBeenCalledTimes(3)
    expect(getFolderFileLabels).toHaveBeenCalledTimes(2)
  })
})

describe('library data store recovery, labels and recent progress', () => {
  let pinia: ReturnType<typeof createPinia>
  let mediaLibrary: ReturnType<typeof useMediaLibraryStore>

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    mediaLibrary = useMediaLibraryStore()
    mediaLibrary.snapshot = makeSnapshot()
    reactive(mocks.media).localCatalog = { kind: 'ready' }
    mediaLibrary.recordRevision = 0
    mocks.media.listVersionGroups = vi.fn(async () => makeGroups(false))
    mediaLibrary.queryAudit = vi.fn(async () => ({ rows: [], total: 0, counts: makeCounts({ matched: 2, processed: 2 }) }))
    mediaLibrary.getIndexedEntries = vi.fn(async (uids: readonly string[]) => uids.map(uid => ({
      uid,
      nativeId: uid.split('::').pop(),
      parentNativeId: '10',
      modifiedAtMs: 1_000,
      ext: { pickCode: `pick-${uid}`, durationSec: 7_200, vdi: 1 },
    }) as unknown as IndexedEntry))
    mediaLibrary.getFolderInfo = vi.fn(async () => undefined)
    mediaLibrary.getFolderFileLabels = vi.fn(async () => [])
    mediaLibrary.invalidateFolderLabels = vi.fn()
    mocks.fetchRecentPage.mockReset()
    mocks.fetchRecentPage.mockResolvedValue({ items: [] })
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.restoreAllMocks()
  })

  it('loads labels for every folder with loading, ready and retryable error states', async () => {
    const getFolderFileLabels = vi.fn(async (cid: string) => {
      if (cid === '11')
        throw new Error('标签读取失败')
      return [{ fid: `fid-${cid}`, labels: [{ id: `tag-${cid}`, name: `标签${cid}`, color: '#2670FC' }] }]
    })
    mediaLibrary.getFolderFileLabels = getFolderFileLabels as unknown as typeof mediaLibrary.getFolderFileLabels
    const store = useLibraryDataStore()
    const pending = store.ensureFolderLabels(['10', '11'])
    expect(store.labelFolderStates['10']).toBe('loading')
    await pending
    expect(store.labelFolderStates).toEqual({ 10: 'ready', 11: 'error' })
    expect(store.labelsByFid['fid-10']?.[0]?.name).toBe('标签10')
    expect(store.labelsByFid['fid-11']).toBeUndefined()

    getFolderFileLabels.mockImplementation(async cid => [{ fid: `fid-${cid}`, labels: [{ id: `tag-${cid}`, name: `重试标签${cid}`, color: '#2670FC' }] }])
    await store.ensureFolderLabels(['10', '11'])
    expect(store.labelFolderStates).toEqual({ 10: 'ready', 11: 'ready' })
    expect(store.labelsByFid['fid-11']?.[0]?.name).toBe('重试标签11')
  })

  it('invalidates cached folder labels after a tag mutation reload', async () => {
    let version = 1
    const getFolderFileLabels = vi.fn(async (cid: string) => [
      { fid: `fid-${cid}`, labels: [{ id: `tag-${cid}-${version}`, name: `标签 ${version}`, color: '#2670FC' }] },
    ])
    mediaLibrary.getFolderFileLabels = getFolderFileLabels as unknown as typeof mediaLibrary.getFolderFileLabels
    const store = useLibraryDataStore()
    await store.ensureFolderLabels(['10'])
    expect(store.labelsByFid['fid-10']?.[0]?.name).toBe('标签 1')
    expect(getFolderFileLabels).toHaveBeenCalledTimes(1)

    version = 2
    await store.reloadFolderLabels(['10'])
    expect(mediaLibrary.invalidateFolderLabels).toHaveBeenCalledWith('10')
    expect(getFolderFileLabels).toHaveBeenCalledTimes(2)
    expect(store.labelsByFid['fid-10']?.[0]?.name).toBe('标签 2')
    expect(store.labelFolderStates['10']).toBe('ready')
  })

  it('keeps the last successful data and exposes errors until a retry succeeds', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const previousFilms = store.films
    expect(previousFilms).toHaveLength(2)
    expect(store.error).toBe('')

    mocks.media.listVersionGroups = vi.fn(async () => {
      throw new Error('目录读取失败')
    })
    await store.refresh()
    expect(store.error).toBe('目录读取失败')
    expect(store.loading).toBe(false)
    expect(store.refreshing).toBe(false)
    expect(store.films.map(film => film.mediaKey)).toEqual(previousFilms.map(film => film.mediaKey))
    expect(store.films[0]).toBe(previousFilms[0])

    mocks.media.listVersionGroups = vi.fn(async () => makeGroups(true))
    await store.refresh()
    expect(store.error).toBe('')
    expect(store.films.find(film => film.mediaKey === 'douban:a')?.title).toBe('影片甲修订')
  })

  it('waits for the account index and publishes groups only with their indexed entries', async () => {
    mediaLibrary.snapshot = makeSnapshot({ enabled: false })
    reactive(mocks.media).localCatalog = { kind: 'loading' }
    const store = useLibraryDataStore()
    store.openHome()
    expect(store.indexPending).toBe(true)
    expect(mediaLibrary.listVersionGroups).not.toHaveBeenCalled()

    let resolveEntries!: (entries: IndexedEntry[]) => void
    const entries = await mediaLibrary.getIndexedEntries(makeGroups().flatMap(group => group.versions.map(version => version.fileUid)))
    mediaLibrary.getIndexedEntries = vi.fn(() => new Promise<IndexedEntry[]>((resolve) => {
      resolveEntries = resolve
    }))
    mediaLibrary.snapshot = makeSnapshot()
    reactive(mocks.media).localCatalog = { kind: 'ready' }
    await vi.waitFor(() => expect(mediaLibrary.getIndexedEntries).toHaveBeenCalled())
    expect(store.indexPending).toBe(true)
    expect(store.films).toHaveLength(0)
    resolveEntries(entries)
    await vi.waitFor(() => expect(store.indexPending).toBe(false))
    expect(store.films[0]?.versions[0]?.pickCode).toBe('pick-drive::1')
  })

  it('keeps an empty read pending when the catalog changes mid-read', async () => {
    const store = useLibraryDataStore()
    let resolveGroups!: (groups: MediaVersionGroup[]) => void
    let resolveUpdatedGroups!: (groups: MediaVersionGroup[]) => void
    mediaLibrary.listVersionGroups = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveGroups = resolve
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveUpdatedGroups = resolve
      }))
    mediaLibrary.snapshot = makeSnapshot({ counts: makeCounts() })
    const initialRead = store.ensureLoaded()
    await nextTick()
    mediaLibrary.snapshot = makeSnapshot()
    await nextTick()
    resolveGroups([])
    await vi.waitFor(() => expect(mediaLibrary.listVersionGroups).toHaveBeenCalledTimes(2))
    expect(store.indexPending).toBe(true)
    expect(store.films).toHaveLength(0)
    resolveUpdatedGroups(makeGroups())
    await initialRead
    expect(store.indexPending).toBe(false)
    expect(store.films).toHaveLength(2)
  })

  it.each(['partial', 'failed'])('keeps the last complete films while an obsolete read is %s', async (result) => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const previousFilms = store.films
    let finishRead!: () => void
    let finishUpdatedRead!: () => void
    mediaLibrary.listVersionGroups = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        finishRead = () => {
          if (result === 'partial')
            resolve(makeGroups(true).slice(0, 1))
          else
            reject(new Error('过期读取失败'))
        }
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishUpdatedRead = () => resolve(makeGroups(true))
      }))

    const pending = store.refresh()
    mediaLibrary.recordRevision += 1
    await nextTick()
    finishRead()
    await vi.waitFor(() => expect(mediaLibrary.listVersionGroups).toHaveBeenCalledTimes(2))
    expect(store.indexReading).toBe(true)
    expect(store.error).toBe('')
    expect(store.films).toBe(previousFilms)

    finishUpdatedRead()
    await pending
    expect(store.indexPending).toBe(false)
    expect(store.films.map(film => film.title)).toEqual(['影片甲修订', '影片乙'])
  })

  it('reports recent-playback failures without blocking the library and clears the warning on retry', async () => {
    mocks.fetchRecentPage.mockRejectedValueOnce(new Error('最近播放离线'))
    mediaLibrary.snapshot = makeSnapshot({ syncing: false, counts: makeCounts({ matched: 2, processed: 2 }) })
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    expect(store.recentError).toBe('最近播放离线')
    expect(store.error).toBe('')
    expect(store.films).toHaveLength(2)

    mocks.fetchRecentPage.mockResolvedValueOnce({ items: [{ eventId: 'r1', name: '影片甲.mkv', tags: [] }] })
    await store.refreshRecentNow()
    expect(store.recentError).toBe('')
    expect(store.recent).toHaveLength(1)
  })

  it('writes successful star toggles back to indexed entries and films', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const filmA = () => store.films.find(film => film.mediaKey === 'douban:a')!
    const before = filmA()
    expect(before.versions[0]?.starred).toBeUndefined()

    store.setVersionStars(['drive::1'], true)
    await store.refresh()
    expect(filmA().versions[0]?.pickCode).toBe('pick-drive::1')
    expect(filmA().versions[0]?.starred).toBe(true)
    expect(filmA()).not.toBe(before)

    store.setVersionStars(['drive::1'], false)
    await store.refresh()
    expect(filmA().versions[0]?.starred).toBe(false)
  })

  it('shows a recent playback error after account verification fails and permits retry', async () => {
    const account = historyAccount.value
    historyAccount.value = undefined
    try {
      vi.mocked(verifyHistoryAccount).mockResolvedValueOnce(undefined)
      const store = useLibraryDataStore()
      await store.ensureLoaded()
      expect(store.recentError).toContain('暂时无法确认')
      expect(store.films).toHaveLength(2)
      historyAccount.value = account
      await store.refreshRecentNow()
      expect(store.recentError).toBe('')
    }
    finally {
      historyAccount.value = account
    }
  })

  it('preserves successful tag replacements when directory metadata fails or is stale', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const labels = (id: string) => [{ id, name: id, color: '' }]
    const readLabels = vi.fn()
      .mockResolvedValueOnce([{ fid: '1', labels: labels('old') }])
      .mockRejectedValueOnce(new Error('目录读取失败'))
      .mockResolvedValueOnce([{ fid: '1', labels: labels('old') }])
    mediaLibrary.getFolderFileLabels = readLabels
    await store.ensureFolderLabels(['10'])
    store.applyVersionLabels([{ fileId: '1', labelIds: ['new'] }])
    await store.reloadFolderLabels(['10'])
    expect(store.labelsByFid['1']).toEqual(labels('new'))
    store.applyVersionLabels([{ fileId: '1', labelIds: ['new', 'second'] }])
    await store.reloadFolderLabels(['10'])
    expect(store.films.find(film => film.mediaKey === 'douban:a')?.labelIds).toEqual(['new', 'second'])
  })

  it('refreshes the playback position after a fast return without another navigation', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    try {
      mocks.fetchRecentPage.mockResolvedValueOnce({
        items: [{ eventId: 'r1', fid: '1', name: '影片甲.mkv', tags: [], seconds: 10, duration: 100 }],
      }).mockResolvedValueOnce({
        items: [{ eventId: 'r1', fid: '1', name: '影片甲.mkv', tags: [], seconds: 40, duration: 100 }],
      })
      const store = useLibraryDataStore()
      await store.ensureLoaded()
      expect((await store.loadFilm('douban:a'))?.progress?.seconds).toBe(10)
      await vi.advanceTimersByTimeAsync(4_999)
      expect(store.findFilm('douban:a')?.progress?.seconds).toBe(10)
      await vi.advanceTimersByTimeAsync(1)
      expect(store.findFilm('douban:a')?.progress?.seconds).toBe(40)
      expect(mocks.fetchRecentPage).toHaveBeenCalledTimes(2)
    }
    finally {
      vi.useRealTimers()
    }
  })
})
