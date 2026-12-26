// @vitest-environment jsdom
import type { IndexedEntry } from '@115master/file-index'
import type { MediaRecordRow, MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import type { HostMediaLibrarySnapshot } from '@/mediaLibrary'
import type { RecentItem } from '@/pages/recent/model'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useLibraryDataStore } from '../store'

const mocks = vi.hoisted(() => ({
  media: {
    snapshot: null as unknown as HostMediaLibrarySnapshot,
    recordRevision: 0,
    listVersionGroups: vi.fn(async (): Promise<MediaVersionGroup[]> => []),
    queryAudit: vi.fn(async () => ({ rows: [], total: 0, counts: makeCounts() })),
    getIndexedEntries: vi.fn(async (uids: readonly string[]): Promise<IndexedEntry[]> => uids.map(uid => ({
      uid,
      parentNativeId: '10',
      modifiedAtMs: 1_000,
      ext: { pickCode: `pick-${uid}`, durationSec: 7_200, vdi: 1 },
    }) as unknown as IndexedEntry)),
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
    historyAccount: ref({ uid: '100000001' }),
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
    mediaLibrary.recordRevision = 0
    mediaLibrary.listVersionGroups = vi.fn(async () => makeGroups(false))
    mediaLibrary.getIndexedEntries = vi.fn(async (uids: readonly string[]) => uids.map(uid => ({
      uid,
      parentNativeId: '10',
      modifiedAtMs: 1_000,
      ext: { pickCode: `pick-${uid}`, durationSec: 7_200, vdi: 1 },
    }) as unknown as IndexedEntry))
    mocks.fetchRecentPage.mockClear()
    mocks.tags.load.mockClear()
    mocks.media.queryAudit.mockClear()
    mocks.media.getFolderInfo.mockReset()
    mocks.media.getFolderFileLabels.mockReset()
    mocks.media.invalidateFolderLabels.mockReset()
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.useRealTimers()
  })

  it('reuses unchanged film objects and replaces only the changed film after a revision refresh', async () => {
    let changed = false
    mediaLibrary.listVersionGroups = vi.fn(async () => makeGroups(changed))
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

  it('loads films without querying the audit log or drive folders', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    expect(store.films).toHaveLength(2)
    expect(mediaLibrary.queryAudit).not.toHaveBeenCalled()
    expect(mediaLibrary.getFolderInfo).not.toHaveBeenCalled()
    expect(mediaLibrary.getFolderFileLabels).not.toHaveBeenCalled()
  })

  it('coalesces rapid scanning updates and ignores processed-only progress for refresh scheduling', async () => {
    const store = useLibraryDataStore()
    await store.ensureLoaded()
    const listVersionGroups = vi.fn(async () => makeGroups(false))
    mediaLibrary.listVersionGroups = listVersionGroups

    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 2, pending: 1, processed: 2 }) })
    await nextTick()
    await wait(200)
    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 3, pending: 1, processed: 3 }) })
    await nextTick()
    await wait(550)
    expect(listVersionGroups).not.toHaveBeenCalled()
    await wait(320)
    await vi.waitFor(() => expect(listVersionGroups).toHaveBeenCalledTimes(1))

    mediaLibrary.snapshot = makeSnapshot({ syncing: true, indexPhase: 'scanning_full', counts: makeCounts({ matched: 3, pending: 1, processed: 4 }) })
    await nextTick()
    await wait(820)
    expect(listVersionGroups).toHaveBeenCalledTimes(1)

    mediaLibrary.snapshot = makeSnapshot({ syncing: false, indexPhase: 'idle', counts: makeCounts({ matched: 3, pending: 1, processed: 4 }) })
    await nextTick()
    await wait(260)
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
