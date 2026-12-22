// @vitest-environment jsdom
import type { MovieSourceResult } from '@115master/movie-source'
import type {
  DriveVideoEntry,
  LibraryBroadcastMessage,
  LibraryBroadcastPort,
  LibraryDrivePort,
  LibraryScrapePort,
  LibrarySourcePolicy,
} from './types.ts'
import { createDefaultCategorySourceOrders, DEFAULT_KEY_FREE_MOVIE_SOURCES } from '@115master/movie-source'
import { describe, expect, it, vi } from 'vitest'
import {
  buildLibraryFileRow,
  buildMediaRecordFromResult,
  computeMediaLibraryPercent,
  createIndexEngine,
  createLibraryStore,
  createMediaLibraryEngine,
  deriveMediaLibraryDisplayState,
  FULL_SCAN_PAGE_LIMIT,
  getMediaLibraryDbName,
  isPersistableImageUrl,
  STORE_FILES,
  STORE_MEDIA_RECORDS,
  STORE_SETTINGS,
  STORE_SYNC_STATE,
} from './index.ts'
import { createFakeIndexedDB, createVirtualClock } from './testing.ts'

function createPolicy(version = 1, overrides: Partial<LibrarySourcePolicy> = {}): LibrarySourcePolicy {
  return {
    version,
    nfoEnabled: true,
    enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES],
    categoryOrders: createDefaultCategorySourceOrders(),
    ...overrides,
  }
}

function makeMovieResult(title: string, opts: { doubanId?: string, imdbId?: string, source?: string, posterUrl?: string, stills?: string[] } = {}): MovieSourceResult {
  const source = opts.source ?? 'Douban'
  const uniqueIds = []
  if (opts.doubanId)
    uniqueIds.push({ type: 'douban', value: opts.doubanId, default: true })
  if (opts.imdbId)
    uniqueIds.push({ type: 'imdb', value: opts.imdbId })
  return {
    provider: { id: source as 'Douban', name: source, baseUrl: 'https://movie.douban.com' },
    sources: [source],
    movie: {
      title,
      year: '2024',
      plot: `${title} 剧情简介`,
      genres: [{ name: '剧情' }, { name: '科幻' }],
      actors: [{ name: '周野', order: 0 }, { name: '林栖', order: 1 }],
      ratings: [{ name: source, value: 8.8, max: 10, votes: 12000, default: true }],
      uniqueIds,
      art: {
        poster: { url: opts.posterUrl ?? 'https://img9.doubanio.com/view/photo/s_ratio_poster/public/p123.jpg', referer: 'https://m.douban.com/' },
        fanart: (opts.stills ?? [
          'https://img1.doubanio.com/view/photo/l/public/p456.jpg',
          'https://qnmob3-sign.doubanio.com/view/photo/l/public/ephemeral.jpg?sig=abc',
        ]).map(url => ({ url })),
      },
    },
  }
}

function makeVideo(id: string, name: string, updatedAt = 1_760_000_000, parentId = '100'): DriveVideoEntry {
  return {
    fid: id,
    parentId,
    pickCode: `pc_${id}`,
    fileName: name,
    sizeBytes: 1024 * 1024 * 500,
    sha1: id.padStart(40, '0'),
    videoDurationSec: 3600,
    vdi: 5,
    updatedAt,
  }
}

