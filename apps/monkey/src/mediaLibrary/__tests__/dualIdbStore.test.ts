// @vitest-environment jsdom
import type { Drive115, Share } from '@115master/drive115'
import type { FileIndexStore, SourceId } from '@115master/file-index'
import type { LibraryCounts, MediaLibraryStore, RecentMatchedItem } from '@115master/media-library'
import type { ScraperEngine } from '@115master/movie-source'
import { createMemoryFileIndexStore } from '@115master/file-index'
import { createMemoryMediaLibraryStore } from '@115master/media-library'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import {
  classifyDrive115Error,
  createDrive115Capabilities,
  createDrive115FileSource,
  Drive115SourceError,
  encodeDrive115DeltaCursor,
} from '../driveAdapter'
import { clearFolderHierarchy, FOLDER_HIERARCHY_REVALIDATE_MS, folderParentsFor, rememberFolderEdges } from '../folderHierarchy'

const testCtx = vi.hoisted(() => {
  const fileIndexStores = new Map<string, FileIndexStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const libraryStores = new Map<string, MediaLibraryStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const mockDriveFiles = new Map<string, Share.Entity.FileItem[]>()
  const state = {
    settingsGate: undefined as Promise<void> | undefined,
    filesGate: undefined as Promise<void> | undefined,
    scrapeGate: undefined as Promise<void> | undefined,
    scrapeCalls: 0,
    syncScopesCalls: 0,
    syncDeltaCalls: 0,
    driveErrors: [] as unknown[],
    refreshAccount: vi.fn(async () => {}),
  }
  const permissionState = {
    uid: '1001' as string | undefined,
    revision: 1,
    policyVersion: 1,
    changeKind: 'init' as 'init' | 'account' | 'revoked' | 'reordered' | 'expanded',
    affectedCategories: undefined as undefined | string[],
    signal: new AbortController().signal,
    revoked: false,
    preferences: {
      nfo: true,
      online: true,
      sites: [{ name: 'Douban' }, { name: 'JustWatch' }],
      categoryOrders: {
        movie: ['Douban', 'JustWatch'],
        tv_episode: ['Douban', 'JustWatch'],
        anime: ['Bangumi', 'AniList'],
        jav_code: ['JavDB', 'JavBus'],
      },
    },
  }
  return { fileIndexStores, libraryStores, mockDriveFiles, permissionState, state }
})

vi.mock('@115master/file-index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@115master/file-index')>()
  return {
    ...actual,
    createFileIndexEngine: (...args: Parameters<typeof actual.createFileIndexEngine>) => {
      const engine = actual.createFileIndexEngine(...args)
      return {
        ...engine,
        syncScopes: (...scopeArgs: Parameters<typeof engine.syncScopes>) => {
          testCtx.state.syncScopesCalls += 1
          return engine.syncScopes(...scopeArgs)
        },
        syncDelta: (...deltaArgs: Parameters<typeof engine.syncDelta>) => {
          testCtx.state.syncDeltaCalls += 1
          return engine.syncDelta(...deltaArgs)
        },
      }
    },
  }
})

vi.mock('@115master/file-index/idb', () => ({
  createIdbFileIndexStore: (options?: { dbName?: string, namespace?: string }) => {
    const dbName = options?.dbName || `115master_file_index_${options?.namespace ?? 'default'}`
    const existing = testCtx.fileIndexStores.get(dbName)
    if (existing)
      return existing
    const mem = createMemoryFileIndexStore()
    const origClose = mem.close.bind(mem)
    const closeSpy = vi.fn(() => origClose())
    const wrapped = Object.assign(mem, { close: closeSpy, closeSpy, dbName })
    testCtx.fileIndexStores.set(dbName, wrapped)
    return wrapped
  },
}))

vi.mock('@115master/media-library/idb', () => ({
  createIdbMediaLibraryStore: (options?: { dbName?: string, namespace?: string }) => {
    const dbName = options?.dbName || `115master_media_library_${options?.namespace ?? 'default'}`
    const existing = testCtx.libraryStores.get(dbName)
    if (existing)
      return existing
    const mem = createMemoryMediaLibraryStore()
    const origClose = mem.close.bind(mem)
    const origGetSettings = mem.getSettings.bind(mem)
    const closeSpy = vi.fn(() => origClose())
    const wrapped = Object.assign(mem, {
      close: closeSpy,
      closeSpy,
      dbName,
      async getSettings() {
        if (testCtx.state.settingsGate)
          await testCtx.state.settingsGate
        return origGetSettings()
      },
    })
    testCtx.libraryStores.set(dbName, wrapped)
    return wrapped
  },
}))

vi.mock('@/gallery/preferences', () => {
  const perm = reactive(testCtx.permissionState)
  return {
    useGallerySettings: () => ({ permission: perm }),
  }
})

vi.mock('@/store/userAq', () => ({
  useUserAqStore: () => ({
    state: null,
    isLoading: false,
    execute: testCtx.state.refreshAccount,
  }),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFiles: vi.fn(async (params: { cid?: string }) => {
        const driveError = testCtx.state.driveErrors.shift()
        if (driveError)
          throw driveError
        if (testCtx.state.filesGate)
          await testCtx.state.filesGate
        const uid = testCtx.permissionState.uid ?? '1001'
        const list = testCtx.mockDriveFiles.get(`${uid}:${params.cid ?? '0'}`) ?? testCtx.mockDriveFiles.get(uid) ?? []
        return {
          state: true,
          count: list.length,
          data: list,
        }
      }),
      searchFiles: vi.fn(async () => ({ state: true, count: 0, data: [] })),
      getFileInfo: vi.fn(async (params: { cid: string }) => ({
        state: true,
        data: { file_id: params.cid, file_name: `Folder-${params.cid}`, parent_id: '0', availability_state: 0, file_category: 0, paths: [] },
      })),
    },
    video: {
      getFileDownloadUrl: vi.fn(async () => ({
        file_size: 128,
        url: { url: 'https://cdn.example.test/sample.nfo' },
      })),
    },
  },
}))

vi.mock('@/adapters/movieSource/scraper', () => {
  const scraper: ScraperEngine = {
    getSourceHealth: () => [],
    parseNfo: () => ({ raw: '', movie: {} }),
    dispose() {},
    async scrapeOne({ input }) {
      testCtx.state.scrapeCalls += 1
      if (testCtx.state.scrapeGate)
        await testCtx.state.scrapeGate
      const title = input.identity.parsed.title || input.fileName.replace(/\.[^.]+$/, '')
      return {
        status: 'matched',
        matchedSource: 'Douban',
        elapsedMs: 5,
        result: {
          provider: { id: 'Douban', name: '豆瓣' },
          sources: ['豆瓣'],
          movie: {
            title,
            year: '2024',
            uniqueIds: [{ type: 'douban', value: `db_${title}`, default: true }],
          },
        },
      }
    },
  }
  return { hostScraperEngine: scraper }
})

