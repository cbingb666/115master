// @vitest-environment jsdom
import type { Drive115, Share } from '@115master/drive115'
import type { FileIndexStore, SourceId } from '@115master/file-index'
import type { LibraryCounts, MediaLibraryStore } from '@115master/media-library'
import type { ScrapeInput, ScraperEngine } from '@115master/movie-source'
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

const testCtx = vi.hoisted(() => {
  const fileIndexStores = new Map<string, FileIndexStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const libraryStores = new Map<string, MediaLibraryStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const mockDriveFiles = new Map<string, Share.Entity.FileItem[]>()
  const state = {
    settingsGate: undefined as Promise<void> | undefined,
    filesGate: undefined as Promise<void> | undefined,
    scrapeGate: undefined as Promise<void> | undefined,
    scrapeCalls: 0,
    scrapeInput: undefined as ScrapeInput | undefined,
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
      getHomeRanks: async () => undefined,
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
      testCtx.state.scrapeInput = input
      if (testCtx.state.scrapeGate)
        await testCtx.state.scrapeGate
      const title = input.identity.code === 'DEMO-001'
        ? '夜色信号'
        : input.identity.parsed.title || input.fileName.replace(/\.[^.]+$/, '')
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
    sessionStorage.clear()
    testCtx.fileIndexStores.clear()
    testCtx.libraryStores.clear()
    testCtx.mockDriveFiles.clear()
    testCtx.state.settingsGate = undefined
    testCtx.state.filesGate = undefined
    testCtx.state.scrapeGate = undefined
    testCtx.state.scrapeCalls = 0
    testCtx.state.scrapeInput = undefined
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
    sessionStorage.clear()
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

  it('coalesces repeated enable clicks into one pending task and exposes enabling state', async () => {
    testCtx.permissionState.uid = undefined
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallerySettings = useGallerySettings()
    const store = useMediaLibraryStore()
    const first = store.enable({ mode: 'all', folders: [] })
    const second = store.enable({ mode: 'all', folders: [] })
    expect(store.enabling).toBe(true)
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(testCtx.state.refreshAccount).toHaveBeenCalledTimes(1)
    expect(store.snapshot.enabled).toBe(false)

    gallerySettings.permission.uid = '1001'
    await Promise.all([first, second])
    expect(store.enabling).toBe(false)
    expect(store.snapshot.enabled).toBe(true)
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

  it('rejects scope, disable and clear mutations when the account runtime never becomes ready', async () => {
    testCtx.permissionState.uid = undefined
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    vi.useFakeTimers()
    try {
      const pending = [
        expect(store.updateScope({ mode: 'all', folders: [] })).rejects.toThrow('账号信息尚未就绪，请稍后重试'),
        expect(store.disable()).rejects.toThrow('账号信息尚未就绪，请稍后重试'),
        expect(store.clearLibraryData()).rejects.toThrow('账号信息尚未就绪，请稍后重试'),
      ]
      await vi.advanceTimersByTimeAsync(10_000)
      await Promise.all(pending)
      expect(testCtx.state.refreshAccount).toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('commits scope before a background rescan and exposes rescan failures without rejecting', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    const driveError = () => new Error('网盘暂时不可用')
    testCtx.state.driveErrors.push(driveError(), driveError(), driveError())
    const scope = { mode: 'folders' as const, folders: [{ cid: '100', name: '电影' }] }

    await expect(store.updateScope(scope)).resolves.toBeUndefined()
    expect(store.snapshot.scope).toEqual(scope)
    expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(scope)

    await vi.waitFor(() => expect(store.snapshot.error?.message).toBe('网盘暂时不可用'), { timeout: 5000 })
    expect(store.snapshot.indexPhase).toBe('error')
    expect(store.snapshot.scope).toEqual(scope)
    expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(scope)

    testCtx.state.driveErrors = []
    await expect(store.updateScope(scope)).resolves.toBeUndefined()
    await vi.waitFor(() => expect(store.snapshot.error).toBeUndefined(), { timeout: 5000 })
    await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('idle'), { timeout: 5000 })
    expect(store.snapshot.scope).toEqual(scope)
  })

  it('previews a corrected episode in its original season without carrying over the original IDs', async () => {
    testCtx.mockDriveFiles.set('1001', [makeFileItem('1', '原剧名.S02E03.2022.[tmdb-42].mkv')])
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(1))
    const original = (await store.queryAudit({ offset: 0, limit: 5 })).rows[0]!
    expect(original.parsedIdentity).toMatchObject({ category: 'tv_episode', season: 2, episode: 3, explicitIds: { tmdb: '42' } })

    const candidate = await store.previewMatch(original.fileUid, '正确剧名', 2024, new AbortController().signal)
    expect(candidate.mediaType).toBe('tv')
    expect(testCtx.state.scrapeInput?.identity).toMatchObject({
      isEpisodic: true,
      parsed: { category: 'tv_episode', title: '正确剧名', year: 2024, season: 2, episode: 3 },
      tmdb: { title: '正确剧名', year: '2024', mediaType: 'tv', season: 2, episode: 3 },
      tmdbIds: [],
    })
    expect(testCtx.state.scrapeInput?.identity.parsed.explicitIds).toBeUndefined()
    expect(testCtx.state.scrapeInput?.loadLocalNfo).toBeUndefined()
    expect(testCtx.state.scrapeInput?.computeOshash).toBeUndefined()

    const explicitEpisode = await store.previewMatch(original.fileUid, '另一部剧 S04E08', undefined, new AbortController().signal)
    expect(explicitEpisode.title).toBe('另一部剧')
    expect(testCtx.state.scrapeInput?.identity.parsed).toMatchObject({ category: 'tv_episode', season: 4, episode: 8 })

    const film = await store.previewMatch(original.fileUid, '同名电影', 2024, new AbortController().signal, 'movie')
    expect(film.mediaType).toBe('movie')
    expect(testCtx.state.scrapeInput?.identity.parsed.season).toBeUndefined()
    expect(testCtx.state.scrapeInput?.identity.parsed.episode).toBeUndefined()
  })

  it('keeps an animation query in the animation category and recognizes an explicitly entered code', async () => {
    testCtx.mockDriveFiles.set('1001', [makeFileItem('1', '[LoliHouse] 旧动画片名 - 03 [1080P].mkv')])
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(1))
    const original = (await store.queryAudit({ offset: 0, limit: 5 })).rows[0]!
    expect(original.parsedIdentity).toMatchObject({ category: 'anime', episode: 3 })

    const animation = await store.previewMatch(original.fileUid, '新动画片名', undefined, new AbortController().signal)
    expect(animation.mediaType).toBe('anime')
    expect(testCtx.state.scrapeInput?.identity.parsed).toMatchObject({ category: 'anime', title: '新动画片名', episode: 3 })

    await store.previewMatch(original.fileUid, 'SSIS-001', undefined, new AbortController().signal)
    expect(testCtx.state.scrapeInput?.identity).toMatchObject({
      code: 'SSIS-001',
      isEpisodic: false,
      parsed: { category: 'jav_code', javCode: 'SSIS-001' },
    })
    expect(testCtx.state.scrapeInput?.identity.parsed.episode).toBeUndefined()
  })

  it('finds a numbered film by its complete code when the title does not include the code', async () => {
    testCtx.mockDriveFiles.set('1001', [makeFileItem('1', 'DEMO-001 影片信息演示.mp4')])
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(1))
    const entries = await store.findLibraryMatches('夜色信号')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ title: '夜色信号', ids: { javCode: 'DEMO-001' } })
    expect(await store.findLibraryMatches('DEMO-001', 2024)).toEqual(entries)
    expect(await store.findLibraryMatches('DEMO-0010')).toEqual([])
    expect(await store.findLibraryMatches('DEMO-001', 2023)).toEqual([])

    const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
    const record = { ...entries[0]!, originalTitle: 'Night Signal', aliases: ['午夜电台'] }
    await libraryStore.upsertRecord(record)
    expect(await store.findLibraryMatches('NIGHT.SIGNAL', 2024)).toEqual([record])
    expect(await store.findLibraryMatches('午夜电台')).toEqual([record])
    expect(await store.findLibraryMatches('午夜电台', 2023)).toEqual([])
  })

  it('keeps previews read-only, binds after confirmation and restores an ignored file', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    const files = () => store.queryAudit({ offset: 0, limit: 5 })
    const original = (await files()).rows[0]!
    const selected = async () => (await files()).rows.find(row => row.fileUid === original.fileUid)
    const candidate = await store.previewMatch(original.fileUid, '新片名', 2024, new AbortController().signal)
    expect(await selected()).toMatchObject({ matchedTitle: original.matchedTitle, fileName: original.fileName })
    await store.correctMatch(original.fileUid, candidate)
    expect(await selected()).toMatchObject({ matchedTitle: '新片名', fileName: original.fileName })
    await store.correctMatch(original.fileUid, 'ignore')
    expect((await files()).counts.ignored).toBe(1)
    expect((await store.queryAudit({ offset: 0, limit: 5, queue: 'issues' })).total).toBe(0)
    await store.correctMatch(original.fileUid, 'restore')
    await vi.waitFor(async () => expect(await selected()).toMatchObject({ matchedTitle: original.matchedTitle, fileName: original.fileName }))
  })

  it('does not auto-expand an enabled library when its committed folder selection disappears', async () => {
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const gallery = useGallerySettings()
    const store = useMediaLibraryStore()
    await store.enable({ mode: 'folders', folders: [{ cid: '100', name: '电影' }] })
    const previous = testCtx.state.syncScopesCalls
    gallery.permission.uid = '2002'
    localStorage.removeItem('115Master_media_library_scope_1001')
    gallery.permission.uid = '1001'
    await store.whenReady()
    expect(store.snapshot.scope).toEqual({ mode: 'folders', folders: [] })
    await expect(store.enable()).rejects.toThrow('重新选择')
    expect(testCtx.state.syncScopesCalls).toBe(previous)
  })

  it('requires reselection after corrupted draft storage without enabling root sync', async () => {
    sessionStorage.setItem('115Master_media_library_scope_1001', '{')
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    expect(store.snapshot.scope).toEqual({ mode: 'folders', folders: [] })
    await expect(store.enable()).rejects.toThrow('重新选择')
    expect(testCtx.state.syncScopesCalls).toBe(0)
  })

  it('restores a tab draft only for its account and blocks invalid folder scopes', async () => {
    const { useGallerySettings } = await import('@/gallery/preferences')
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    const gallery = useGallerySettings()
    await store.whenReady()
    const scope = { mode: 'folders' as const, folders: [{ cid: '100', name: '电影' }] }
    store.setScopeDraft(scope)
    gallery.permission.uid = '2002'
    expect(store.snapshot.scope.mode).toBe('all')
    gallery.permission.uid = '1001'
    await store.whenReady()
    expect(store.snapshot.scope).toEqual(scope)
    sessionStorage.removeItem('115Master_media_library_scope_1001')
    gallery.permission.uid = '2002'
    gallery.permission.uid = '1001'
    await store.whenReady()
    expect(store.snapshot.scope).toEqual({ mode: 'folders', folders: [] })
    await expect(store.enable()).rejects.toThrow('重新选择')
    await expect(store.enable({ mode: 'folders', folders: [{ cid: '0', name: '根目录' }] })).rejects.toThrow('重新选择')
    store.setScopeDraft({ mode: 'folders', folders: [] })
    await expect(store.enable()).rejects.toThrow('重新选择')
    expect(testCtx.state.syncScopesCalls).toBe(0)
    expect(store.snapshot.enabled).toBe(false)
  })

  it('keeps the library disabled until the selected scan scope can be saved', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    const scope = { mode: 'folders' as const, folders: [{ cid: '100', name: '电影' }] }
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('QuotaExceededError')
    })
    try {
      await expect(store.enable(scope)).rejects.toThrow('保存扫描范围失败，请检查浏览器存储空间后重试')
    }
    finally {
      setItemSpy.mockRestore()
    }
    expect(store.enabling).toBe(false)
    expect(store.snapshot.enabled).toBe(false)
    expect(store.snapshot.scope).toEqual({ mode: 'all', folders: [] })
    expect(testCtx.state.syncScopesCalls).toBe(0)

    await store.enable(scope)
    expect(store.snapshot.enabled).toBe(true)
    expect(store.snapshot.scope).toEqual(scope)
    expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(scope)
  })

  it('rejects updateScope without changing the current scope when persisting settings fails', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable({ mode: 'all', folders: [] })
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    const storedBefore = localStorage.getItem('115Master_media_library_scope_1001')
    const syncScopesBefore = testCtx.state.syncScopesCalls
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('QuotaExceededError')
    })
    try {
      await expect(store.updateScope({ mode: 'folders', folders: [{ cid: '100', name: '电影' }] }))
        .rejects
        .toThrow('保存扫描范围失败，请检查浏览器存储空间后重试')
    }
    finally {
      setItemSpy.mockRestore()
    }
    expect(store.snapshot.scope).toEqual({ mode: 'all', folders: [] })
    expect(localStorage.getItem('115Master_media_library_scope_1001')).toBe(storedBefore)
    expect(testCtx.state.syncScopesCalls).toBe(syncScopesBefore)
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
      starred: false,
      labels: [],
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

  it('wakes accountWaiters on logout, resets totalKnown on cleared, and filters notifyOfflineCompleted by folder scope', async ({ onTestFinished }) => {
    const { userSettings } = await import('@/utils/userSettings')
    userSettings.value.autoMatchNewVideos = true
    onTestFinished(() => {
      userSettings.value.autoMatchNewVideos = false
    })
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

    gallerySettings.permission.uid = undefined
    await expect(store.whenReady()).resolves.toBeUndefined()
    expect(store.snapshot.uid).toBe('')
  })

  it('debounces burst BroadcastChannel updates and resets totalKnown on remote cleared broadcast', async () => {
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
      await vi.advanceTimersByTimeAsync(130)
      expect(store.snapshot.counts.totalFiles).toBe(0)
      expect(store.snapshot.totalKnown).toBe(false)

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

  it('resumes an interrupted initial scan and reopens the committed library without new requests', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    let release!: () => void
    testCtx.state.filesGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = store.enable()
    await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('scanning_full'))
    expect(store.snapshot.enabled).toBe(true)
    await store.triggerIncrementalSync({ reason: 'manual' })
    expect(testCtx.state.syncDeltaCalls).toBe(0)
    store.$dispose()
    release()
    await first

    setActivePinia(createPinia())
    const resumed = useMediaLibraryStore()
    await vi.waitFor(() => expect(resumed.snapshot.counts.matched).toBe(2))
    expect(testCtx.state.syncScopesCalls).toBe(2)
    const scrapes = testCtx.state.scrapeCalls
    resumed.$dispose()

    setActivePinia(createPinia())
    const reopened = useMediaLibraryStore()
    await reopened.whenReady()
    expect(reopened.snapshot.counts.matched).toBe(2)
    expect(testCtx.state.syncScopesCalls).toBe(2)
    expect(testCtx.state.syncDeltaCalls).toBe(0)
    expect(testCtx.state.scrapeCalls).toBe(scrapes)
  })

  it('skips automatic syncs and offline matching when auto-match new videos is off, but keeps manual sync', async () => {
    const { userSettings } = await import('@/utils/userSettings')
    const { useMediaLibraryStore } = await import('../store')
    const { drive115 } = await import('@/utils/drive115Instance')
    const previous = userSettings.value.autoMatchNewVideos
    userSettings.value.autoMatchNewVideos = false
    try {
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
      expect(testCtx.state.syncScopesCalls).toBe(1)
      expect(testCtx.state.syncDeltaCalls).toBe(0)
      const deltaBefore = testCtx.state.syncDeltaCalls
      await store.triggerIncrementalSync({ reason: 'open' })
      await store.triggerIncrementalSync({ reason: 'idle' })
      await store.triggerIncrementalSync({ reason: 'background' })
      await store.triggerIncrementalSync({ reason: 'open', force: true })
      expect(testCtx.state.syncDeltaCalls).toBe(deltaBefore)

      const getFilesSpy = vi.mocked(drive115.file.getFiles)
      getFilesSpy.mockClear()
      expect(await store.notifyOfflineCompleted({ dirId: '100' })).toBe(0)
      expect(getFilesSpy).not.toHaveBeenCalled()

      await store.triggerIncrementalSync({ reason: 'manual' })
      expect(testCtx.state.syncDeltaCalls).toBeGreaterThan(deltaBefore)
    }
    finally {
      userSettings.value.autoMatchNewVideos = previous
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

  it('resets selected folder scope to the whole drive across clear and re-enables the root drive', async () => {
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
    const allScope = { mode: 'all' as const, folders: [] }
    await store.updateScope(scope)
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.counts.totalFiles).toBe(2)

    await store.clearLibraryData()
    expect(store.snapshot.enabled).toBe(false)
    expect(store.snapshot.totalKnown).toBe(false)
    expect(store.snapshot.counts.totalFiles).toBe(0)
    expect(store.snapshot.scope).toEqual(allScope)
    expect(JSON.parse(localStorage.getItem('115Master_media_library_scope_1001') ?? 'null')).toEqual(allScope)

    const getFilesSpy = vi.mocked(drive115.file.getFiles)
    getFilesSpy.mockClear()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(1))
    expect(store.snapshot.counts.totalFiles).toBe(1)
    expect(store.snapshot.scope).toEqual(allScope)
    const requestedCids = getFilesSpy.mock.calls.map(([params]) => params.cid ?? '0')
    expect(requestedCids).toContain('0')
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

  it('waits for an in-flight engine sync before clearing so stale writes cannot repopulate the library', async ({ onTestFinished }) => {
    const { userSettings } = await import('@/utils/userSettings')
    userSettings.value.autoMatchNewVideos = true
    onTestFinished(() => {
      userSettings.value.autoMatchNewVideos = false
    })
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

  it('updates the progress denominator after an incremental delta discovers new videos', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))
    expect(store.snapshot.progressTotal).toBe(2)

    const nowSec = Math.floor(Date.now() / 1000)
    testCtx.mockDriveFiles.set('1001', [
      makeFileItem('200', '星际穿越.2014.4K.mkv', '100'),
      makeFileItem('201', '沙丘2.2024.1080P.mkv', '100'),
      makeFileItem('202', '新片.2025.mkv', '100', nowSec),
    ])
    await store.triggerIncrementalSync({ reason: 'manual' })
    await vi.waitFor(() => expect(store.snapshot.counts.presentFiles).toBe(3))
    expect(store.snapshot.progressTotal).toBe(3)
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
      const entry = filesItemToIndexedEntry(
        testCtx.mockDriveFiles.get('1001')![0] as unknown as Share.Entity.FilesItem,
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

  it('restores totalKnown after reload and keeps pause/resume during incremental sync delta-only', async ({ onTestFinished }) => {
    const { userSettings } = await import('@/utils/userSettings')
    userSettings.value.autoMatchNewVideos = true
    onTestFinished(() => {
      userSettings.value.autoMatchNewVideos = false
    })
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

  it('retries a failed incremental sync with delta instead of escalating to full scan', async ({ onTestFinished }) => {
    const { userSettings } = await import('@/utils/userSettings')
    userSettings.value.autoMatchNewVideos = true
    onTestFinished(() => {
      userSettings.value.autoMatchNewVideos = false
    })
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

  it('broadcasts retry requests and runs retried bindings after a follower request reaches the leader', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

      const messages: unknown[] = []
      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      remote.addEventListener('message', (event: { data: unknown }) => messages.push(event.data))
      await store.retryItems(['200'])
      expect(messages).toContainEqual(expect.objectContaining({ type: 'retry-requested', uid: '1001' }))
      await vi.waitFor(() => expect(testCtx.state.scrapeCalls).toBeGreaterThanOrEqual(3))

      const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
      const sourceId = '115:1001' as SourceId
      const bindings = await libraryStore.listBindingsBySource(sourceId)
      const target = bindings.find(binding => binding.fileSnapshot.name.includes('沙丘2'))!
      await libraryStore.upsertBindings([{
        ...target,
        status: 'failed',
        pendingRetry: true,
        retryNotBeforeMs: undefined,
        failureReason: '等待重试',
      }])
      const before = testCtx.state.scrapeCalls
      remote.postMessage({ uid: '1001', senderId: 'remote-tab', type: 'retry-requested' })
      await vi.waitFor(() => expect(testCtx.state.scrapeCalls).toBeGreaterThan(before))
      const refreshed = await libraryStore.getBinding(target.fileUid)
      expect(refreshed?.status).toBe('matched')
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('propagates sync errors to other tabs, persists them across remount, and clears after recovery', async () => {
    const { FakeBroadcastChannel } = installFakeBroadcastChannel()
    const { userSettings } = await import('@/utils/userSettings')
    const previousAutoMatch = userSettings.value.autoMatchNewVideos
    userSettings.value.autoMatchNewVideos = false
    try {
      const { useMediaLibraryStore } = await import('../store')
      const store = useMediaLibraryStore()
      await store.whenReady()
      await store.enable()
      await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

      const messages: unknown[] = []
      const remote = new FakeBroadcastChannel('115master-media-library-1001')
      remote.addEventListener('message', (event: { data: unknown }) => messages.push(event.data))
      testCtx.state.driveErrors.push(new Drive115SourceError(
        'rate_limit',
        '网盘请求过于频繁，请稍后重试。',
        undefined,
        12_000,
        { retryable: false, rateLimited: true, code: 429 },
      ))
      await store.triggerIncrementalSync({ reason: 'manual' })
      await vi.waitFor(() => expect(store.snapshot.indexPhase).toBe('error'))
      expect(store.snapshot.error).toMatchObject({
        kind: 'rate_limit',
        message: '网盘请求过于频繁，请稍后重试。',
        retryAfterMs: 12_000,
      })
      expect(messages).toContainEqual(expect.objectContaining({
        type: 'state-changed',
        error: expect.objectContaining({ kind: 'rate_limit' }),
        indexPhase: 'error',
      }))
      expect(localStorage.getItem('115Master_media_library_error_1001')).toContain('rate_limit')

      store.$dispose()
      setActivePinia(createPinia())
      const follower = useMediaLibraryStore()
      await follower.whenReady()
      expect(follower.snapshot.error).toMatchObject({ kind: 'rate_limit' })
      expect(follower.snapshot.indexPhase).toBe('error')
      expect(follower.displayState).toBe('error')

      remote.postMessage({
        uid: '1001',
        senderId: 'remote-tab',
        type: 'state-changed',
        syncing: false,
        error: { kind: 'auth', message: '登录状态已失效，请重新登录后重试。' },
        indexPhase: 'error',
      })
      await vi.waitFor(() => expect(follower.snapshot.error?.kind).toBe('auth'))
      expect(follower.snapshot.indexPhase).toBe('error')
      expect(follower.displayState).toBe('error')

      remote.postMessage({
        uid: '1001',
        senderId: 'remote-tab',
        type: 'state-changed',
        syncing: false,
        totalKnown: true,
        error: null,
        indexPhase: 'idle',
      })
      await vi.waitFor(() => expect(follower.snapshot.error).toBeUndefined())
      expect(follower.snapshot.indexPhase).toBe('idle')
      expect(localStorage.getItem('115Master_media_library_error_1001')).toBeNull()
    }
    finally {
      userSettings.value.autoMatchNewVideos = previousAutoMatch
      vi.unstubAllGlobals()
    }
  })

  it('runs due GC on leader init and exposes the cleanup summary', async () => {
    const { useMediaLibraryStore } = await import('../store')
    const store = useMediaLibraryStore()
    await store.whenReady()
    await store.enable()
    await vi.waitFor(() => expect(store.snapshot.counts.matched).toBe(2))

    const libraryStore = testCtx.libraryStores.get('115master_media_library_1001')!
    const sourceId = '115:1001' as SourceId
    const bindings = await libraryStore.listBindingsBySource(sourceId)
    const target = bindings.find(binding => binding.fileSnapshot.name.includes('星际穿越'))!
    await libraryStore.upsertBindings([{
      ...target,
      presence: 'missing',
      missingAtMs: Date.now() - 8 * 24 * 60 * 60 * 1000,
    }])
    const settings = await libraryStore.getSettings()
    await libraryStore.saveSettings({ ...settings!, lastGcAtMs: 0 })

    store.$dispose()
    setActivePinia(createPinia())
    const remounted = useMediaLibraryStore()
    await remounted.whenReady()
    await vi.waitFor(() => expect(remounted.snapshot.lastGcResult?.purgedBindings).toBe(1))
    expect(await libraryStore.getBinding(target.fileUid)).toBeUndefined()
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
})