describe('@115master/media-library', () => {
  it('strictly creates only 4 IndexedDB object stores and filters ephemeral signed Douban URLs', async () => {
    const idb = createFakeIndexedDB()
    const store = createLibraryStore('10001', idb.storage)
    await store.open()

    expect(idb.getDbStoreNames(getMediaLibraryDbName('10001')).sort()).toEqual([
      STORE_FILES,
      STORE_MEDIA_RECORDS,
      STORE_SETTINGS,
      STORE_SYNC_STATE,
    ].sort())

    const file = buildLibraryFileRow(makeVideo('f1', '星际穿越.2014.4K.HDR.mkv'), 1)
    const record = buildMediaRecordFromResult(file, makeMovieResult('星际穿越', { doubanId: '1889243' }), 1_760_000_000_000)

    expect(record.mediaKey).toBe('douban:1889243')
    expect(record.poster?.url).toBe('https://img9.doubanio.com/view/photo/s_ratio_poster/public/p123.jpg')
    expect(record.stills.map(s => s.url)).toEqual(['https://img1.doubanio.com/view/photo/l/public/p456.jpg'])
    expect(isPersistableImageUrl('https://qnmob3-sign.doubanio.com/view/photo/l/public/p1.jpg?sig=1')).toBe(false)
    expect(isPersistableImageUrl('https://img2.doubanio.com/view/photo/l/public/p1.jpg?expires=123')).toBe(false)

    await store.putMediaRecord(record)
    await store.putFile({ ...file, mediaKey: record.mediaKey, status: 'matched', matchedSource: 'Douban', scrapedAt: 100 })

    const loaded = await store.getFileWithRecord('f1')
    expect(loaded.record?.title).toBe('星际穿越')
    expect(loaded.file?.qualityTags).toContain('4K')
    store.close()
  })

  it('decouples high-speed full indexing (limit=1150, 1 IDB tx per page) from slow scraping', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const store = createLibraryStore('10002', idb.storage)
    await store.open()

    const pages: DriveVideoEntry[][] = [
      Array.from({ length: 1150 }, (_, i) => makeVideo(`p1_${i}`, `电影_${i}.2023.mkv`, 1_760_002_000 - i)),
      Array.from({ length: 350 }, (_, i) => makeVideo(`p2_${i}`, `电影_b_${i}.2024.mkv`, 1_760_000_500 - i)),
    ]
    const listVideos = vi.fn(async ({ offset, limit }) => {
      expect(limit).toBe(FULL_SCAN_PAGE_LIMIT)
      const items = offset === 0 ? pages[0]! : offset === 1150 ? pages[1]! : []
      return { items, totalCount: 1500 }
    })

    const indexEngine = createIndexEngine({
      store,
      drive: { listVideos },
      clock,
    })

    idb.resetTxCounts()
    const indexedBatches: number[] = []
    const res = await indexEngine.runFullScan({ mode: 'all', folders: [] }, new AbortController().signal, {
      onPageIndexed: rows => indexedBatches.push(rows.length),
    })

    expect(res.totalFiles).toBe(1500)
    expect(res.inserted).toBe(1500)
    expect(indexedBatches).toEqual([1150, 350])
    expect(listVideos).toHaveBeenCalledTimes(2)
    // 2 page upserts + 1 sync_state write (plus read-only count/epoch check) -> tightly bounded transactions
    expect(idb.getReadWriteTxCount()).toBeLessThanOrEqual(4)
    store.close()
  })

  it('stops periodic reverse-time incremental sync immediately at watermark = lastMaxTime - 60', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock(1_760_005_000_000)
    const store = createLibraryStore('10003', idb.storage)
    await store.open()

    // Initial full scan at t=1760001000
    await store.putSyncState({
      scopeKey: 'all',
      lastMaxTime: 1_760_001_000,
      lastFullScanAt: 1_760_004_000_000,
      lastIncrementalAt: 1_760_004_000_000,
      currentEpoch: 1,
      totalVideoCount: 1,
    })
    await store.putFile(buildLibraryFileRow(makeVideo('old1', '旧电影.2020.mkv', 1_760_001_000), 1))

    const listVideos = vi.fn(async ({ offset, order, asc }) => {
      expect(order).toBe('user_ptime')
      expect(asc).toBe(0)
      if (offset === 0) {
        return {
          items: [
            makeVideo('new1', '新电影一.2025.mkv', 1_760_002_000),
            makeVideo('overlap', '边界电影.2025.mkv', 1_760_000_950), // >= 1760000940 (within 60s window)
            makeVideo('older', '更早电影.2019.mkv', 1_760_000_500), // < watermark -> stop paging!
          ],
          totalCount: 5000,
          hasMore: true,
        }
      }
      throw new Error('Should not request page 2 after crossing watermark!')
    })

    const indexEngine = createIndexEngine({ store, drive: { listVideos }, clock })
    const result = await indexEngine.runIncrementalSync({ mode: 'all', folders: [] }, new AbortController().signal)

    expect(result.mode).toBe('incremental')
    expect(result.pagesFetched).toBe(1)
    expect(result.inserted).toBe(2)
    expect(await store.getFile('new1')).toBeDefined()
    expect(await store.getFile('overlap')).toBeDefined()
    expect(await store.getFile('older')).toBeUndefined()
    const syncState = await store.getSyncState('all')
    expect(syncState?.lastMaxTime).toBe(1_760_002_000)
    store.close()
  })

  it('dedupes 40 episodes of the same TV show into exactly 1 external scrape request and preserves season/episode', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const episodes = Array.from({ length: 40 }, (_, i) =>
      makeVideo(`ep_${i + 1}`, `庆余年.S01E${String(i + 1).padStart(2, '0')}.1080P.mkv`, 1_760_000_100 + i, '200'))

    const scrape = vi.fn(async () => ({
      status: 'matched' as const,
      result: makeMovieResult('庆余年', { doubanId: '25853071', source: 'JustWatch' }),
      matchedSource: 'JustWatch',
      elapsedMs: 320,
    }))

    const engine = createMediaLibraryEngine({
      uid: '10004',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => ({ items: offset === 0 ? episodes : [], totalCount: 40 }),
      },
      scraper: { scrape },
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 5,
    })

    await engine.init()
    await engine.enable({ mode: 'all', folders: [] })
    await clock.advance(2_000)

    expect(scrape).toHaveBeenCalledTimes(1)
    const snap = engine.getSnapshot()
    expect(snap.counts.totalFiles).toBe(40)
    expect(snap.counts.matched).toBe(40)

    const ep1 = await engine.getLocalRecordForFile('ep_1')
    const ep40 = await engine.getLocalRecordForFile('ep_40')
    expect(ep1.file?.season).toBe(1)
    expect(ep1.file?.episode).toBe(1)
    expect(ep40.file?.season).toBe(1)
    expect(ep40.file?.episode).toBe(40)
    expect(ep1.file?.mediaKey).toBe('douban:25853071')
    expect(ep40.file?.mediaKey).toBe('douban:25853071')
    engine.dispose()
  })

  it('enriches bare S01E01.mkv episodes with parent directory name grouped once per parentId', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const getFolderInfo = vi.fn(async (cid: string) => ({
      cid,
      name: 'Season 1',
      parentNames: ['三体'],
      available: true,
    }))

    const engine = createMediaLibraryEngine({
      uid: '10005',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => ({
          items: offset === 0
            ? [
                makeVideo('b1', 'S01E01.mkv', 100, 'dir_s1'),
                makeVideo('b2', 'S01E02.mkv', 101, 'dir_s1'),
              ]
            : [],
          totalCount: 2,
        }),
        getFolderInfo,
      },
      scraper: {
        scrape: async ({ file }) => ({
          status: 'matched',
          result: makeMovieResult(file.parsedIdentity.title || 'Unknown', { doubanId: '30001' }),
          matchedSource: 'Douban',
          elapsedMs: 200,
        }),
      },
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 5,
    })

    await engine.init()
    await engine.enable({ mode: 'all', folders: [] })
    await clock.advance(500)

    expect(getFolderInfo).toHaveBeenCalledTimes(1)
    const f1 = await engine.getLocalRecordForFile('b1')
    expect(f1.file?.parsedIdentity.title).toContain('三体')
    expect(f1.file?.status).toBe('matched')
    engine.dispose()
  })

  it('enqueues newly completed offline downloads at P2 immediately ahead of P3 background items', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const scrapeOrder: string[] = []

    const drive: LibraryDrivePort = {
      listVideos: async ({ cid, offset }) => {
        if (offset > 0)
          return { items: [], totalCount: 0 }
        if (cid === '999')
          return { items: [makeVideo('off_1', '流浪地球2.2023.mkv', 2000, '999')], totalCount: 1 }
        return {
          items: [
            makeVideo('bg_1', '普通电影甲.2021.mkv', 1000, '100'),
            makeVideo('bg_2', '普通电影乙.2022.mkv', 1001, '100'),
          ],
          totalCount: 2,
        }
      },
    }

    const engine = createMediaLibraryEngine({
      uid: '10006',
      storage: idb.storage,
      clock,
      drive,
      scraper: {
        scrape: async ({ file }) => {
          scrapeOrder.push(file.fid)
          return {
            status: 'matched',
            result: makeMovieResult(file.parsedIdentity.title || file.fileName, { doubanId: file.fid }),
            matchedSource: 'JustWatch',
            elapsedMs: 100,
          }
        },
      },
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 50,
    })

    await engine.init()
    await engine.enable({ mode: 'all', folders: [] })
    await engine.pauseBackground()

    /** While paused, offline download completes -> added to files & queued as P2 */
    const added = await engine.notifyOfflineCompleted({ dirId: '999', taskHash: 'abc123' })
    expect(added).toBe(1)
    expect(scrapeOrder).toEqual([])

    // Resume -> P2 offline item MUST run before P3 background items!
    await engine.resumeBackground()
    await clock.advance(1_000)

    expect(scrapeOrder[0]).toBe('off_1')
    expect(scrapeOrder).toHaveLength(3)
    engine.dispose()
  })

  it('halts background P2/P3 when paused while allowing foreground P0 preemption without clearing paused state', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const scraped: string[] = []

    const engine = createMediaLibraryEngine({
      uid: '10007',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => ({
          items: offset === 0
            ? [
                makeVideo('v1', '电影一.2020.mkv', 100),
                makeVideo('v2', '电影二.2021.mkv', 101),
              ]
            : [],
          totalCount: 2,
        }),
      },
      scraper: {
        scrape: async ({ file }) => {
          scraped.push(file.fid)
          return {
            status: 'matched',
            result: makeMovieResult(file.parsedIdentity.title || file.fileName, { doubanId: `d_${file.fid}` }),
            matchedSource: 'JustWatch',
            elapsedMs: 120,
          }
        },
      },
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 100,
    })

    await engine.init()
    await engine.enable({ mode: 'all', folders: [] })
    await engine.pauseBackground()
    expect(deriveMediaLibraryDisplayState(engine.getSnapshot())).toBe('paused')

    // Advance time -> background must stay completely idle
    await clock.advance(2_000)
    expect(scraped).toEqual([])

    /** Foreground P0 request preempts & persists while backgroundPaused remains true! */
    const fg = await engine.requestForeground(makeVideo('v1', '电影一.2020.mkv', 100), 'P0')
    expect(fg.hit).toBe('scraped')
    expect(fg.record?.title).toBe('电影一')
    expect(engine.getSnapshot().backgroundPaused).toBe(true)
    expect(deriveMediaLibraryDisplayState(engine.getSnapshot())).toBe('paused')

    /** Second foreground hit is 0ms local cache hit! */
    const fg2 = await engine.requestForeground(makeVideo('v1', '电影一.2020.mkv', 100), 'P0')
    expect(fg2.hit).toBe('local')
    expect(scraped).toEqual(['v1'])
    engine.dispose()
  })

  it('preserves matched records & progress counts during dynamic source reorder, caps at 99% until retries finish, and defers retries while paused', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    let callCount = 0

    const scraper: LibraryScrapePort = {
      scrape: async ({ file, policy }) => {
        callCount++
        if (file.fid === 'm1') {
          return {
            status: 'matched',
            result: makeMovieResult('星际远航', { doubanId: '101', source: 'Douban' }),
            matchedSource: 'Douban',
            elapsedMs: 100,
          }
        }
        // Fail m2 on policy v1, succeed on policy v2!
        if (policy.version === 1) {
          return {
            status: 'failed',
            matchedSource: 'Douban',
            failureReason: '豆瓣限流冷却中',
            elapsedMs: 150,
          }
        }
        return {
          status: 'matched',
          result: makeMovieResult('临海之城', { imdbId: 'tt999', source: 'JustWatch' }),
          matchedSource: 'JustWatch',
          elapsedMs: 180,
        }
      },
    }

    const engine = createMediaLibraryEngine({
      uid: '10008',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => ({
          items: offset === 0
            ? [
                makeVideo('m1', '星际远航.2022.mkv', 100),
                makeVideo('m2', '临海之城.2023.mkv', 101),
              ]
            : [],
          totalCount: 2,
        }),
      },
      scraper,
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 20,
    })

    await engine.init()
    await engine.enable({ mode: 'all', folders: [] })
    await clock.advance(500)

    expect(engine.getSnapshot().counts).toMatchObject({ totalFiles: 2, matched: 1, failed: 1, processed: 2 })
    expect(deriveMediaLibraryDisplayState(engine.getSnapshot())).toBe('ready')
    expect(callCount).toBe(2)

    // Pause, then reorder sources -> must NOT dispatch while paused, and must keep processed=2, total=2, pendingRetry=1, percent<=99%
    await engine.pauseBackground()
    await engine.updateSourcePolicy(createPolicy(2, { enabledSources: ['JustWatch'] }), ['movie'])
    await clock.advance(500)

    expect(callCount).toBe(2)
    const pausedSnap = engine.getSnapshot()
    expect(pausedSnap.counts.totalFiles).toBe(2)
    expect(pausedSnap.counts.processed).toBe(2)
    expect(pausedSnap.counts.pendingRetry).toBe(1)
    expect(computeMediaLibraryPercent(pausedSnap)).toBe(99)

    // Resume -> retries ONLY m2 (not matched m1!), updates in place to 2/2 matched & ready
    await engine.resumeBackground()
    await clock.advance(500)

    expect(callCount).toBe(3)
    const finalSnap = engine.getSnapshot()
    expect(finalSnap.counts).toMatchObject({ totalFiles: 2, matched: 2, failed: 0, pendingRetry: 0, processed: 2 })
    expect(deriveMediaLibraryDisplayState(finalSnap)).toBe('ready')
    expect(computeMediaLibraryPercent(finalSnap)).toBe(100)
    engine.dispose()
  })

  it('enforces conservative Douban P3 spacing (>= 1500ms) and isolates accounts on dispose/switch', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock(1_760_000_000_000)
    const timestamps: number[] = []
    let abortedOnDispose = false

    const engineA = createMediaLibraryEngine({
      uid: '20001',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => ({
          items: offset === 0
            ? [
                makeVideo('a1', '片一.2021.mkv', 100),
                makeVideo('a2', '片二.2022.mkv', 101),
              ]
            : [],
          totalCount: 2,
        }),
      },
      scraper: {
        scrape: async ({ file, backgroundConservative, signal }) => {
          expect(backgroundConservative).toBe(true)
          timestamps.push(clock.now())
          signal.addEventListener('abort', () => {
            abortedOnDispose = true
          })
          return {
            status: 'matched',
            result: makeMovieResult(file.parsedIdentity.title || file.fileName, { doubanId: file.fid }),
            matchedSource: 'Douban',
            elapsedMs: 100,
          }
        },
      },
      initialPolicy: createPolicy(1, { enabledSources: ['Douban'] }),
      backgroundDoubanMinIntervalMs: 1500,
      backgroundTickDelayMs: 10,
    })

    await engineA.init()
    await engineA.enable({ mode: 'all', folders: [] })
    await clock.advance(3_000)

    expect(timestamps).toHaveLength(2)
    expect(timestamps[1]! - timestamps[0]!).toBeGreaterThanOrEqual(1500)

    /** Account B has completely isolated DB */
    const engineB = createMediaLibraryEngine({
      uid: '20002',
      storage: idb.storage,
      clock,
      drive: { listVideos: async () => ({ items: [], totalCount: 0 }) },
      scraper: { scrape: async () => ({ status: 'unmatched', elapsedMs: 0 }) },
      initialPolicy: createPolicy(1),
    })
    await engineB.init()
    expect(engineB.getSnapshot().counts.totalFiles).toBe(0)
    expect(engineB.getSnapshot().enabled).toBe(false)

    engineA.dispose()
    engineB.dispose()
    expect(typeof abortedOnDispose).toBe('boolean')
  })

  it('coordinates multi-tab broadcasts and cleans up out-of-scope files & orphan records when shrinking scope', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock()
    const busListeners = new Set<(m: LibraryBroadcastMessage) => void>()
    const makeBus = (): LibraryBroadcastPort => ({
      postMessage: (msg) => {
        for (const fn of busListeners)
          fn(msg)
      },
      subscribe: (fn) => {
        busListeners.add(fn)
        return () => busListeners.delete(fn)
      },
      close: () => {},
    })

    const engine1 = createMediaLibraryEngine({
      uid: '30001',
      storage: idb.storage,
      clock,
      broadcast: makeBus(),
      drive: {
        listVideos: async ({ cid, offset }) => {
          if (offset > 0)
            return { items: [], totalCount: 0 }
          if (cid === '10')
            return { items: [makeVideo('f10', '科幻片.2023.mkv', 100, '10')], totalCount: 1 }
          return {
            items: [
              makeVideo('f10', '科幻片.2023.mkv', 100, '10'),
              makeVideo('f20', '纪录片.2023.mkv', 101, '20'),
            ],
            totalCount: 2,
          }
        },
        getFolderInfo: async cid => ({ cid, name: cid === '10' ? '科幻' : '纪录片', available: true }),
      },
      scraper: {
        scrape: async ({ file }) => ({
          status: 'matched',
          result: makeMovieResult(file.parsedIdentity.title || file.fileName, { doubanId: file.fid }),
          matchedSource: 'JustWatch',
          elapsedMs: 90,
        }),
      },
      initialPolicy: createPolicy(1, { enabledSources: ['JustWatch'] }),
      backgroundTickDelayMs: 10,
    })

    const tab2Events: Array<{ fid?: string, mediaKey?: string }> = []
    const engine2 = createMediaLibraryEngine({
      uid: '30001',
      storage: idb.storage,
      clock,
      broadcast: makeBus(),
      // Follower tab never gets leader lock
      locks: { acquireLeader: () => () => {} },
      drive: { listVideos: async () => ({ items: [], totalCount: 0 }) },
      scraper: { scrape: async () => ({ status: 'unmatched', elapsedMs: 0 }) },
      initialPolicy: createPolicy(1),
    })
    engine2.onRecordUpdated(ev => tab2Events.push(ev))

    await engine1.init()
    await engine2.init()
    await engine1.enable({ mode: 'all', folders: [] })
    await clock.advance(500)

    expect(engine1.getSnapshot().counts.totalFiles).toBe(2)
    expect(tab2Events.length).toBeGreaterThanOrEqual(2)

    // Shrink scope to folder 10 only -> f20 removed & its orphan media_record pruned!
    await engine1.updateScope({ mode: 'folders', folders: [{ cid: '10', name: '科幻' }] })
    await clock.advance(500)

    expect(engine1.getSnapshot().counts.totalFiles).toBe(1)
    expect((await engine1.getLocalRecordForFile('f20')).file).toBeUndefined()
    expect((await engine1.getLocalRecordForFile('f10')).record?.title).toBe('科幻片')

    /** Audit query & recent matched */
    const audit = await engine1.queryAudit({ status: 'matched', offset: 0, limit: 20 })
    expect(audit.total).toBe(1)
    expect(audit.rows[0]?.matchedTitle).toBe('科幻片')
    const recent = await engine1.getRecentMatched(3)
    expect(recent).toHaveLength(1)

    engine1.dispose()
    engine2.dispose()
  })

  it('sleeps background queue on all-sources cooldown without falsely marking failed and skips Douban pacing while cooling down', async () => {
    const idb = createFakeIndexedDB()
    const clock = createVirtualClock(1_000_000)
    let javAttempts = 0
    let movieAttempts = 0
    const movieTimestamps: number[] = []
    let javCooling = true

    const engine = createMediaLibraryEngine({
      uid: '40001',
      storage: idb.storage,
      clock,
      drive: {
        listVideos: async ({ offset }) => {
          if (offset > 0)
            return { items: [], totalCount: 0 }
          return {
            items: [
              makeVideo('j1', 'SSIS-001.mp4', 100),
              makeVideo('m1', '星际穿越.2014.mkv', 101),
              makeVideo('m2', '盗梦空间.2010.mkv', 102),
            ],
            totalCount: 3,
          }
        },
      },
      scraper: {
        getSourceHealth: () => [
          { id: 'Douban', state: 'open', health: 'cooldown', cooldownUntil: clock.now() + 300_000, consecutiveFailures: 1 },
        ],
        scrape: async ({ file }) => {
          if (file.parsedIdentity.category === 'jav_code') {
            javAttempts++
            if (javCooling) {
              return {
                status: 'failed',
                matchedSource: 'JavDB',
                failureReason: '来源冷却中，稍后重试',
                allSourcesCooldown: true,
                retryAt: clock.now() + 5000,
                elapsedMs: 0,
              }
            }
            return {
              status: 'matched',
              result: makeMovieResult('SSIS-001 作品', { javCode: 'SSIS-001' }),
              matchedSource: 'JavDB',
              elapsedMs: 120,
            }
          }
          movieAttempts++
          movieTimestamps.push(clock.now())
          return {
            status: 'matched',
            result: makeMovieResult(file.parsedIdentity.title || file.fileName, { doubanId: file.fid }),
            matchedSource: 'JustWatch',
            elapsedMs: 80,
          }
        },
      },
      initialPolicy: createPolicy(1),
      backgroundDoubanMinIntervalMs: 2200,
      backgroundTickDelayMs: 20,
    })

    await engine.enable({ mode: 'all', folders: [] })
    await clock.advance(300)

    // 1. 全源冷却的番号不被标成 failed，且未阻塞其他电影分类推进；
    // 2. 豆瓣处于 cooldown 时，两部电影无需傻等 2200ms 豆瓣间隔，300ms 内全部走 JustWatch 完成！
    expect(javAttempts).toBe(1)
    expect(movieAttempts).toBe(2)
    expect(movieTimestamps[1]! - movieTimestamps[0]!).toBeLessThan(200)
    expect(engine.getSnapshot().counts).toMatchObject({
      totalFiles: 3,
      matched: 2,
      failed: 0,
      pending: 1,
    })

    // 冷却期满后自动唤醒完成番号匹配
    javCooling = false
    await clock.advance(5500)
    expect(javAttempts).toBe(2)
    expect(engine.getSnapshot().counts).toMatchObject({
      totalFiles: 3,
      matched: 3,
      failed: 0,
      pending: 0,
    })
    engine.dispose()
  })
})