function makeFileItem(fid: string, name: string, cid = '100', ts = 1794873600): Share.Entity.FileItem {
  return {
    fc: 1,
    fid,
    cid,
    pid: cid,
    n: name,
    ns: name,
    pc: `pc_${fid}`,
    s: 1024 * 1024,
    t: ts,
    tu: ts,
    iv: 1,
    vdi: 5,
    play_long: 5400,
    sha: fid.padStart(40, '0'),
    ico: 'mp4',
  } as unknown as Share.Entity.FileItem
}

function installFakeBroadcastChannel() {
  const listenersByChannel = new Map<string, Set<(event: { data: unknown }) => void>>()
  class FakeBroadcastChannel {
    readonly name: string
    constructor(name: string) {
      this.name = name
      if (!listenersByChannel.has(name))
        listenersByChannel.set(name, new Set())
    }

    addEventListener(type: string, listener: (event: { data: unknown }) => void) {
      if (type === 'message')
        listenersByChannel.get(this.name)?.add(listener)
    }

    removeEventListener(type: string, listener: (event: { data: unknown }) => void) {
      if (type === 'message')
        listenersByChannel.get(this.name)?.delete(listener)
    }

    postMessage(data: unknown) {
      for (const listener of [...(listenersByChannel.get(this.name) ?? [])])
        listener({ data })
    }

    close() {}
  }
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
  return { FakeBroadcastChannel }
}

