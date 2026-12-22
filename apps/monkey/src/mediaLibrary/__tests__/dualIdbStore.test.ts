// @vitest-environment jsdom
import type { Drive115, Share } from '@115master/drive115'
import type { FileIndexStore, SourceId } from '@115master/file-index'
import type { MediaLibraryStore } from '@115master/media-library'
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
  encodeDrive115DeltaCursor,
} from '../driveAdapter'

const testCtx = vi.hoisted(() => {
  const fileIndexStores = new Map<string, FileIndexStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const libraryStores = new Map<string, MediaLibraryStore & { closeSpy: ReturnType<typeof vi.fn>, dbName: string }>()
  const mockDriveFiles = new Map<string, Share.Entity.FileItem[]>()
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
  return { fileIndexStores, libraryStores, mockDriveFiles, permissionState }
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
    const closeSpy = vi.fn(() => origClose())
    const wrapped = Object.assign(mem, { close: closeSpy, closeSpy, dbName })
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

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFiles: vi.fn(async (params: { cid?: string }) => {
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

describe('dual independent IDB media library store & Drive115FileSource', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    testCtx.fileIndexStores.clear()
    testCtx.libraryStores.clear()
    testCtx.mockDriveFiles.clear()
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

    // 清空影库数据后：影库 bindings / records / cursors 全部清零，文件索引库完整保留！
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

    // 切换账号至 2002
    gallerySettings.permission.uid = '2002'
    await store.whenReady()

    // 旧账号两个连接均被显式 close()
    expect(index1001.closeSpy).toHaveBeenCalledTimes(1)
    expect(lib1001.closeSpy).toHaveBeenCalledTimes(1)

    // 新账号创建独立双库，且与旧账号数据互不干扰
    expect(testCtx.fileIndexStores.has('115master_file_index_2002')).toBe(true)
    expect(testCtx.libraryStores.has('115master_media_library_2002')).toBe(true)
    expect(store.snapshot.uid).toBe('2002')
    expect(store.snapshot.enabled).toBe(false)

    // 旧账号双库数据完整保留未误删
    expect((await index1001.listEntriesBySource('115:1001' as SourceId)).length).toBe(2)
    expect((await lib1001.getCounts('115:1001' as SourceId)).matched).toBe(2)

    // 切回 1001，仍可读取原本地影库记录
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
    expect(videoPage.items[0]!.ext).toEqual({ pickCode: 'pc_301', durationSec: 5400, vdi: 5 })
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

    /** 增量水位线重叠：只产出 >= (maxTimeMs - 60s) 的变更 */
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

    // 超过 24 小时后返回 resetRequired: true 触发全量对账
    currentTimeMs = nowMs + 25 * 60 * 60 * 1000
    const expiredDelta = await source.listDelta!({
      cursor,
      scopeId: 'all',
      rootNativeId: '0',
      signal: controller.signal,
    })
    expect(expiredDelta.resetRequired).toBe(true)

    /** 验证 Drive115Capabilities sidecar.readBytes */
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
})