describe('dual independent IDB media library store & Drive115FileSource', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    testCtx.fileIndexStores.clear()
    testCtx.libraryStores.clear()
    testCtx.mockDriveFiles.clear()
    testCtx.state.settingsGate = undefined
    testCtx.state.filesGate = undefined
    testCtx.state.scrapeGate = undefined
    testCtx.state.scrapeCalls = 0
    testCtx.state.syncScopesCalls = 0
    testCtx.state.syncDeltaCalls = 0
    testCtx.state.driveErrors = []
    testCtx.state.refreshAccount.mockReset()
    testCtx.state.refreshAccount.mockResolvedValue(undefined)
    testCtx.permissionState.uid = '1001'
    testCtx.mockDriveFiles.set('1001', [
      makeFileItem('200', '星际穿越.2014.4K.mkv', '100'),
      makeFileItem('201', '沙丘2.2024.1080P.mkv', '100'),
    ])
    testCtx.mockDriveFiles.set('2002', [
      makeFileItem('900', '千与千寻.2001.mkv', '200'),
    ])
    setActivePinia(createPinia())
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('waits for a delayed account runtime and starts scanning when enable is clicked', async () => {
    testCtx.permissionState.uid = undefined
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    const scope = { mode: 'all' as const, folders: [] }
    let settled = false
    const enabling = store.enable(scope).finally(() => {
      settled = true
    })

    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(testCtx.state.refreshAccount).toHaveBeenCalledTimes(1)
    expect(settled).toBe(false)
    expect(store.snapshot.enabled).toBe(false)

    gallerySettings.permission.uid = '1001'
    await enabling
    expect(store.snapshot.enabled).toBe(true)
    expect(store.snapshot.scope).toEqual(scope)
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
  })

  it('refreshes account info on click and starts scanning once a previously failed uid resolves', async () => {
    testCtx.permissionState.uid = undefined
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    testCtx.state.refreshAccount.mockImplementationOnce(async () => {
      gallerySettings.permission.uid = '1001'
    })

    await store.enable({ mode: 'all', folders: [] })
    expect(testCtx.state.refreshAccount).toHaveBeenCalledTimes(1)
    expect(store.snapshot.enabled).toBe(true)
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
  })

  it('rejects enable with a clear error when the account runtime never becomes ready', async () => {
    testCtx.permissionState.uid = undefined
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    vi.useFakeTimers()
    try {
      const enabling = store.enable()
      const assertion = expect(enabling).rejects.toThrow('账号信息尚未就绪，请稍后重试')
      await vi.advanceTimersByTimeAsync(10_000)
      await assertion
      expect(testCtx.state.refreshAccount).toHaveBeenCalledTimes(1)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('starts scanning when enable is clicked while mount initialization is still reading settings', async () => {
    let releaseSettings!: () => void
    testCtx.state.settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const getSettingsSpy = vi.spyOn(libraryStore, 'getSettings')
      const enabling = store.enable({ mode: 'all', folders: [] })

      await new Promise<void>(resolve => setTimeout(resolve, 0))
      expect(store.snapshot.enabled).toBe(false)
      expect(getSettingsSpy).not.toHaveBeenCalled()

      releaseSettings()
      testCtx.state.settingsGate = undefined
      await enabling
      expect(store.snapshot.enabled).toBe(true)
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    }
    finally {
      releaseSettings?.()
      testCtx.state.settingsGate = undefined
    }
  })

  it('mounts two independent IDB databases per account and clearLibraryData preserves file index store', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()

    expect(testCtx.fileIndexStores.has('115master_file_index_1001')).toBe(true)
    expect(testCtx.libraryStores.has('115master_media_library_1001')).toBe(true)

    await store.enable()

    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
    const sourceId = '115:1001' as SourceId

    const indexedBefore = await fileIndexStore.listEntriesBySource(sourceId)
    expect(indexedBefore.map(item => item.nativeId).sort()).toEqual(['200', '201'])

    await vi.waitFor(async () => {
      const counts = await libraryStore.getCounts(sourceId)
      expect(counts.matched).toBe(2)
    })

    await store.clearLibraryData()

    expect(store.snapshot.enabled).toBe(false)
    const libraryCountsAfter = await libraryStore.getCounts(sourceId)
    expect(libraryCountsAfter.totalFiles).toBe(0)
    expect((await libraryStore.listAllRecords()).length).toBe(0)

    const indexedAfter = await fileIndexStore.listEntriesBySource(sourceId)
    expect(indexedAfter.map(item => item.nativeId).sort()).toEqual(['200', '201'])
  })

  it('closes old dual IDB connections on account switch while preserving original account data', async () => {
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()

    const index1001 = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const lib1001 = testCtx.libraryStores.get('115master_media_library_1001')!
    await vi.waitFor(async () => expect((await lib1001.getCounts('115:1001' as SourceId)).matched).toBe(2))

    gallerySettings.permission.uid = '2002'
    await store.whenReady()

    expect(index1001.closeSpy).toHaveBeenCalledTimes(1)
    expect(lib1001.closeSpy).toHaveBeenCalledTimes(1)

    expect(testCtx.fileIndexStores.has('115master_file_index_2002')).toBe(true)
    expect(testCtx.libraryStores.has('115master_media_library_2002')).toBe(true)
    expect(store.snapshot.uid).toBe('2002')
    expect(store.snapshot.enabled).toBe(false)

    expect((await index1001.listEntriesBySource('115:1001' as SourceId)).length).toBe(2)
    expect((await lib1001.getCounts('115:1001' as SourceId)).matched).toBe(2)

    gallerySettings.permission.uid = '1001'
    await store.whenReady()
    expect(store.snapshot.enabled).toBe(true)
    const local = await store.getLocalRecordForFile('200')
    expect(local.record?.title).toBe('星际穿越')
  })

  it('normalizes 115 session error code=99, isolates pickCode/vdi into ext, and handles incremental delta + 24h reset', async () => {
    expect(classifyDrive115Error({ code: 99, message: '请重新登录' }).kind).toBe('auth')
    expect(classifyDrive115Error({ action: 'relogin', message: '会话过期' }).kind).toBe('auth')
    expect(classifyDrive115Error({ status: 404 }).kind).toBe('folder_unavailable')

    const nowMs = 1_800_000_000_000
    let currentTimeMs = nowMs
    const mockDrive = {
      file: {
        getFiles: vi.fn(async () => ({
          state: true,
          count: 2,
          data: [
            makeFileItem('301', '新影片.2026.mkv', '100', Math.floor(nowMs / 1000)),
            makeFileItem('300', '旧影片.2020.mkv', '100', Math.floor((nowMs - 600_000) / 1000)),
          ],
        })),
        searchFiles: vi.fn(async () => ({
          state: true,
          count: 1,
          data: [{
            fc: 1,
            fid: '302',
            cid: '100',
            pid: '100',
            n: '新影片.2026.nfo',
            pc: 'pc_302',
            s: 512,
            t: Math.floor(nowMs / 1000),
            tu: Math.floor(nowMs / 1000),
            iv: 0,
            ico: 'nfo',
          }],
        })),
        getFileInfo: vi.fn(),
      },
      video: {
        getFileDownloadUrl: vi.fn(async () => ({
          file_size: 20,
          url: { url: `${location.origin}/mock-assets/tide.nfo` },
        })),
      },
    } as unknown as Drive115

    const source = createDrive115FileSource(mockDrive, '888', { now: () => currentTimeMs })
    expect(source.sourceId).toBe('115:888')
    expect(source.capabilities).toEqual({
      incrementalDelta: true,
      recursiveListing: true,
      stableNativeId: true,
    })

    const controller = new AbortController()
    const videoPage = await source.listEntries({
      rootNativeId: '0',
      recursive: true,
      kinds: ['video', 'nfo'],
      signal: controller.signal,
    })
    expect(videoPage.items).toHaveLength(2)
    expect(videoPage.items[0]!.ext).toEqual({
      pickCode: 'pc_301',
      durationSec: 5400,
      vdi: 5,
      ptimeMs: nowMs,
    })
    expect(videoPage.nextCursor).toBe('nfo:0')

    const nfoPage = await source.listEntries({
      rootNativeId: '0',
      recursive: true,
      cursor: videoPage.nextCursor,
      kinds: ['video', 'nfo'],
      signal: controller.signal,
    })
    expect(nfoPage.items).toHaveLength(1)
    expect(nfoPage.items[0]!.kind).toBe('nfo')

    const cursor = encodeDrive115DeltaCursor(nowMs - 10_000, nowMs)
    const delta = await source.listDelta!({
      cursor,
      scopeId: 'all',
      rootNativeId: '0',
      signal: controller.signal,
    })
    expect(delta.resetRequired).toBeUndefined()
    expect(delta.hasMore).toBe(false)
    expect(delta.events.map(e => e.nativeId)).toEqual(['301'])

    currentTimeMs = nowMs + 25 * 60 * 60 * 1000
    const expiredDelta = await source.listDelta!({
      cursor,
      scopeId: 'all',
      rootNativeId: '0',
      signal: controller.signal,
    })
    expect(expiredDelta.resetRequired).toBe(true)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Uint8Array([60, 109, 111, 118, 105, 101, 62]), {
        status: 200,
        headers: { 'content-length': '7' },
      }),
    )
    const capabilities = createDrive115Capabilities(mockDrive)
    const bytes = await capabilities.sidecar!.readBytes({
      uid: '115:888::302' as any,
      sourceId: '115:888' as SourceId,
      nativeId: '302',
      parentNativeId: '100',
      name: '新影片.2026.nfo',
      kind: 'nfo',
      sizeBytes: 20,
      modifiedAtMs: nowMs,
      ext: { pickCode: 'pc_302' },
      scanEpoch: 1,
    }, 1024, controller.signal)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(bytes?.byteLength).toBe(7)
    fetchSpy.mockRestore()
  })

  it('aligns listDelta watermark with user_ptime (raw.t), skips zero timestamps across pages, and dedupes multi-level ancestor folders', async () => {
    const nowMs = 1_800_000_000_000
    const watermarkMs = nowMs - 120_000
    const page1 = [
      { ...makeFileItem('401', '最新影片.2026.mkv', '100', Math.floor(nowMs / 1000)), tu: Math.floor((watermarkMs - 500_000) / 1000) },
      { ...makeFileItem('402', '页末零时间戳.2026.mkv', '100', 0), tu: Math.floor(nowMs / 1000) },
    ]
    const page2 = [
      { ...makeFileItem('403', '第二页新片.2026.mkv', '100', Math.floor((nowMs - 30_000) / 1000)), tu: Math.floor((nowMs - 30_000) / 1000) },
      { ...makeFileItem('404', '旧文件改名.2019.mkv', '100', Math.floor((watermarkMs - 300_000) / 1000)), tu: Math.floor(nowMs / 1000) },
    ]
    const mockDrive = {
      file: {
        getFiles: vi.fn(async (params: { offset?: number }) => {
          const offset = params.offset ?? 0
          return {
            state: true,
            count: 4,
            data: offset === 0 ? page1 : page2,
          }
        }),
        searchFiles: vi.fn(async () => ({ state: true, count: 0, data: [] })),
        getFileInfo: vi.fn(async ({ cid }: { cid: string }) => {
          if (cid === 'gp') {
            return {
              state: true,
              data: { file_id: 'gp', file_name: '电影总库', parent_id: '0', availability_state: 0, file_category: 0, paths: [{ file_id: 0, file_name: '根目录' }] },
            }
          }
          if (cid === 'grandchild') {
            return {
              state: true,
              data: {
                file_id: 'grandchild',
                file_name: '科幻4K',
                parent_id: 'parent',
                availability_state: 0,
                file_category: 0,
                paths: [
                  { file_id: 0, file_name: '根目录' },
                  { file_id: 'gp', file_name: '电影总库' },
                  { file_id: 'parent', file_name: '科幻' },
                ],
              },
            }
          }
          return {
            state: true,
            data: { file_id: cid, file_name: `Folder-${cid}`, parent_id: '0', availability_state: 0, file_category: 0, paths: [] },
          }
        }),
      },
      video: { getFileDownloadUrl: vi.fn() },
    } as unknown as Drive115

    const source = createDrive115FileSource(mockDrive, '999', { now: () => nowMs })
    const cursor = encodeDrive115DeltaCursor(watermarkMs, nowMs)
    const first = await source.listDelta!({
      cursor,
      scopeId: 'all',
      rootNativeId: '0',
      signal: new AbortController().signal,
    })
    expect(first.events.map(e => e.nativeId)).toEqual(['401'])
    expect(first.hasMore).toBe(true)

    const second = await source.listDelta!({
      cursor: first.nextCursor,
      scopeId: 'all',
      rootNativeId: '0',
      signal: new AbortController().signal,
    })
    expect(second.events.map(e => e.nativeId)).toEqual(['403'])
    expect(second.hasMore).toBe(false)

    const validated = await source.validateAndDedupeFolders({
      mode: 'folders',
      folders: [
        { cid: 'grandchild', name: '科幻4K' },
        { cid: 'gp', name: '电影总库' },
      ],
    }, new AbortController().signal)
    expect(validated).toEqual(['gp'])
  })

  it('wakes accountWaiters on logout, resets totalKnown on cleared, and filters notifyOfflineCompleted by folder scope', async () => {
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const { drive115 } = await import('@/utils/drive115Instance')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()

    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.totalKnown).toBe(true)

    await store.updateScope({ mode: 'folders', folders: [{ cid: '100', name: '电影' }] })
    const getFilesSpy = vi.mocked(drive115.file.getFiles)
    getFilesSpy.mockClear()
    const ignored = await store.notifyOfflineCompleted({ dirId: '999' })
    expect(ignored).toBe(0)
    expect(getFilesSpy).not.toHaveBeenCalled()

    await store.notifyOfflineCompleted({ dirId: '100' })
    expect(getFilesSpy).toHaveBeenCalled()

    await store.clearLibraryData()
    expect(store.snapshot.totalKnown).toBe(false)
    expect(store.recentMatched).toEqual([])

    gallerySettings.permission.uid = undefined
    await expect(store.whenReady()).resolves.toBeUndefined()
    expect(store.snapshot.uid).toBe('')
  })

  it('debounces burst BroadcastChannel updates and resets totalKnown + recentMatched on remote cleared broadcast', async () => {
    const channelListeners = new Map<string, Set<(event: { data: unknown }) => void>>()
    class FakeBroadcastChannel {
      name: string
      constructor(name: string) {
        this.name = name
        if (!channelListeners.has(name))
          channelListeners.set(name, new Set())
      }

      addEventListener(type: string, listener: (event: { data: unknown }) => void) {
        if (type === 'message')
          channelListeners.get(this.name)?.add(listener)
      }

      removeEventListener(type: string, listener: (event: { data: unknown }) => void) {
        if (type === 'message')
          channelListeners.get(this.name)?.delete(listener)
      }

      postMessage(data: unknown) {
        for (const listener of channelListeners.get(this.name) ?? [])
          listener({ data })
      }

      close() {}
    }

    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.snapshot.totalKnown).toBe(true)

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const getCountsSpy = vi.spyOn(libraryStore, 'getCounts')
      getCountsSpy.mockClear()

      vi.useFakeTimers()
      const remoteChannel = new FakeBroadcastChannel('115master-media-library-1001')
      for (let i = 0; i < 5; i++) {
        remoteChannel.postMessage({
          uid: '1001',
          senderId: 'remote-tab',
          type: 'record-updated',
          fileUid: '115:1001::200',
        })
      }
      expect(getCountsSpy).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(130)
      expect(getCountsSpy).toHaveBeenCalledTimes(1)

      await libraryStore.resetDerivedState({ keepManualOverrides: false })
      remoteChannel.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'cleared' })
      expect(store.recentMatched).toEqual([])
      await vi.advanceTimersByTimeAsync(130)
      expect(store.snapshot.counts.totalFiles).toBe(0)
      expect(store.snapshot.totalKnown).toBe(false)
      expect(store.recentMatched).toEqual([])

      remoteChannel.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'policy-updated' })
      await vi.advanceTimersByTimeAsync(130)
      expect(store.snapshot.totalKnown).toBe(false)
    }
    finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('preserves stored folder scope when another tab broadcasts cleared', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      const scope = { mode: 'folders' as const, folders: [{ cid: '100', name: '电影' }] }
      await store.updateScope(scope)
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.snapshot.totalKnown).toBe(true)

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const settings = await libraryStore.getSettings()
      if (settings)
        await libraryStore.saveSettings({ ...settings, enabled: false })
      await libraryStore.resetDerivedState({ keepManualOverrides: false })
      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      vi.useFakeTimers()
      try {
        remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'cleared' })
        await vi.advanceTimersByTimeAsync(140)
        for (let i = 0; i < 40; i += 1)
          await Promise.resolve()

        expect(store.snapshot.counts.totalFiles).toBe(0)
        expect(store.snapshot.totalKnown).toBe(false)
        expect(store.snapshot.scope).toEqual(scope)
        expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(scope)
      }
      finally {
        vi.useRealTimers()
      }
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('resolves pending whenReady callers and closes the panel when the account logs out during init', async () => {
    let releaseSettings!: () => void
    testCtx.state.settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    const ready = store.whenReady()
    let readyResolved = false
    void ready.then(() => {
      readyResolved = true
    })
    store.openPanel('pick')

    gallerySettings.permission.uid = undefined
    await vi.waitFor(() => expect(readyResolved).toBe(true))
    expect(store.panelOpen).toBe(false)
    expect(store.panelView).toBe('home')
    releaseSettings()
    await ready
    expect(store.snapshot.uid).toBe('')
  })

  it('ignores stale recentMatched responses when a newer panel refresh resolves first', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
    const resolvers: Array<(items: RecentMatchedItem[]) => void> = []
    const getRecentSpy = vi.spyOn(libraryStore, 'getRecentMatched').mockImplementation(() =>
      new Promise<RecentMatchedItem[]>((resolve) => {
        resolvers.push(resolve)
      }),
    )
    try {
      vi.useFakeTimers()
      store.openPanel('home')
      await vi.advanceTimersByTimeAsync(130)
      expect(resolvers).toHaveLength(1)

      store.setPanelView('home')
      await vi.advanceTimersByTimeAsync(130)
      expect(resolvers).toHaveLength(2)

      const newer = [{ mediaKey: 'k-new', title: '新片' }] as unknown as RecentMatchedItem[]
      const older = [{ mediaKey: 'k-old', title: '旧片' }] as unknown as RecentMatchedItem[]
      resolvers[1]!(newer)
      for (let i = 0; i < 5; i += 1)
        await Promise.resolve()
      expect(store.recentMatched).toEqual(newer)

      resolvers[0]!(older)
      for (let i = 0; i < 5; i += 1)
        await Promise.resolve()
      expect(store.recentMatched).toEqual(newer)
    }
    finally {
      getRecentSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('serializes follower broadcast refreshes so a late stale snapshot cannot overwrite a remote clear', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.snapshot.totalKnown).toBe(true)

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const staleCounts = await libraryStore.getCounts()
      const clearedCounts: LibraryCounts = {
        ...staleCounts,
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
      }
      let resolveFirst!: (counts: LibraryCounts) => void
      let countCalls = 0
      const getCountsSpy = vi.spyOn(libraryStore, 'getCounts').mockImplementation(() => {
        countCalls += 1
        if (countCalls === 1) {
          return new Promise<LibraryCounts>((resolve) => {
            resolveFirst = resolve
          })
        }
        return Promise.resolve(clearedCounts)
      })
      vi.useFakeTimers()
      try {
        const remote = new FakeBroadcastChannel('115master-media-library-1001')
        remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'state-changed' })
        await vi.advanceTimersByTimeAsync(130)
        expect(countCalls).toBe(1)

        remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'cleared' })
        await vi.advanceTimersByTimeAsync(130)
        for (let i = 0; i < 80; i += 1)
          await Promise.resolve()

        resolveFirst(staleCounts)
        for (let i = 0; i < 80; i += 1)
          await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)

        expect(store.snapshot.counts.totalFiles).toBe(0)
        expect(store.snapshot.counts.matched).toBe(0)
        expect(store.snapshot.totalKnown).toBe(false)
        expect(store.recentMatched).toEqual([])
      }
      finally {
        getCountsSpy.mockRestore()
        vi.useRealTimers()
      }
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('broadcasts stored scope changes even when the library is disabled so other tabs converge', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      const seen: unknown[] = []
      remote.addEventListener('message', (event) => {
        seen.push(event.data)
      })

      await store.updateScope({ mode: 'folders', folders: [{ cid: '100', name: '电影' }] })
      expect(seen).toContainEqual(expect.objectContaining({ type: 'state-changed' }))
      expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual({
        mode: 'folders',
        folders: [{ cid: '100', name: '电影' }],
      })
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('preserves selected folder scope across clear and re-enables only that folder', async () => {
    testCtx.mockDriveFiles.clear()
    testCtx.mockDriveFiles.set('1001:0', [makeFileItem('root-1', '根目录影片.2024.mkv', '0')])
    testCtx.mockDriveFiles.set('1001:100', [
      makeFileItem('200', '星际穿越.2014.4K.mkv', '100'),
      makeFileItem('201', '沙丘2.2024.1080P.mkv', '100'),
    ])
    const { drive115 } = await import('@/utils/drive115Instance')
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    const scope = { mode: 'folders' as const, folders: [{ cid: '100', name: '电影' }] }
    await store.updateScope(scope)
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.counts.totalFiles).toBe(2)

    await store.clearLibraryData()
    expect(store.snapshot.enabled).toBe(false)
    expect(store.snapshot.totalKnown).toBe(false)
    expect(store.snapshot.counts.totalFiles).toBe(0)
    expect(store.snapshot.scope).toEqual(scope)
    expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(scope)

    const getFilesSpy = vi.mocked(drive115.file.getFiles)
    getFilesSpy.mockClear()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.counts.totalFiles).toBe(2)
    expect(store.snapshot.scope).toEqual(scope)
    const requestedCids = getFilesSpy.mock.calls.map(([params]) => params.cid ?? '0')
    expect(requestedCids).toContain('100')
    expect(requestedCids).not.toContain('0')
  })

  it('broadcasts enabled state before the initial index sync settles', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    let releaseFiles!: () => void
    testCtx.state.filesGate = new Promise<void>((resolve) => {
      releaseFiles = resolve
    })
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      const seen: unknown[] = []
      remote.addEventListener('message', (event) => {
        seen.push(event.data)
      })

      const enabling = store.enable()
      await vi.waitFor(() => {
        expect(seen).toContainEqual(expect.objectContaining({ type: 'state-changed', syncing: true }))
      }, { timeout: 500 })
      expect(store.snapshot.enabled).toBe(true)
      expect(store.snapshot.syncing).toBe(true)

      window.dispatchEvent(new Event('pagehide'))
      expect(seen).toContainEqual(expect.objectContaining({ type: 'state-changed', syncing: false }))

      releaseFiles()
      await enabling
      expect(seen).toContainEqual(expect.objectContaining({ type: 'state-changed', syncing: false }))
    }
    finally {
      releaseFiles()
      testCtx.state.filesGate = undefined
      vi.unstubAllGlobals()
    }
  })

  it('reflects another tab sync as building until it finishes instead of faking idle', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.snapshot.syncing).toBe(false)
      expect(store.displayState).toBe('ready')

      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'state-changed', syncing: true })
      await vi.waitFor(() => expect(store.snapshot.syncing).toBe(true))
      expect(store.displayState).toBe('building')

      remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'state-changed', syncing: false })
      await vi.waitFor(() => expect(store.snapshot.syncing).toBe(false))
      expect(store.displayState).toBe('ready')
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('aggregates retrying counts from another tab broadcast and converges back to ready', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.displayState).toBe('ready')

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const sourceId = '115:1001' as SourceId
      const bindings = await libraryStore.listBindingsBySource(sourceId)
      expect(bindings).toHaveLength(2)
      const original = bindings[0]!
      const retryingBinding = {
        ...original,
        status: 'failed' as const,
        mediaKey: undefined,
        matchedSource: undefined,
        failureReason: '网络超时',
        retryCount: 1,
        retryNotBeforeMs: Date.now() + 60_000,
        updatedAtMs: Date.now(),
      }
      await libraryStore.upsertBindings([retryingBinding])

      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'record-updated', fileUid: original.fileUid })
      await vi.waitFor(() => expect(store.snapshot.counts.retrying).toBe(1))
      expect(store.snapshot.counts.failed).toBe(1)
      expect(store.displayState).toBe('retrying')

      await libraryStore.upsertBindings([original])
      remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'record-updated', fileUid: original.fileUid })
      await vi.waitFor(() => expect(store.snapshot.counts.retrying).toBe(0))
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(store.displayState).toBe('ready')

      await store.disable()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('waits for an in-flight engine sync before clearing so stale writes cannot repopulate the library', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
    const sourceId = '115:1001' as SourceId

    let releaseCursor!: () => void
    let cursorBlocked = false
    let markCursorStarted!: () => void
    const cursorStarted = new Promise<void>((resolve) => {
      markCursorStarted = resolve
    })
    const origGetCursor = libraryStore.getCursor.bind(libraryStore)
    const getCursorSpy = vi.spyOn(libraryStore, 'getCursor').mockImplementation(async (sid) => {
      if (!cursorBlocked) {
        cursorBlocked = true
        markCursorStarted()
        await new Promise<void>((resolve) => {
          releaseCursor = resolve
        })
      }
      return origGetCursor(sid)
    })
    try {
      const notify = store.notifyOfflineCompleted({ dirId: '100' })
      await cursorStarted
      const clear = store.clearLibraryData()
      for (let i = 0; i < 120; i += 1)
        await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 0))
      releaseCursor()
      await Promise.all([notify, clear])

      expect((await libraryStore.getCounts(sourceId)).totalFiles).toBe(0)
      expect(await libraryStore.listAllBindings()).toEqual([])
    }
    finally {
      getCursorSpy.mockRestore()
    }
  })

  it('keeps scan progress separate from matching progress and freezes the denominator after full reconcile', async () => {
    const files = Array.from({ length: 8 }, (_, index) =>
      makeFileItem(`${210 + index}`, `影片${index + 1}.2024.mkv`, '100'))
    testCtx.mockDriveFiles.set('1001', files)
    let releaseFiles!: () => void
    testCtx.state.filesGate = new Promise<void>((resolve) => {
      releaseFiles = resolve
    })
    const { useMediaLibraryStore, filesItemToIndexedEntry } = await import('@/mediaLibrary')
    const store = useMediaLibraryStore()
    await store.whenReady()
    const seenSnapshots: Array<{ indexPhase: string, totalKnown: boolean, discoveredVideos?: number, progressTotal?: number, percent?: number }> = []
    const stopSubscribe = store.$subscribe(() => {
      seenSnapshots.push({
        indexPhase: store.snapshot.indexPhase,
        totalKnown: store.snapshot.totalKnown,
        discoveredVideos: store.snapshot.scanProgress?.discoveredVideos,
        progressTotal: store.snapshot.progressTotal,
        percent: store.percent,
      })
    }, { flush: 'sync' })
    try {
      const enabling = store.enable()
      await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('scanning_full'))
      expect(store.snapshot.enabled).toBe(true)
      expect(store.snapshot.totalKnown).toBe(false)
      expect(store.percent).toBeUndefined()
      expect(store.snapshot.scanProgress?.discoveredVideos).toBe(0)

      const sourceId = store.getCurrentSourceId()!
      const foregroundEntries = files.slice(0, 5).map(item =>
        filesItemToIndexedEntry(item as unknown as Share.Entity.FilesItem, sourceId))
      const foregroundResults = await Promise.all(foregroundEntries.map(entry => store.requestForeground(entry, 0)))
      expect(foregroundResults.every(result => result?.hit === 'scraped')).toBe(true)

      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(5))
      expect(store.snapshot.totalKnown).toBe(false)
      expect(store.snapshot.progressTotal).toBeUndefined()
      expect(store.percent).toBeUndefined()

      releaseFiles()
      await enabling
      expect(store.snapshot.indexPhase).toBe('idle')
      expect(store.snapshot.totalKnown).toBe(true)
      expect(store.snapshot.progressTotal).toBe(8)
      expect(seenSnapshots.some(snapshot =>
        snapshot.indexPhase === 'scanning_full'
        && snapshot.totalKnown === false
        && snapshot.discoveredVideos === 8,
      )).toBe(true)

      const extraEntry = filesItemToIndexedEntry(
        makeFileItem('299', '新片.2025.mkv', '100') as unknown as Share.Entity.FilesItem,
        sourceId,
      )
      const extraResult = await store.requestForeground(extraEntry, 0)
      expect(extraResult?.hit).toBe('scraped')
      await vi.waitFor(() => expect(store.snapshot.counts.presentFiles).toBe(9))
      expect(store.snapshot.progressTotal).toBe(8)
    }
    finally {
      stopSubscribe()
      releaseFiles()
      testCtx.state.filesGate = undefined
    }
  })

  it('cancels and waits for in-flight foreground scrapes before clearing so late results cannot write back', async () => {
    let releaseScrape!: () => void
    testCtx.state.scrapeGate = new Promise<void>((resolve) => {
      releaseScrape = resolve
    })
    const { useMediaLibraryStore, filesItemToIndexedEntry } = await import('@/mediaLibrary')
    const store = useMediaLibraryStore()
    await store.whenReady()
    try {
      await store.enable()
      expect(store.snapshot.totalKnown).toBe(true)
      await vi.waitFor(() => expect(testCtx.state.scrapeCalls).toBeGreaterThanOrEqual(1))

      const sourceId = store.getCurrentSourceId()!
      /** 用不在后台扫描列表里的独立条目，避免与后台抓取同文件单飞合并而在门控释放前误判未发起前景抓取。 */
      const entry = filesItemToIndexedEntry(
        makeFileItem('299', '前景请求.2025.mkv', '100') as unknown as Share.Entity.FilesItem,
        sourceId,
      )
      const foregroundCallsBefore = testCtx.state.scrapeCalls
      const foreground = store.requestForeground(entry, 0)
      await vi.waitFor(() => expect(testCtx.state.scrapeCalls).toBeGreaterThan(foregroundCallsBefore))

      let clearDone = false
      const clearing = store.clearLibraryData().then(() => {
        clearDone = true
      })
      for (let i = 0; i < 20; i += 1)
        await Promise.resolve()
      expect(clearDone).toBe(false)

      releaseScrape()
      await clearing
      const foregroundResult = await foreground
      expect(foregroundResult?.hit).toBe('failed')

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      expect(await libraryStore.listAllBindings()).toEqual([])
      expect(await libraryStore.listAllRecords()).toEqual([])
      expect(store.snapshot.enabled).toBe(false)
      expect(store.snapshot.totalKnown).toBe(false)
      expect(store.percent).toBeUndefined()

      await new Promise(resolve => setTimeout(resolve, 0))
      expect(await libraryStore.listAllBindings()).toEqual([])
      expect(await libraryStore.listAllRecords()).toEqual([])
    }
    finally {
      releaseScrape()
      testCtx.state.scrapeGate = undefined
    }
  })

  it('persists folder hierarchy during scan so nested local files resolve in current scope offline', async () => {
    testCtx.mockDriveFiles.set('1001', [
      makeFileItem('260', '星际远航.2024.1080P.mkv', '107', 1794873600),
    ])
    const { drive115 } = await import('@/utils/drive115Instance')
    vi.mocked(drive115.file.getFileInfo).mockImplementationOnce(async ({ cid }: { cid: string }) => ({
      state: true,
      code: 0,
      message: '',
      data: {
        file_id: cid,
        file_name: '拍摄素材',
        parent_id: '103',
        availability_state: 0,
        file_category: 0,
        paths: [
          { file_id: '0', file_name: '全部文件' },
          { file_id: '100', file_name: '视频与字幕' },
          { file_id: '103', file_name: '多格式样例' },
        ],
      },
    }))
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('idle'))
    expect(folderParentsFor('115:1001')).toMatchObject({ 103: '100', 107: '103' })

    const local = await store.loadLocalSearchSnapshot()
    expect(local.entries.some(entry => entry.fid === '260' && entry.parentId === '107')).toBe(true)
    const { buildSearchResults } = await import('@/components/GlobalSearch/searchModel')
    const scoped = buildSearchResults({
      query: '星际',
      scope: {
        mode: 'current',
        folder: {
          cid: '100',
          name: '视频与字幕',
          path: '全部文件 / 视频与字幕',
          fsPath: '/视频与字幕',
        },
      },
      local,
      folderParents: folderParentsFor('115:1001'),
      remotePhase: 'error',
    })
    expect(scoped.films.map(item => item.film.title)).toEqual(['星际远航'])
    expect(scoped.files).toEqual([])
    clearFolderHierarchy()
  })

  it('rotates folder hierarchy calibration across more than 16 parent folders', async () => {
    const parentIds = Array.from({ length: 17 }, (_, index) => String(601 + index))
    testCtx.mockDriveFiles.set('1001', parentIds.map((cid, index) =>
      makeFileItem(String(900 + index), `示例影片-${index}.mp4`, cid, 1794873600 + index),
    ))
    const { drive115 } = await import('@/utils/drive115Instance')
    const getFileInfo = vi.mocked(drive115.file.getFileInfo)
    getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => ({
      state: true,
      code: 0,
      message: '',
      data: {
        file_id: cid,
        file_name: `目录-${cid}`,
        parent_id: '0',
        availability_state: 0,
        file_category: 0,
        paths: [],
      },
    }))
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('idle'))

    /** 等启用阶段所有自动同步收尾后，用虚拟时钟从空层级开始验证有界校准与轮转顺序。 */
    clearFolderHierarchy()
    getFileInfo.mockClear()
    vi.useFakeTimers()
    try {
      const first = store.triggerIncrementalSync({ force: true })
      await vi.advanceTimersByTimeAsync(10_000)
      await first
      expect(getFileInfo).toHaveBeenCalledTimes(16)
      expect(Object.keys(folderParentsFor('115:1001'))).toHaveLength(16)

      getFileInfo.mockClear()
      const second = store.triggerIncrementalSync({ force: true })
      await vi.advanceTimersByTimeAsync(10_000)
      await second
      expect(getFileInfo).toHaveBeenCalledTimes(1)
      expect(Object.keys(folderParentsFor('115:1001'))).toHaveLength(17)

      getFileInfo.mockClear()
      vi.setSystemTime(Date.now() + FOLDER_HIERARCHY_REVALIDATE_MS + 1_000)
      const third = store.triggerIncrementalSync({ force: true })
      await vi.advanceTimersByTimeAsync(10_000)
      await third
      /** 过期后按最久未校验优先轮转，本轮仍只校准 16 个，最近刚校准过的目录不被重复占用名额。 */
      expect(getFileInfo).toHaveBeenCalledTimes(16)
      expect(Object.keys(folderParentsFor('115:1001'))).toHaveLength(17)
    }
    finally {
      vi.useRealTimers()
    }
    clearFolderHierarchy()
  })

  it('calibrates folder hierarchy after a delta sync falls back to full scan', async () => {
    testCtx.mockDriveFiles.set('1001', [
      makeFileItem('260', '星际远航.2024.1080P.mkv', '107', 1794873600),
    ])
    const { drive115 } = await import('@/utils/drive115Instance')
    const getFileInfo = vi.mocked(drive115.file.getFileInfo)
    getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => ({
      state: true,
      code: 0,
      message: '',
      data: {
        file_id: cid,
        file_name: cid === '107' ? '拍摄素材' : '多格式样例',
        parent_id: cid === '107' ? '103' : '0',
        availability_state: 0,
        file_category: 0,
        paths: cid === '107'
          ? [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '100', file_name: '视频与字幕' },
              { file_id: '103', file_name: '多格式样例' },
            ]
          : [{ file_id: '0', file_name: '全部文件' }],
      },
    }))
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('idle'))
    expect(folderParentsFor('115:1001')).toMatchObject({ 103: '100', 107: '103' })

    clearFolderHierarchy()
    expect(folderParentsFor('115:1001')).toEqual({})
    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const storedScopes = await fileIndexStore.listScopeStates('115:1001' as SourceId)
    expect(storedScopes.length).toBeGreaterThan(0)
    for (const state of storedScopes) {
      const { deltaCursor: _removedCursor, ...withoutCursor } = state
      await fileIndexStore.saveScopeState(withoutCursor)
    }
    getFileInfo.mockClear()

    /** 缺少增量游标时 syncDelta 会回退全量，回退后仍需补做目录层级校准。 */
    await store.triggerIncrementalSync()
    await vi.waitFor(() => expect(folderParentsFor('115:1001')).toMatchObject({ 103: '100', 107: '103' }))
    expect(getFileInfo).toHaveBeenCalled()
    clearFolderHierarchy()
  })

  it('clears folder hierarchy of the previous account when permission uid changes', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    const { useGallerySettings } = await import('@/gallery/preferences')
    const gallerySettings = useGallerySettings()
    rememberFolderEdges('115:1001', [['103', '100'], ['107', '103']])
    rememberFolderEdges('115:2002', [['103', '100']])
    expect(folderParentsFor('115:1001')).toMatchObject({ 103: '100', 107: '103' })
    gallerySettings.permission.uid = '2002'
    await vi.waitFor(() => expect(folderParentsFor('115:1001')).toEqual({}))
    expect(folderParentsFor('115:2002')).toMatchObject({ 103: '100' })
    clearFolderHierarchy()
  })

  it('restores totalKnown after reload and keeps pause/resume during incremental sync delta-only', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.totalKnown).toBe(true)

    const sourceId = '115:1001' as SourceId
    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const persistedStates = await fileIndexStore.listScopeStates(sourceId)
    expect(persistedStates.some(state => Boolean(state.deltaCursor))).toBe(true)

    store.$dispose()
    setActivePinia(createPinia())
    const remounted = useMediaLibraryStore()
    testCtx.state.syncScopesCalls = 0
    testCtx.state.syncDeltaCalls = 0
    let releaseFiles!: () => void
    testCtx.state.filesGate = new Promise<void>((resolve) => {
      releaseFiles = resolve
    })
    try {
      await remounted.whenReady()
      expect(remounted.snapshot.totalKnown).toBe(true)
      expect(remounted.snapshot.progressTotal).toBe(2)

      await vi.waitFor(() => expect(remounted.snapshot.indexPhase).toBe('syncing_incremental'))
      expect(testCtx.state.syncDeltaCalls).toBe(1)
      expect(testCtx.state.syncScopesCalls).toBe(0)

      await remounted.pauseBackground()
      expect(remounted.snapshot.backgroundPaused).toBe(true)
      await remounted.resumeBackground()
      expect(remounted.snapshot.backgroundPaused).toBe(false)
      expect(remounted.snapshot.indexPhase).toBe('syncing_incremental')
      expect(testCtx.state.syncDeltaCalls).toBe(1)
      expect(testCtx.state.syncScopesCalls).toBe(0)

      releaseFiles()
      await vi.waitFor(() => expect(remounted.snapshot.indexPhase).toBe('idle'))
      expect(remounted.snapshot.totalKnown).toBe(true)
      expect(remounted.snapshot.progressTotal).toBe(2)
      expect(testCtx.state.syncDeltaCalls).toBe(1)
      expect(testCtx.state.syncScopesCalls).toBe(0)
    }
    finally {
      releaseFiles()
      testCtx.state.filesGate = undefined
    }
  })

  it('retries a failed incremental sync with delta instead of escalating to full scan', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.totalKnown).toBe(true)

    store.$dispose()
    setActivePinia(createPinia())
    const remounted = useMediaLibraryStore()
    testCtx.state.syncScopesCalls = 0
    testCtx.state.syncDeltaCalls = 0
    testCtx.state.driveErrors.push(new Drive115SourceError(
      'network',
      '网盘请求被拦截 (405)',
      undefined,
      undefined,
      { retryable: false, rateLimited: true, code: 405 },
    ))

    await remounted.whenReady()
    await vi.waitFor(() => expect(remounted.snapshot.indexPhase).toBe('error'))
    expect(remounted.snapshot.totalKnown).toBe(true)
    expect(remounted.displayState).toBe('error')
    expect(testCtx.state.driveErrors).toEqual([])
    expect(testCtx.state.syncDeltaCalls).toBe(1)
    expect(testCtx.state.syncScopesCalls).toBe(0)

    await remounted.resumeBackground()
    await vi.waitFor(() => expect(remounted.snapshot.indexPhase).toBe('idle'))
    expect(remounted.snapshot.totalKnown).toBe(true)
    expect(remounted.snapshot.counts.matched).toBe(2)
    expect(testCtx.state.syncDeltaCalls).toBe(2)
    expect(testCtx.state.syncScopesCalls).toBe(0)
  })

  it('restores totalKnown on follower refresh and resumes without full scan', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      testCtx.state.syncScopesCalls = 0
      testCtx.state.syncDeltaCalls = 0

      vi.useFakeTimers()
      try {
        const remote = new FakeBroadcastChannel('115master-media-library-1001')
        remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'cleared' })
        await vi.advanceTimersByTimeAsync(130)
        expect(store.snapshot.counts.totalFiles).toBe(2)
        expect(store.snapshot.totalKnown).toBe(false)

        remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'record-updated', fileUid: '115:1001::200' })
        await vi.advanceTimersByTimeAsync(130)
        expect(store.snapshot.totalKnown).toBe(true)
        expect(store.snapshot.progressTotal).toBe(2)
      }
      finally {
        vi.useRealTimers()
      }

      await store.resumeBackground()
      expect(testCtx.state.syncScopesCalls).toBe(0)
      expect(testCtx.state.syncDeltaCalls).toBe(0)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('merges concurrent local search loads into one full-index query and reuses the cache', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const originalQuery = fileIndexStore.queryEntries.bind(fileIndexStore)
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const querySpy = vi.spyOn(fileIndexStore, 'queryEntries').mockImplementation(async (query) => {
      await pending
      return originalQuery(query)
    })

    const first = store.loadLocalSearchSnapshot()
    const second = store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(1)
    expect(querySpy.mock.calls[0]![0]).toMatchObject({ kinds: ['video', 'nfo', 'directory'] })
    const third = store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(1)

    release()
    const [firstResult, secondResult, thirdResult] = await Promise.all([first, second, third])
    expect(firstResult).toBe(secondResult)
    expect(secondResult).toBe(thirdResult)
    expect(firstResult.films).toHaveLength(2)
    expect(firstResult.entries.map(entry => entry.fid).sort()).toEqual(['200', '201'])

    const cached = await store.loadLocalSearchSnapshot()
    expect(cached).toBe(firstResult)
    expect(querySpy).toHaveBeenCalledTimes(1)
    querySpy.mockRestore()
  })

  it('marks the local search cache dirty while scanning and refreshes once after the scan ends', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    let releaseFiles!: () => void
    testCtx.state.filesGate = new Promise<void>((resolve) => {
      releaseFiles = resolve
    })
    try {
      const enabling = store.enable()
      await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('scanning_full'))

      const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
      const originalQuery = fileIndexStore.queryEntries.bind(fileIndexStore)
      const querySpy = vi.spyOn(fileIndexStore, 'queryEntries').mockImplementation(query => originalQuery(query))
      const updates: Array<{ films: number, entries: number }> = []
      const unsubscribe = store.subscribeLocalSearchSnapshot((snapshot) => {
        updates.push({ films: snapshot.films.length, entries: snapshot.entries.length })
      })

      const duringScan = await store.loadLocalSearchSnapshot()
      expect(querySpy).toHaveBeenCalledTimes(1)
      const secondDuringScan = await store.loadLocalSearchSnapshot()
      const thirdDuringScan = await store.loadLocalSearchSnapshot()
      expect(querySpy).toHaveBeenCalledTimes(1)
      expect(secondDuringScan).toBe(duringScan)
      expect(thirdDuringScan).toBe(duringScan)

      releaseFiles()
      await enabling
      await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('idle'))
      await vi.waitFor(() => expect(querySpy).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(updates.some(update => update.films === 2 && update.entries === 2)).toBe(true))

      const fresh = await store.loadLocalSearchSnapshot()
      expect(querySpy).toHaveBeenCalledTimes(2)
      expect(fresh.films).toHaveLength(2)
      expect(fresh.entries).toHaveLength(2)
      expect(updates[updates.length - 1]).toEqual({ films: 2, entries: 2 })
      unsubscribe()
      querySpy.mockRestore()
    }
    finally {
      releaseFiles()
      testCtx.state.filesGate = undefined
    }
  })

  it('starts a fresh local search when an old in-flight load is invalidated by a key change', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const originalQuery = fileIndexStore.queryEntries.bind(fileIndexStore)
    let releaseOld!: () => void
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve
    })
    let calls = 0
    const querySpy = vi.spyOn(fileIndexStore, 'queryEntries').mockImplementation(async (query) => {
      calls += 1
      if (calls === 1)
        await oldGate
      return originalQuery(query)
    })

    const stale = store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(1)
    await store.updateScope(store.snapshot.scope)
    const fresh = store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(2)
    const freshResult = await fresh
    expect(freshResult.films).toHaveLength(2)
    expect(freshResult.entries).toHaveLength(2)

    releaseOld()
    const staleResult = await stale
    expect(staleResult.films).toEqual([])
    expect(staleResult.entries).toEqual([])
    querySpy.mockRestore()
  })

  it('discards an in-flight local search result after cache invalidation', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

    const fileIndexStore = testCtx.fileIndexStores.get('115master_file_index_1001')!
    const originalQuery = fileIndexStore.queryEntries.bind(fileIndexStore)
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const querySpy = vi.spyOn(fileIndexStore, 'queryEntries').mockImplementation(async (query) => {
      await pending
      return originalQuery(query)
    })

    const stale = store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(1)
    await store.updateScope(store.snapshot.scope)
    release()
    const staleResult = await stale
    expect(staleResult.films).toEqual([])
    expect(staleResult.entries).toEqual([])

    const fresh = await store.loadLocalSearchSnapshot()
    expect(querySpy).toHaveBeenCalledTimes(2)
    expect(fresh.films).toHaveLength(2)
    querySpy.mockRestore()
  })
})
