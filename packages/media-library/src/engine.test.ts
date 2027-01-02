import type { ChangeBatch, FileIndexReader, FileSourcePort, LeaderGuardPort, SourceEntryInput, SourceId } from '@115master/file-index'
import type { MovieSourceResult, ScrapeInput, ScrapeOutcome, ScrapePolicy, ScraperEngine } from '@115master/movie-source'
import type { FileCapabilitiesPort, LibraryClockPort, LibraryCounts, MediaBinding, MediaLibraryStore } from './types.ts'
import { createFileIndexEngine, createFileUid, createMemoryFileIndexStore, createSourceId } from '@115master/file-index'
import { AVBASE_ORIGIN, CINEMETA_API_ORIGIN, createDefaultCategorySourceOrders, createScraperEngine, decodeNfoDocument, DEFAULT_JAV_ORIGINS, DEFAULT_KEY_FREE_MOVIE_SOURCES, parseNfo } from '@115master/movie-source'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from '@115master/movie-source/service'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { createMediaLibraryEngine } from './engine.ts'
import { createMemoryMediaLibraryStore } from './memoryStore.ts'
import { computeMediaLibraryPercent, deriveMediaLibraryDisplayState } from './progress.ts'
import { createMediaKey, DEFAULT_MISSING_GRACE_MS, DEFAULT_ORPHAN_GRACE_MS } from './types.ts'
import { extractEdition, extractPartIndex } from './utils.ts'

function createVirtualClock(initialMs = 1_760_000_000_000): LibraryClockPort & {
  advance: (ms: number) => Promise<void>
  activeTimers: () => number
} {
  let current = initialMs
  let nextId = 1
  const timers = new Map<number, { due: number, fn: () => void }>()

  async function flushMicrotasks() {
    for (let i = 0; i < 40; i += 1)
      await Promise.resolve()
  }

  return {
    now: () => current,
    setTimeout(fn, ms) {
      const id = nextId++
      timers.set(id, { due: current + Math.max(0, ms), fn })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimeout(handle) {
      timers.delete(handle as unknown as number)
    },
    activeTimers: () => timers.size,
    async advance(ms: number) {
      const target = current + Math.max(0, ms)
      await flushMicrotasks()
      while (true) {
        let nextEntry: [number, { due: number, fn: () => void }] | undefined
        for (const entry of timers.entries()) {
          if (entry[1].due <= target && (!nextEntry || entry[1].due < nextEntry[1].due))
            nextEntry = entry
        }
        if (!nextEntry)
          break
        const [id, timer] = nextEntry
        timers.delete(id)
        current = timer.due
        timer.fn()
        await flushMicrotasks()
      }
      current = target
      await flushMicrotasks()
    },
  }
}

function makePolicy(version = 1, overrides: Partial<ScrapePolicy> = {}): ScrapePolicy {
  return {
    version,
    nfoEnabled: true,
    enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES],
    categoryOrders: createDefaultCategorySourceOrders(),
    ...overrides,
  }
}

function makeResult(
  title: string,
  opts: { tmdbId?: string, javCode?: string, source?: 'TMDB' | 'JustWatch' | 'StashDB' | 'NFO' } = {},
): MovieSourceResult {
  const source = opts.source ?? 'JustWatch'
  const uniqueIds = []
  if (opts.tmdbId)
    uniqueIds.push({ type: 'tmdb', value: opts.tmdbId, default: true })
  if (opts.javCode)
    uniqueIds.push({ type: 'jav', value: opts.javCode, default: true })
  return {
    provider: { id: source, name: source },
    sources: [source],
    movie: {
      title,
      year: '2024',
      uniqueIds,
    },
  }
}

function createMutableSource(
  sourceId: SourceId,
  initialItems: SourceEntryInput[],
  options: { stableNativeId?: boolean } = {},
): { source: FileSourcePort, setItems: (items: SourceEntryInput[]) => void } {
  let items = [...initialItems]
  const source: FileSourcePort = {
    sourceId,
    provider: options.stableNativeId === false ? 'webdav' : 'local',
    capabilities: {
      incrementalDelta: false,
      recursiveListing: true,
      stableNativeId: options.stableNativeId ?? true,
    },
    async listEntries() {
      return { items: [...items] }
    },
  }
  return {
    source,
    setItems(next) {
      items = [...next]
    },
  }
}

function makeVideoInput(
  nativeId: string,
  name: string,
  overrides: Partial<SourceEntryInput> = {},
): SourceEntryInput {
  return {
    nativeId,
    parentNativeId: 'dir_1',
    name,
    path: `/movies/${name}`,
    kind: 'video',
    sizeBytes: 2_000_000_000,
    modifiedAtMs: 1_760_000_000_000,
    contentHash: { algo: 'sha1', value: `sha_${nativeId}` },
    ...overrides,
  }
}

const nodeParseXml = (raw: string) => new new JSDOM().window.DOMParser().parseFromString(raw, 'text/xml')

function createStubScraper(
  handler: (req: { input: ScrapeInput, policy: ScrapePolicy, priority: number, signal: AbortSignal }) => Promise<ScrapeOutcome>,
): ScraperEngine {
  return {
    scrapeOne: handler,
    getSourceHealth: () => [],
    parseNfo: raw => parseNfo(raw, nodeParseXml),
    dispose: () => {},
  }
}

describe('@115master/media-library v2 engine & scheduler', () => {
  it('consumes cross-DB changes incrementally and recovers idempotently after crash before saveCursor', async () => {
    const srcId = createSourceId('local', 'nas')
    const indexStore = createMemoryFileIndexStore()
    const rawLibStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Inception.2010.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let failCursorOnce = true
    const store: MediaLibraryStore = new Proxy(rawLibStore, {
      get(target, prop, receiver) {
        if (prop === 'saveCursor') {
          return async (cursor: Parameters<MediaLibraryStore['saveCursor']>[0]) => {
            if (failCursorOnce) {
              failCursorOnce = false
              throw new Error('Simulated crash before saveCursor')
            }
            return target.saveCursor(cursor)
          }
        }
        const val = Reflect.get(target, prop, receiver)
        return typeof val === 'function' ? val.bind(target) : val
      },
    })

    const scraper = createStubScraper(async ({ input }) => ({
      status: 'matched',
      result: makeResult(input.identity.parsed.title || input.fileName, { tmdbId: '27205' }),
      matchedSource: 'JustWatch',
      elapsedMs: 15,
    }))

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })

    await expect(library.syncFromIndex(srcId)).rejects.toThrow(/Simulated crash/)
    expect(await rawLibStore.getCursor(srcId)).toBeUndefined()
    expect(await rawLibStore.getBinding(createFileUid(srcId, 'v1'))).toBeDefined()

    const res1 = await library.syncFromIndex(srcId)
    expect(res1.mode).toBe('reconcile')
    expect(res1.reason).toBe('no_cursor')
    expect((await rawLibStore.getCursor(srcId))?.lastSeq).toBe(res1.headSeq)

    setItems([
      makeVideoInput('v1', 'Inception.2010.mkv'),
      makeVideoInput('v2', 'Interstellar.2014.mkv'),
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const res2 = await library.syncFromIndex(srcId)
    expect(res2.mode).toBe('incremental')
    expect(res2.added).toBe(1)
    expect(await rawLibStore.listBindingUidsBySource(srcId)).toHaveLength(2)

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('auto-reconciles on change_log compaction gap and storeIncarnation reset', async () => {
    const srcId = createSourceId('local', 'gap')
    const indexStore = createMemoryFileIndexStore({ changeLogPolicy: { maxEvents: 100 } })
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Dune.2021.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 1 })),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })

    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    const initSync = await library.syncFromIndex(srcId)
    expect(initSync.mode).toBe('reconcile')

    setItems([
      makeVideoInput('v1', 'Dune.2021.mkv'),
      makeVideoInput('v2', 'Arrival.2016.mkv'),
      makeVideoInput('v3', 'Tenet.2020.mkv'),
      makeVideoInput('v4', 'Oppenheimer.2023.mkv'),
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await indexStore.pruneChangeLog(srcId, { maxEvents: 1 })

    const gapSync = await library.syncFromIndex(srcId)
    expect(gapSync.mode).toBe('reconcile')
    expect(gapSync.reason).toBe('compaction_gap')
    expect(await libStore.listBindingUidsBySource(srcId)).toHaveLength(4)

    await indexEngine.clearSource()
    setItems([makeVideoInput('v1', 'Dune.2021.mkv')])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const incSync = await library.syncFromIndex(srcId)
    expect(incSync.mode).toBe('reconcile')
    expect(incSync.reason).toBe('incarnation_changed')
    expect(incSync.markedMissing).toBe(3)

    library.dispose()
  })

  it('requeues unlocked videos on sidecar .nfo add/update and skips pinned_media / ignored overrides', async () => {
    const srcId = createSourceId('local', 'sidecar')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Alpha.2024.mkv', { parentNativeId: 'dir_a' }),
      makeVideoInput('v2', 'Beta.2024.mkv', { parentNativeId: 'dir_a' }),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_a' })

    const nfoXml = new TextEncoder().encode('<movie><title>本地NFO标题</title><year>2024</year><uniqueid type="tmdb" default="true">7777</uniqueid></movie>')
    const capabilities: FileCapabilitiesPort = {
      sidecar: {
        readBytes: async () => nfoXml,
      },
    }

    const seenInputs: ScrapeInput[] = []
    const scraper = createStubScraper(async ({ input, signal }) => {
      seenInputs.push(input)
      if (input.loadLocalNfo) {
        const movie = await input.loadLocalNfo(signal, {
          parseNfo: raw => parseNfo(raw, nodeParseXml),
          decodeNfoDocument: bytes => decodeNfoDocument(bytes, '', { parseXml: nodeParseXml }),
        })
        if (movie) {
          return {
            status: 'matched',
            result: { movie, provider: { id: 'NFO', name: 'NFO' }, sources: ['NFO'] },
            matchedSource: 'NFO',
            elapsedMs: 5,
          }
        }
      }
      return {
        status: 'matched',
        result: makeResult(input.identity.parsed.title || input.fileName, { tmdbId: '1001' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      capabilitiesFor: () => capabilities,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(200)

    const v1Uid = createFileUid(srcId, 'v1')
    const v2Uid = createFileUid(srcId, 'v2')
    expect((await library.getLocalRecordForFile(v1Uid)).binding?.matchedSource).toBe('JustWatch')

    const pinnedKey = createMediaKey('tmdb:movie:9999')
    await library.setManualOverride(v2Uid, { mode: 'pinned_media', mediaKey: pinnedKey, lockedAtMs: clock.now() })

    setItems([
      makeVideoInput('v1', 'Alpha.2024.mkv', { parentNativeId: 'dir_a' }),
      makeVideoInput('v2', 'Beta.2024.mkv', { parentNativeId: 'dir_a' }),
      {
        nativeId: 'nfo_1',
        parentNativeId: 'dir_a',
        name: 'Alpha.2024.nfo',
        path: '/movies/Alpha.2024.nfo',
        kind: 'nfo',
        sizeBytes: nfoXml.byteLength,
        modifiedAtMs: clock.now(),
      },
      {
        nativeId: 'nfo_2',
        parentNativeId: 'dir_a',
        name: 'Beta.2024.nfo',
        path: '/movies/Beta.2024.nfo',
        kind: 'nfo',
        sizeBytes: nfoXml.byteLength,
        modifiedAtMs: clock.now(),
      },
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_a' })
    const sidecarSync = await library.syncFromIndex(srcId)

    expect(sidecarSync.sidecarRequeued).toBe(1)
    await clock.advance(200)

    const v1After = await library.getLocalRecordForFile(v1Uid)
    expect(v1After.binding?.matchedSource).toBe('NFO')
    expect(v1After.record?.title).toBe('本地NFO标题')

    const v2After = await library.getLocalRecordForFile(v2Uid)
    expect(v2After.binding?.mediaKey).toBe(pinnedKey)
    expect(v2After.binding?.matchedSource).toBe('Manual')

    for (const input of seenInputs)
      expect('fileUid' in input).toBe(false)

    library.dispose()
  })

  it('handles rename, move, path-based move (previousUid override migration), and replace (pinned warning + clear derived)', async () => {
    const srcId = createSourceId('webdav', 'dav')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(
      srcId,
      [
        makeVideoInput('/a/MovieA.2024.1080p.mkv', 'MovieA.2024.1080p.mkv', {
          parentNativeId: '/a',
          path: '/a/MovieA.2024.1080p.mkv',
          contentHash: { algo: 'sha1', value: 'hash_a' },
        }),
        makeVideoInput('/a/MovieB.2024.mkv', 'MovieB.2024.mkv', {
          parentNativeId: '/a',
          path: '/a/MovieB.2024.mkv',
          contentHash: { algo: 'sha1', value: 'hash_b' },
        }),
        makeVideoInput('/ShowOne/S01E01.mkv', 'S01E01.mkv', {
          parentNativeId: '/ShowOne',
          path: '/ShowOne/S01E01.mkv',
          contentHash: { algo: 'sha1', value: 'hash_ep' },
        }),
      ],
      { stableNativeId: false },
    )
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const scrapeSpy = vi.fn(async ({ input }: { input: ScrapeInput }): Promise<ScrapeOutcome> => ({
      status: 'matched',
      result: makeResult(input.identity.parsed.title || input.fileName, { tmdbId: input.fileName }),
      matchedSource: 'JustWatch',
      elapsedMs: 10,
    }))

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(scrapeSpy),
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: '/' })
    await library.syncFromIndex(srcId)
    await clock.advance(300)

    const uidA = createFileUid(srcId, '/a/MovieA.2024.1080p.mkv')
    const uidB = createFileUid(srcId, '/a/MovieB.2024.mkv')
    expect(uidA).toBeTruthy()

    const pinnedKey = createMediaKey('tmdb:movie:555')
    await library.setManualOverride(uidB, { mode: 'pinned_media', mediaKey: pinnedKey, lockedAtMs: clock.now() })
    const bBefore = (await libStore.getBinding(uidB))!
    await libStore.upsertBindings([{
      ...bBefore,
      derived: {
        oshash: {
          value: '0123456789abcdef',
          sizeBytes: bBefore.fileSnapshot.sizeBytes,
          modifiedAtMs: bBefore.fileSnapshot.modifiedAtMs,
        },
      },
    }])

    const callsBefore = scrapeSpy.mock.calls.length

    setItems([
      makeVideoInput('/a/MovieA.2024.1080p.HDR.mkv', 'MovieA.2024.1080p.HDR.mkv', {
        parentNativeId: '/a',
        path: '/a/MovieA.2024.1080p.HDR.mkv',
        contentHash: { algo: 'sha1', value: 'hash_a' },
      }),
      makeVideoInput('/b/MovieB.2024.mkv', 'MovieB.2024.mkv', {
        parentNativeId: '/b',
        path: '/b/MovieB.2024.mkv',
        contentHash: { algo: 'sha1', value: 'hash_b' },
      }),
      makeVideoInput('/ShowTwo/S01E01.mkv', 'S01E01.mkv', {
        parentNativeId: '/ShowTwo',
        path: '/ShowTwo/S01E01.mkv',
        contentHash: { algo: 'sha1', value: 'hash_ep' },
      }),
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: '/' })
    await library.syncFromIndex(srcId)

    const uidANew = createFileUid(srcId, '/a/MovieA.2024.1080p.HDR.mkv')
    const uidBNew = createFileUid(srcId, '/b/MovieB.2024.mkv')
    const uidEpNew = createFileUid(srcId, '/ShowTwo/S01E01.mkv')

    expect((await libStore.getBinding(uidANew))?.status).toBe('matched')
    expect(await libStore.getBinding(uidB)).toBeUndefined()
    expect((await libStore.getBinding(uidBNew))?.mediaKey).toBe(pinnedKey)
    expect(await libStore.getOverride(uidB)).toBeUndefined()
    expect(await libStore.getOverride(uidBNew)).toMatchObject({ mode: 'pinned_media', mediaKey: pinnedKey })
    expect((await libStore.getBinding(uidEpNew))?.status).toBe('pending')

    await clock.advance(200)
    expect(scrapeSpy.mock.calls.length).toBe(callsBefore + 1)

    setItems([
      makeVideoInput('/a/MovieA.2024.1080p.HDR.mkv', 'MovieA.2024.1080p.HDR.mkv', {
        parentNativeId: '/a',
        path: '/a/MovieA.2024.1080p.HDR.mkv',
        contentHash: { algo: 'sha1', value: 'hash_a' },
      }),
      makeVideoInput('/b/MovieB.2024.mkv', 'MovieB.2024.mkv', {
        parentNativeId: '/b',
        path: '/b/MovieB.2024.mkv',
        sizeBytes: 9_999_999_999,
        modifiedAtMs: clock.now() + 5_000,
        contentHash: { algo: 'sha1', value: 'hash_b_4k_remux' },
      }),
      makeVideoInput('/ShowTwo/S01E01.mkv', 'S01E01.mkv', {
        parentNativeId: '/ShowTwo',
        path: '/ShowTwo/S01E01.mkv',
        contentHash: { algo: 'sha1', value: 'hash_ep' },
      }),
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: '/' })
    await library.syncFromIndex(srcId)

    const bAfterReplace = await libStore.getBinding(uidBNew)
    expect(bAfterReplace?.status).toBe('matched')
    expect(bAfterReplace?.mediaKey).toBe(pinnedKey)
    expect(bAfterReplace?.contentChangedWarning).toBe(true)
    expect(bAfterReplace?.derived).toBeUndefined()

    library.dispose()
  })

  it('omits computeOshash for regular TV (deduping 40 concurrent episodes into <= 1 request) and caches OSHASH only in MediaLibraryStore for OSHASH-enabled sources', async () => {
    const srcId = createSourceId('local', 'oshash')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()

    const episodes: SourceEntryInput[] = Array.from({ length: 40 }, (_, i) =>
      makeVideoInput(`ep_${i + 1}`, `庆余年.S01E${String(i + 1).padStart(2, '0')}.1080p.mkv`, {
        parentNativeId: 'tv_dir',
      }))
    const javItem = makeVideoInput('jav_1', 'SSIS-001.mp4', { parentNativeId: 'jav_dir' })

    const { source } = createMutableSource(srcId, [...episodes, javItem])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'root' })

    const computeOshashSpy = vi.fn(async () => 'fedcba9876543210')
    const tvScrapeSpy = vi.fn()
    const javScrapeSpy = vi.fn()

    const scraper = createStubScraper(async ({ input, signal }) => {
      if (input.identity.parsed.category === 'tv_episode') {
        expect(input.computeOshash).toBeUndefined()
        tvScrapeSpy()
        return {
          status: 'matched',
          result: makeResult('庆余年', { tmdbId: '95479' }),
          matchedSource: 'JustWatch',
          elapsedMs: 25,
        }
      }
      expect(input.computeOshash).toBeDefined()
      const hash = await input.computeOshash!(signal)
      javScrapeSpy(hash)
      return {
        status: 'matched',
        result: makeResult('SSIS-001', { javCode: 'SSIS-001', source: 'StashDB' }),
        matchedSource: 'StashDB',
        elapsedMs: 20,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      capabilitiesFor: () => ({ oshash: { computeOshash: computeOshashSpy } }),
      initialPolicy: makePolicy(1, {
        enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES, 'StashDB'],
      }),
      clock,
      autoSyncOnChanges: false,
    })

    await library.syncFromIndex(srcId)

    const results = await Promise.all(
      episodes.map(ep => library.requestForeground(createFileUid(srcId, ep.nativeId), 0)),
    )
    expect(tvScrapeSpy).toHaveBeenCalledTimes(1)
    expect(results.every(r => r.record?.title === '庆余年')).toBe(true)

    const javUid = createFileUid(srcId, 'jav_1')
    const javRes = await library.requestForeground(javUid, 0)
    expect(javRes.hit).toBe('scraped')
    expect(computeOshashSpy).toHaveBeenCalledTimes(1)
    expect(javScrapeSpy).toHaveBeenCalledWith('fedcba9876543210')

    const javBinding = await libStore.getBinding(javUid)
    expect(javBinding?.derived?.oshash?.value).toBe('fedcba9876543210')

    const indexEntry = await indexStore.getEntry(javUid)
    expect(indexEntry?.contentHash?.algo).toBe('sha1')
    expect(indexEntry?.ext).toBeUndefined()

    await library.enable()
    await library.retryItems([javUid])
    await clock.advance(200)
    expect(computeOshashSpy).toHaveBeenCalledTimes(1)

    library.dispose()
  })

  it('aggregates multi-version editions & multi-part videos and handles soft-delete restore + 2-phase GC', async () => {
    expect(extractEdition('Blade.Runner.1982.Final.Cut.2160p.REMUX.mkv')).toBe('Final Cut · REMUX · 4K')
    expect(extractEdition('Avatar.2009.Director\'s.Cut.mkv')).toBe('Director\'s Cut')
    expect(extractPartIndex('Lord.of.the.Rings.2003.CD1.mkv')).toBe(1)
    expect(extractPartIndex('Lord.of.the.Rings.2003.Part2.mkv')).toBe(2)
    expect(extractPartIndex('Dune.Part.Two.2024.mkv')).toBeUndefined()

    const srcId = createSourceId('local', 'versions')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_000_000)

    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Dune.2021.2160p.REMUX.CD1.mkv', { sizeBytes: 40_000_000_000 }),
      makeVideoInput('v2', 'Dune.2021.2160p.REMUX.CD2.mkv', { sizeBytes: 38_000_000_000 }),
      makeVideoInput('v3', 'Dune.2021.1080p.mkv', { sizeBytes: 12_000_000_000 }),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({
        status: 'matched',
        result: makeResult('沙丘', { tmdbId: '438631' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      })),
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await library.syncFromIndex(srcId)
    await clock.advance(300)

    const key = createMediaKey('tmdb:movie:438631')
    const group = await library.getMediaVersions(key)
    expect(group.totalCount).toBe(3)
    expect(group.presentCount).toBe(3)
    expect(group.versions.map(v => v.partIndex)).toEqual([undefined, 1, 2])
    expect(group.versions.find(v => v.partIndex === 1)?.edition).toBe('REMUX · 4K')

    const allGroups = await library.listVersionGroups({ sourceId: srcId })
    expect(allGroups).toHaveLength(1)

    setItems([])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await library.syncFromIndex(srcId)
    expect((await libStore.getBinding(createFileUid(srcId, 'v1')))?.presence).toBe('missing')

    await clock.advance(2 * 24 * 60 * 60 * 1000)
    setItems([makeVideoInput('v1', 'Dune.2021.2160p.REMUX.CD1.mkv', { sizeBytes: 40_000_000_000 })])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    const restoreSync = await library.syncFromIndex(srcId)
    expect(restoreSync.restored).toBe(1)
    expect((await libStore.getBinding(createFileUid(srcId, 'v1')))?.presence).toBe('present')
    expect((await libStore.getBinding(createFileUid(srcId, 'v1')))?.missingAtMs).toBeUndefined()

    setItems([])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await library.syncFromIndex(srcId)

    const gc1 = await library.runGc(clock.now() + DEFAULT_MISSING_GRACE_MS)
    expect(gc1.purgedBindings).toBe(3)
    expect(gc1.markedOrphans).toBe(1)
    expect(gc1.purgedRecords).toBe(0)

    const gc2 = await library.runGc(clock.now() + DEFAULT_MISSING_GRACE_MS + DEFAULT_ORPHAN_GRACE_MS)
    expect(gc2.purgedRecords).toBe(1)
    expect(await libStore.getRecord(key)).toBeUndefined()

    library.dispose()
  })

  it('groups the full library for the requested source and excludes missing bindings', async () => {
    const srcId = createSourceId('local', 'folder-summary')
    const otherSrcId = createSourceId('local', 'folder-summary-other')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_000_000)
    const { source } = createMutableSource(srcId, [])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 1 })),
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })
    const binding = (
      sourceId: SourceId,
      id: string,
      parentNativeId: string,
      status: 'matched' | 'pending' | 'failed',
      mediaKey?: string,
    ): MediaBinding => ({
      fileUid: createFileUid(sourceId, id),
      sourceId,
      fileSnapshot: {
        name: `${id}.mkv`,
        parentNativeId,
        path: `/${parentNativeId}/${id}.mkv`,
        sizeBytes: 1_000,
        modifiedAtMs: 1,
      },
      presence: 'present',
      parsedIdentity: { category: 'unknown', qualityTags: [], confidence: 'low' },
      qualityTags: [],
      status,
      ...(mediaKey ? { mediaKey: createMediaKey(mediaKey) } : {}),
      policyVersion: 1,
      retryCount: 0,
      updatedAtMs: 1,
    }) as unknown as MediaBinding
    const bindings: MediaBinding[] = []
    for (let i = 0; i < 505; i += 1) {
      const matched = i < 503
      bindings.push(binding(srcId, `big-${i}`, 'dir-big', matched ? 'matched' : 'pending', matched ? `tmdb:movie:${i % 4}` : undefined))
    }
    bindings.push(binding(srcId, 'small-matched', 'dir-small', 'matched', 'tmdb:movie:99'))
    bindings.push(binding(srcId, 'small-pending', 'dir-small', 'failed'))
    bindings.push(binding(otherSrcId, 'other-1', 'dir-other', 'matched', 'tmdb:movie:100'))
    bindings.push({
      ...binding(srcId, 'deleted', 'dir-deleted', 'matched', 'tmdb:movie:101'),
      presence: 'missing',
    })
    await libStore.upsertBindings(bindings)

    const readBindings = vi.spyOn(libStore, 'listBindingsBySource')
    const groups = await library.listVersionGroups({ sourceId: srcId })
    expect(readBindings).toHaveBeenCalledOnce()
    expect(groups.map(group => group.mediaKey)).toEqual([
      'tmdb:movie:0',
      'tmdb:movie:1',
      'tmdb:movie:2',
      'tmdb:movie:3',
      'tmdb:movie:99',
    ])
    library.dispose()
  })

  it.each([
    { allSourcesCooldown: false, limit: 0 },
    { allSourcesCooldown: false, limit: 1 },
    { allSourcesCooldown: true, limit: 1 },
  ])('bounds repeated source cooldown across restart without shortening it ($allSourcesCooldown, $limit)', async ({ allSourcesCooldown, limit }) => {
    const srcId = createSourceId('local', 'bounded')
    const clock = createVirtualClock(1_000_000)
    const store = createMemoryMediaLibraryStore()
    const { source } = createMutableSource(srcId, [makeVideoInput('v1', 'Example.2024.mkv')])
    const index = createFileIndexEngine({ source, store: createMemoryFileIndexStore(), now: clock.now })
    await index.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    const uid = createFileUid(srcId, 'v1')
    let calls = 0
    const open = () => createMediaLibraryEngine({
      indexReader: index.asReader(),
      store,
      scraper: createStubScraper(async () => {
        calls++
        if (calls === limit + 2)
          return { status: 'matched', result: makeResult('Example', { tmdbId: '13' }), matchedSource: 'JustWatch', elapsedMs: 1 }
        return { status: 'failed', failureReason: '来源暂不可用', allSourcesCooldown, retryAfterMs: 60_000, elapsedMs: 1 }
      }),
      initialPolicy: makePolicy(),
      clock,
      maxAutoRetries: limit,
      backgroundTickDelayMs: 10,
      autoSyncOnChanges: false,
    })
    const first = open()
    await first.enable()
    await first.syncFromIndex(srcId)
    await clock.advance(limit * 60_000 + 1000)
    expect(calls).toBe(limit + 1)
    expect(await first.retryItems([uid])).toBe(0)
    first.dispose()
    const second = open()
    await second.init()
    await clock.advance(180_000)
    expect(calls).toBe(limit + 1)
    expect((await store.getBinding(uid))?.retryNotBeforeMs).toBeUndefined()
    expect((await store.getBinding(uid))?.failureReason).toContain('自动续配已结束')
    expect(await second.retryItems([uid])).toBe(1)
    await clock.advance(100)
    expect(calls).toBe(limit + 2)
    expect((await store.getBinding(uid))?.status).toBe('matched')
    second.dispose()
  })

  it('sleeps without incrementing retryCount on allSourcesCooldown and persists retryNotBeforeMs across restarts', async () => {
    const srcId = createSourceId('local', 'backoff')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_000_000)

    const { source } = createMutableSource(srcId, [
      makeVideoInput('c1', 'CooldownMovie.2024.mkv'),
      makeVideoInput('f1', 'TransientFail.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let cooldownActive = true
    let transientShouldFail = true
    const attempts = { c1: 0, f1: 0 }

    const makeScraper = () => createStubScraper(async ({ input }) => {
      if (input.fileName.startsWith('CooldownMovie')) {
        attempts.c1 += 1
        if (cooldownActive) {
          return {
            status: 'failed',
            failureReason: '全源冷却中',
            allSourcesCooldown: true,
            retryAfterMs: 5_000,
            elapsedMs: 1,
          }
        }
        return {
          status: 'matched',
          result: makeResult('CooldownMovie', { tmdbId: '11' }),
          matchedSource: 'JustWatch',
          elapsedMs: 5,
        }
      }
      attempts.f1 += 1
      if (transientShouldFail) {
        return {
          status: 'failed',
          failureReason: '网络连接超时',
          elapsedMs: 10,
        }
      }
      return {
        status: 'matched',
        result: makeResult('TransientFail', { tmdbId: '22' }),
        matchedSource: 'JustWatch',
        elapsedMs: 5,
      }
    })

    const engine1 = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: makeScraper(),
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [60_000, 120_000],
      autoSyncOnChanges: false,
    })

    await engine1.enable()
    await engine1.syncFromIndex(srcId)
    await clock.advance(200)

    const c1Uid = createFileUid(srcId, 'c1')
    const f1Uid = createFileUid(srcId, 'f1')

    const c1Binding = await libStore.getBinding(c1Uid)
    expect(c1Binding?.status).toBe('failed')
    expect(c1Binding?.failureReason).toBe('全源冷却中')
    expect(c1Binding?.retryNotBeforeMs).toBeGreaterThan(clock.now())
    expect(c1Binding?.retryCount).toBe(0)

    const f1Binding = await libStore.getBinding(f1Uid)
    expect(f1Binding?.status).toBe('failed')
    expect(f1Binding?.retryCount).toBe(1)
    expect(f1Binding?.retryNotBeforeMs).toBeGreaterThan(clock.now())
    expect(await engine1.retryItems([c1Uid, f1Uid])).toBe(0)
    expect(await engine1.retryAllFailed()).toBe(0)
    expect((await libStore.getBinding(c1Uid))?.retryNotBeforeMs).toBe(c1Binding?.retryNotBeforeMs)
    expect((await libStore.getBinding(f1Uid))?.retryNotBeforeMs).toBe(f1Binding?.retryNotBeforeMs)

    engine1.dispose()
    expect(clock.activeTimers()).toBe(0)

    cooldownActive = false
    transientShouldFail = false

    let autoResume = false
    const engine2 = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: makeScraper(),
      canResumeSource: () => autoResume,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [60_000, 120_000],
      autoSyncOnChanges: false,
    })

    await engine2.init()
    await clock.advance(10_000)
    expect(attempts.c1).toBe(1)
    expect(await libStore.getBinding(c1Uid)).toMatchObject({ waitingForSource: true, retryCount: 0 })
    autoResume = true
    await engine2.resumeBackground()
    await clock.advance(100)
    expect((await libStore.getBinding(c1Uid))?.status).toBe('matched')
    expect(attempts.f1).toBe(1)

    await clock.advance(55_000)
    expect(attempts.f1).toBe(2)
    expect((await libStore.getBinding(f1Uid))?.status).toBe('matched')
    expect((await libStore.getBinding(f1Uid))?.retryCount).toBe(0)

    engine2.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('restores and runs the last scheduled auto retry when retryCount equals maxAutoRetries after restart', async () => {
    const srcId = createSourceId('local', 'last-retry-reload')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_200_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'LastRetry.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let calls = 0
    const scraper = createStubScraper(async () => {
      calls += 1
      if (calls === 1)
        return { status: 'failed', failureReason: '网络超时', elapsedMs: 10 }
      return {
        status: 'matched',
        result: makeResult('LastRetry', { tmdbId: '99' }),
        matchedSource: 'JustWatch',
        elapsedMs: 5,
      }
    })
    const makeEngine = () => createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [60_000],
      maxAutoRetries: 1,
      autoSyncOnChanges: false,
    })

    const uid = createFileUid(srcId, 'm1')
    const engine1 = makeEngine()
    await engine1.enable()
    await engine1.syncFromIndex(srcId)
    await clock.advance(50)

    const first = await libStore.getBinding(uid)
    expect(calls).toBe(1)
    expect(first).toMatchObject({ status: 'failed', retryCount: 1 })
    const retryAt = first!.retryNotBeforeMs!
    expect(retryAt).toBeGreaterThan(clock.now())
    expect(engine1.getSnapshot().counts).toMatchObject({ failed: 1, pending: 0, pendingRetry: 0, retrying: 1 })
    expect(deriveMediaLibraryDisplayState(engine1.getSnapshot())).toBe('retrying')

    engine1.dispose()
    const engine2 = makeEngine()
    await engine2.init()
    expect(engine2.getSnapshot().counts).toMatchObject({ failed: 1, retrying: 1 })
    expect(deriveMediaLibraryDisplayState(engine2.getSnapshot())).toBe('retrying')

    await clock.advance(Math.max(0, retryAt - clock.now() - 100))
    expect(calls).toBe(1)
    expect((await libStore.getBinding(uid))?.status).toBe('failed')

    await clock.advance(100 + 50)
    expect(calls).toBe(2)
    expect((await libStore.getBinding(uid))?.status).toBe('matched')
    expect((await libStore.getBinding(uid))?.retryCount).toBe(0)
    expect(engine2.getSnapshot().counts).toMatchObject({ matched: 1, failed: 0, retrying: 0 })
    expect(deriveMediaLibraryDisplayState(engine2.getSnapshot())).toBe('ready')

    engine2.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('clears retrying when the last scheduled auto retry exhausts maxAutoRetries', async () => {
    const srcId = createSourceId('local', 'retry-exhausted')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_300_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'Exhausted.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let calls = 0
    const scraper = createStubScraper(async () => {
      calls += 1
      return { status: 'failed', failureReason: '网络超时', elapsedMs: 10 }
    })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [30_000],
      maxAutoRetries: 1,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(50)

    const uid = createFileUid(srcId, 'm1')
    const first = await libStore.getBinding(uid)
    expect(calls).toBe(1)
    expect(first).toMatchObject({ status: 'failed', retryCount: 1 })
    const retryAt = first!.retryNotBeforeMs!
    expect(library.getSnapshot().counts).toMatchObject({ failed: 1, pending: 0, pendingRetry: 0, retrying: 1 })
    expect(library.getSnapshot().hasPendingWork).toBe(true)
    expect(deriveMediaLibraryDisplayState(library.getSnapshot())).toBe('retrying')

    await clock.advance(retryAt - clock.now() + 50)
    expect(calls).toBe(2)
    const exhausted = await libStore.getBinding(uid)
    expect(exhausted).toMatchObject({ status: 'failed', retryCount: 2 })
    expect(exhausted?.retryNotBeforeMs).toBeUndefined()
    expect(library.getSnapshot().counts).toMatchObject({ failed: 1, pending: 0, pendingRetry: 0, processed: 1, retrying: 0 })
    expect(library.getSnapshot().hasPendingWork).toBe(false)
    expect(deriveMediaLibraryDisplayState(library.getSnapshot())).toBe('ready')

    await clock.advance(10 * 60_000)
    expect(calls).toBe(2)

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('respects LeaderGuardPort and supports foreground preemption while background is paused', async () => {
    const srcId = createSourceId('local', 'leader')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let grantLeader: (() => void) | undefined
    const leaderGuard: LeaderGuardPort = {
      acquireLeader(_key, _signal, onGranted) {
        const leaderController = new AbortController()
        grantLeader = () => {
          void onGranted(leaderController.signal)
        }
        return () => {
          leaderController.abort()
        }
      },
    }

    const scrapeSpy = vi.fn(async (): Promise<ScrapeOutcome> => ({
      status: 'matched',
      result: makeResult('降临', { tmdbId: '329865' }),
      matchedSource: 'JustWatch',
      elapsedMs: 10,
    }))

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(scrapeSpy),
      leaderGuard,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(200)
    expect(library.getSnapshot().isLeader).toBe(false)
    expect(scrapeSpy).toHaveBeenCalledTimes(0)

    await library.pauseBackground()
    const fg = await library.requestForeground(createFileUid(srcId, 'v1'), 0)
    expect(fg.hit).toBe('scraped')
    expect(fg.record?.title).toBe('降临')
    expect(library.getSnapshot().backgroundPaused).toBe(true)

    const fg2 = await library.requestForeground(createFileUid(srcId, 'v1'), 0)
    expect(fg2.hit).toBe('local')
    expect(scrapeSpy).toHaveBeenCalledTimes(1)

    grantLeader?.()
    await clock.advance(50)
    expect(library.getSnapshot().isLeader).toBe(true)

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('persists the exact AVBase work after two misses and keeps ordinary movies on Cinemeta', async () => {
    const sourceId = createSourceId('local', 'fallback')
    const clock = createVirtualClock()
    const { source } = createMutableSource(sourceId, [
      makeVideoInput('code', 'demo0123.mp4'),
      makeVideoInput('film', 'Summer Lake.2022.[imdb-tt9000101].mkv'),
    ])
    const index = createFileIndexEngine({ source, store: createMemoryFileIndexStore(), now: clock.now })
    await index.syncFull({ id: 'root', sourceId, rootNativeId: 'root' })

    const requests: string[] = []
    const transport = async (url: string) => {
      requests.push(url)
      if (url.startsWith(CINEMETA_API_ORIGIN))
        return Response.json({ meta: { imdb_id: 'tt9000101', type: 'movie', name: 'Summer Lake', year: '2022' } })
      const detailUrl = `${AVBASE_ORIGIN}/works/studio:DEMO-123`
      if (url !== detailUrl && url !== `${AVBASE_ORIGIN}/works?q=DEMO-0123`)
        return new Response('', { status: 404 })
      const work = {
        id: 42,
        work_id: 'DEMO-123',
        prefix: 'studio',
        title: '演示作品',
        products: [{ image_url: 'https://pics.dmm.co.jp/demo/cover.jpg', iteminfo: { volume: '90' } }],
      }
      const pageProps = url === detailUrl ? { work } : { q: 'DEMO-0123', total: 1, works: [work] }
      const tags = url === detailUrl ? '<a href="/tags/1">剧情</a>' : ''
      return new Response(`<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps } })}</script>${tags}`)
    }
    const scraper = createScraperEngine({
      config: { getSnapshot: () => ({ javOrigins: DEFAULT_JAV_ORIGINS, stashDB: DEFAULT_STASHDB_CONFIG, thePornDB: DEFAULT_THEPORNDB_CONFIG }) },
      transports: { anonymous: transport, bounded: transport, credential: transport },
      parseHtml: raw => new JSDOM(raw).window.document,
      now: clock.now,
    })
    const library = createMediaLibraryEngine({
      indexReader: index.asReader(),
      store: createMemoryMediaLibraryStore(),
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['JavDB', 'JavBus', 'AVBase', 'Cinemeta'] }),
      clock,
      autoSyncOnChanges: false,
    })
    try {
      await library.enable()
      await library.syncFromIndex(sourceId)
      const codeFile = createFileUid(sourceId, 'code')
      await library.requestForeground(codeFile, 0)
      expect(await library.getLocalRecordForFile(codeFile)).toMatchObject({
        binding: { matchedSource: 'AVBase' },
        record: {
          mediaType: 'jav',
          ids: { javCode: 'DEMO-0123' },
          title: '演示作品',
          durationSec: 5400,
          genres: ['剧情'],
          sources: ['AVBase'],
          fieldSources: [{
            id: 'AVBase',
            detailUrl: `${AVBASE_ORIGIN}/works/studio:DEMO-123`,
            fields: expect.arrayContaining(['title', 'durationSec', 'backdrop', 'genres:0']),
          }],
          detailUrl: `${AVBASE_ORIGIN}/works/studio:DEMO-123`,
          backdrop: { source: 'AVBase', url: 'https://pics.dmm.co.jp/demo/cover.jpg' },
        },
      })
      const film = await library.requestForeground(createFileUid(sourceId, 'film'), 0)
      expect(film.record).toMatchObject({ title: 'Summer Lake', mediaType: 'movie', sources: ['Cinemeta'] })
      expect(requests).toEqual([
        `${DEFAULT_JAV_ORIGINS.JavDB}/search?q=DEMO-0123`,
        `${DEFAULT_JAV_ORIGINS.JavBus}/DEMO-0123`,
        `${AVBASE_ORIGIN}/works?q=DEMO-0123`,
        `${AVBASE_ORIGIN}/works/studio:DEMO-123`,
        `${CINEMETA_API_ORIGIN}/meta/movie/tt9000101.json`,
      ])
    }
    finally {
      library.dispose()
      scraper.dispose()
    }
  })

  it('coalesces 40 concurrent TV episodes into <= 1 external HTTP request through real ScraperEngine and supports custom_query override + single-video movie.nfo', async () => {
    const srcId = createSourceId('local', 'real-scraper')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()

    const episodes: SourceEntryInput[] = Array.from({ length: 40 }, (_, i) =>
      makeVideoInput(`s_ep_${i + 1}`, `Breaking.Bad.S01E${String(i + 1).padStart(2, '0')}.1080p.mkv`, {
        parentNativeId: 'bb_dir',
      }))
    const singleVideo = makeVideoInput('solo_1', 'MysteryFilm.2022.mkv', { parentNativeId: 'solo_dir' })
    const { source, setItems } = createMutableSource(srcId, [...episodes, singleVideo])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'root' })

    let httpCalls = 0
    const mockTransport = async (url: string) => {
      httpCalls += 1
      if (url.includes('tvmaze')) {
        return {
          status: 200,
          ok: true,
          headers: {},
          json: async () => ([
            {
              score: 1,
              show: {
                id: 169,
                name: 'Breaking Bad',
                premiered: '2008-01-20',
                externals: { imdb: 'tt0903747' },
                rating: { average: 9.2 },
                genres: ['Drama'],
              },
            },
          ]),
          text: async () => '',
        }
      }
      return {
        status: 200,
        ok: true,
        headers: {},
        json: async () => ([]),
        text: async () => '',
      }
    }

    const realScraper = createScraperEngine({
      config: {
        getSnapshot: () => ({
          javOrigins: { JavDB: 'https://javdb.com', JavBus: 'https://www.javbus.com' },
          stashDB: { endpoint: 'https://stashdb.org/graphql', apiKey: '' },
          thePornDB: { apiKey: '' },
        }),
      },
      transports: {
        anonymous: mockTransport as never,
        credential: mockTransport as never,
        bounded: mockTransport as never,
      },
      parseXml: nodeParseXml,
      now: clock.now,
    })

    const movieNfoBytes = new TextEncoder().encode('<movie><title>单视频目录NFO</title><year>2022</year><uniqueid type="imdb" default="true">tt1234567</uniqueid></movie>')
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: realScraper,
      capabilitiesFor: () => ({
        oshash: { computeOshash: async () => 'aaaaaaaaaaaaaaaa' },
        sidecar: { readBytes: async () => movieNfoBytes },
      }),
      initialPolicy: makePolicy(1, {
        enabledSources: ['TVmaze'],
      }),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)

    const results = await Promise.all(
      episodes.map(ep => library.requestForeground(createFileUid(srcId, ep.nativeId), 0)),
    )
    expect(httpCalls).toBe(1)
    expect(results.every(r => r.record?.title === 'Breaking Bad')).toBe(true)
    expect(results[0]?.record?.fieldSources).toEqual([{
      id: 'TVmaze',
      detailUrl: 'https://www.tvmaze.com/shows/169',
      fields: expect.arrayContaining(['title', 'primaryRating', 'releaseDate', 'genres:0']),
    }])

    setItems([
      ...episodes,
      singleVideo,
      {
        nativeId: 'solo_nfo',
        parentNativeId: 'solo_dir',
        name: 'movie.nfo',
        path: '/solo_dir/movie.nfo',
        kind: 'nfo',
        sizeBytes: movieNfoBytes.byteLength,
        modifiedAtMs: clock.now(),
      },
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'root' })
    const sidecarSync = await library.syncFromIndex(srcId)
    expect(sidecarSync.sidecarRequeued).toBe(1)
    await clock.advance(300)

    const soloUid = createFileUid(srcId, 'solo_1')
    const soloRes = await library.getLocalRecordForFile(soloUid)
    expect(soloRes.binding?.matchedSource).toBe('NFO')
    expect(soloRes.record?.title).toBe('单视频目录NFO')
    expect(soloRes.record?.fieldSources).toContainEqual({ id: 'NFO', fields: ['title', 'year'] })

    await library.setManualOverride(soloUid, {
      mode: 'custom_query',
      customTitle: 'Breaking Bad',
      customYear: 2008,
      lockedAtMs: clock.now(),
    })
    setItems([
      ...episodes,
      {
        ...singleVideo,
        sizeBytes: singleVideo.sizeBytes + 1024,
        modifiedAtMs: clock.now() + 1000,
        contentHash: { algo: 'sha1', value: 'sha_solo_v2' },
      },
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'root' })
    await library.syncFromIndex(srcId)
    expect((await library.getManualOverride(soloUid))?.mode).toBe('custom_query')
    expect((await libStore.getBinding(soloUid))?.status).toBe('pending')

    library.dispose()
    realScraper.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('triggers full reconcile when storeIncarnation changes between pages of paginated readChangesSince', async () => {
    const srcId = createSourceId('local', 'paged-inc')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Movie1.2021.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let interceptActive = false
    let pageCalls = 0
    const baseReader = indexEngine.asReader()
    const proxyReader: FileIndexReader = {
      getEntry: uid => baseReader.getEntry(uid),
      listSiblings: (target, kinds) => baseReader.listSiblings(target, kinds),
      listAllVideos: (s, cursor, limit) => baseReader.listAllVideos(s, cursor, limit),
      onChanges: listener => baseReader.onChanges(listener),
      async readChangesSince(s, afterSeq, limit): Promise<ChangeBatch> {
        const batch = await baseReader.readChangesSince(s, afterSeq, limit)
        if (interceptActive) {
          pageCalls += 1
          if (pageCalls === 1) {
            await indexEngine.clearSource()
            setItems([makeVideoInput('v_rebuilt', 'Rebuilt.2025.mkv')])
            await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
          }
        }
        return batch
      },
    }

    const library = createMediaLibraryEngine({
      indexReader: proxyReader,
      store: libStore,
      scraper: createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 1 })),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })

    await library.syncFromIndex(srcId)

    setItems([
      makeVideoInput('v1', 'Movie1.2021.mkv'),
      makeVideoInput('v2', 'Movie2.2022.mkv'),
      makeVideoInput('v3', 'Movie3.2023.mkv'),
    ])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    interceptActive = true
    const res = await library.syncFromIndex(srcId, { batchSize: 1 })
    expect(res.mode).toBe('reconcile')
    expect(res.reason).toBe('incarnation_changed')
    expect(res.storeIncarnation).toBe(await indexStore.getStoreIncarnation())
    expect((await libStore.getBinding(createFileUid(srcId, 'v_rebuilt')))?.presence).toBe('present')
    expect((await libStore.getBinding(createFileUid(srcId, 'v1')))?.presence).toBe('missing')

    library.dispose()
  })

  it('prevents in-flight foreground/background scrapes from overwriting concurrent manual_overrides and aborts active background scrape', async () => {
    const srcId = createSourceId('local', 'race-override')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('fg1', 'ForegroundRace.2024.mkv'),
      makeVideoInput('bg1', 'BackgroundRace.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let resolveFg!: (outcome: ScrapeOutcome) => void
    let bgSignal: AbortSignal | undefined
    let resolveBg!: (outcome: ScrapeOutcome) => void

    const scraper = createStubScraper(async ({ input, signal }) => {
      if (input.fileName.startsWith('ForegroundRace')) {
        return await new Promise<ScrapeOutcome>((resolve) => {
          resolveFg = resolve
        })
      }
      bgSignal = signal
      return await new Promise<ScrapeOutcome>((resolve, reject) => {
        resolveBg = resolve
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.syncFromIndex(srcId)
    const fgUid = createFileUid(srcId, 'fg1')
    const bgUid = createFileUid(srcId, 'bg1')
    const pinnedFgKey = createMediaKey('tmdb:movie:8888')
    const pinnedBgKey = createMediaKey('tmdb:movie:7777')

    const fgPromise = library.requestForeground(fgUid, 0)
    await Promise.resolve()
    await Promise.resolve()
    await library.setManualOverride(fgUid, {
      mode: 'pinned_media',
      mediaKey: pinnedFgKey,
      lockedAtMs: clock.now(),
    })
    resolveFg({
      status: 'matched',
      result: makeResult('StaleOnlineResult', { tmdbId: '1111' }),
      matchedSource: 'JustWatch',
      elapsedMs: 50,
    })
    await fgPromise

    const fgBinding = await libStore.getBinding(fgUid)
    expect(fgBinding?.mediaKey).toBe(pinnedFgKey)
    expect(fgBinding?.matchedSource).toBe('Manual')

    await library.enable()
    await clock.advance(20)
    expect(bgSignal).toBeDefined()
    expect(bgSignal?.aborted).toBe(false)

    await library.setManualOverride(bgUid, {
      mode: 'pinned_media',
      mediaKey: pinnedBgKey,
      lockedAtMs: clock.now(),
    })
    expect(bgSignal?.aborted).toBe(true)
    resolveBg({
      status: 'matched',
      result: makeResult('StaleBgResult', { tmdbId: '2222' }),
      matchedSource: 'JustWatch',
      elapsedMs: 50,
    })
    await clock.advance(50)

    const bgBinding = await libStore.getBinding(bgUid)
    expect(bgBinding?.mediaKey).toBe(pinnedBgKey)
    expect(bgBinding?.matchedSource).toBe('Manual')

    library.dispose()
  })

  it('returns the ordinary foreground miss while background title identity is pending and then persists its match', async () => {
    const srcId = createSourceId('local', 'background-title-identity')
    const uid = createFileUid(srcId, 'film')
    const store = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [makeVideoInput('film', 'The Glass Orchard (2020).mkv')])
    const index = createFileIndexEngine({ source, store: createMemoryFileIndexStore(), now: clock.now })
    await index.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'root' })
    let finish!: (result: ScrapeOutcome) => void
    const completeTitleIdentity = vi.fn(() => new Promise<ScrapeOutcome>((resolve) => {
      finish = resolve
    }))
    const scraper = createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 0, completeTitleIdentity }))
    const library = createMediaLibraryEngine({
      indexReader: index.asReader(),
      store,
      scraper,
      clock,
      initialPolicy: makePolicy(),
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })
    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(10)
    expect(completeTitleIdentity).toHaveBeenCalledTimes(1)
    expect(await library.requestForeground(uid, 0)).toMatchObject({ hit: 'unmatched' })
    expect(completeTitleIdentity).toHaveBeenCalledTimes(1)
    finish({ status: 'matched', result: makeResult('The Glass Orchard', { tmdbId: '1234' }), matchedSource: 'JustWatch', elapsedMs: 15 })
    await clock.advance(0)
    expect(await library.getLocalRecordForFile(uid)).toMatchObject({ record: { title: 'The Glass Orchard' } })
    library.dispose()
  })

  it('commits record for shared inFlightByDedupeKey waiter even when the leader aborts before completion', async () => {
    const srcId = createSourceId('local', 'waiter-commit')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('ep1', 'Severance.S01E01.1080p.mkv'),
      makeVideoInput('ep2', 'Severance.S01E02.1080p.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let resolveScrape!: (outcome: ScrapeOutcome) => void
    let scrapeCalls = 0
    const scraper = createStubScraper(async () => {
      scrapeCalls += 1
      return await new Promise<ScrapeOutcome>((resolve) => {
        resolveScrape = resolve
      })
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })

    await library.syncFromIndex(srcId)
    const ep1Uid = createFileUid(srcId, 'ep1')
    const ep2Uid = createFileUid(srcId, 'ep2')

    const leaderController = new AbortController()
    const p1 = library.requestForeground(ep1Uid, 0, { signal: leaderController.signal })
    await clock.advance(0)
    const p2 = library.requestForeground(ep2Uid, 0)
    await clock.advance(0)

    leaderController.abort(new Error('leader cancelled'))
    await expect(p1).rejects.toThrow(/leader cancelled/)

    resolveScrape({
      status: 'matched',
      result: makeResult('人生切割术', { tmdbId: '95396' }),
      matchedSource: 'JustWatch',
      elapsedMs: 30,
    })

    const res2 = await p2
    expect(scrapeCalls).toBe(1)
    expect(res2.hit).toBe('scraped')
    expect(res2.binding?.mediaKey).toBe(createMediaKey('tmdb:tv:95396'))
    const persistedRecord = await libStore.getRecord(res2.binding!.mediaKey!)
    expect(persistedRecord?.title).toBe('人生切割术')

    library.dispose()
  })

  it('waits for in-flight syncFromIndex during resetDerivedState and guards stale OSHASH cache write-back on concurrent replace', async () => {
    const srcId = createSourceId('local', 'boundary-guards')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('j1', 'SSIS-009.mp4', { sizeBytes: 1_000, modifiedAtMs: 1_000 }),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let resolveOshash!: (hash: string) => void
    const capabilities: FileCapabilitiesPort = {
      oshash: {
        computeOshash: async () => await new Promise<string>((resolve) => {
          resolveOshash = resolve
        }),
      },
    }

    const scraper = createStubScraper(async ({ input, signal }) => {
      await input.computeOshash?.(signal)
      return {
        status: 'matched',
        result: makeResult('SSIS-009', { javCode: 'SSIS-009', source: 'StashDB' }),
        matchedSource: 'StashDB',
        elapsedMs: 10,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      capabilitiesFor: () => capabilities,
      initialPolicy: makePolicy(1, { enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES, 'StashDB'] }),
      clock,
      autoSyncOnChanges: false,
    })

    await library.syncFromIndex(srcId)
    const j1Uid = createFileUid(srcId, 'j1')
    const fgPromise = library.requestForeground(j1Uid, 0)
    for (let i = 0; i < 6; i += 1)
      await Promise.resolve()

    setItems([makeVideoInput('j1', 'SSIS-009.mp4', { sizeBytes: 2_000, modifiedAtMs: 2_000, contentHash: { algo: 'sha1', value: 'sha_v2' } })])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await library.syncFromIndex(srcId)

    resolveOshash('stalehash1234567')
    await fgPromise

    const j1After = await libStore.getBinding(j1Uid)
    expect(j1After?.fileSnapshot.sizeBytes).toBe(2_000)
    expect(j1After?.derived?.oshash).toBeUndefined()
    expect(j1After?.status).toBe('pending')

    let releaseReadChanges!: () => void
    let blockNextRead = true
    const baseReader = indexEngine.asReader()
    const blockingReader: FileIndexReader = {
      getEntry: uid => baseReader.getEntry(uid),
      listSiblings: (target, kinds) => baseReader.listSiblings(target, kinds),
      listAllVideos: (s, cursor, limit) => baseReader.listAllVideos(s, cursor, limit),
      onChanges: listener => baseReader.onChanges(listener),
      async readChangesSince(s, afterSeq, limit) {
        if (blockNextRead) {
          blockNextRead = false
          await new Promise<void>((resolve) => {
            releaseReadChanges = resolve
          })
        }
        return baseReader.readChangesSince(s, afterSeq, limit)
      },
    }

    const library2 = createMediaLibraryEngine({
      indexReader: blockingReader,
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })

    const inFlightSync = library2.syncFromIndex(srcId)
    await Promise.resolve()
    await Promise.resolve()
    const resetPromise = library2.resetDerivedState({ keepManualOverrides: true })
    await Promise.resolve()
    releaseReadChanges()
    await Promise.all([inFlightSync, resetPromise])

    expect((await libStore.getCursor(srcId))?.storeIncarnation).toBe(await indexStore.getStoreIncarnation())
    expect((await libStore.getBinding(j1Uid))?.fileSnapshot.sizeBytes).toBe(2_000)

    library.dispose()
    library2.dispose()
  })

  it('skips cooled-down movie category to run anime and jav_code in parallel without HOL or 50ms spin, and advances idle sources while foreground P0 is active', async () => {
    const srcId = createSourceId('local', 'mixed-flow')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(1_000_000)

    const movieInputs = Array.from({ length: 12 }, (_, i) =>
      makeVideoInput(`m_${i}`, `Film${i}.2024.mkv`))
    const animeInput = makeVideoInput('a_1', '[SubsPlease] Sousou no Frieren - 01 [1080p].mkv')
    const javInput = makeVideoInput('j_1', 'SSIS-001.mp4')
    const fgMovieInput = makeVideoInput('fg_1', 'ForegroundBlock.2024.mkv')

    const { source } = createMutableSource(srcId, [...movieInputs, animeInput, javInput, fgMovieInput])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let movieCooldownUntil = clock.now() + 60_000
    let movieScrapeCalls = 0
    let activeParallel = 0
    let maxParallel = 0
    let resolveAnime!: (outcome: ScrapeOutcome) => void
    let resolveJav!: (outcome: ScrapeOutcome) => void
    let resolveFg!: (outcome: ScrapeOutcome) => void

    const scraper: ScraperEngine = {
      getSourceHealth: () => [
        { id: 'Douban', state: clock.now() < movieCooldownUntil ? 'open' : 'closed', health: clock.now() < movieCooldownUntil ? 'cooldown' : 'healthy', cooldownUntil: movieCooldownUntil, consecutiveFailures: 3 },
        { id: 'JustWatch', state: clock.now() < movieCooldownUntil ? 'open' : 'closed', health: clock.now() < movieCooldownUntil ? 'cooldown' : 'healthy', cooldownUntil: movieCooldownUntil, consecutiveFailures: 3 },
        { id: 'AniList', state: 'closed', health: 'healthy', consecutiveFailures: 0 },
        { id: 'JavDB', state: 'closed', health: 'healthy', consecutiveFailures: 0 },
      ],
      parseNfo: raw => parseNfo(raw, nodeParseXml),
      dispose: () => {},
      async scrapeOne({ input, priority }) {
        if (input.identity.parsed.category === 'movie') {
          if (priority === 0) {
            return await new Promise<ScrapeOutcome>((resolve) => {
              resolveFg = resolve
            })
          }
          movieScrapeCalls += 1
          return {
            status: 'failed',
            failureReason: '全源冷却中',
            allSourcesCooldown: true,
            retryAfterMs: 60_000,
            elapsedMs: 1,
          }
        }
        activeParallel += 1
        maxParallel = Math.max(maxParallel, activeParallel)
        try {
          if (input.identity.parsed.category === 'anime') {
            return await new Promise<ScrapeOutcome>((resolve) => {
              resolveAnime = resolve
            })
          }
          return await new Promise<ScrapeOutcome>((resolve) => {
            resolveJav = resolve
          })
        }
        finally {
          activeParallel -= 1
        }
      },
    }

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, {
        enabledSources: ['Douban', 'JustWatch', 'AniList', 'JavDB'],
        categoryOrders: {
          movie: ['Douban', 'JustWatch'],
          tv_episode: ['Douban', 'JustWatch'],
          anime: ['AniList'],
          jav_code: ['JavDB'],
        },
      }),
      clock,
      backgroundTickDelayMs: 50,
      maxBackgroundConcurrency: 4,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)

    await clock.advance(10)
    expect(movieScrapeCalls).toBe(0)
    expect(maxParallel).toBe(2)

    resolveAnime({
      status: 'matched',
      result: makeResult('葬送的芙莉莲', { tmdbId: '209867' }),
      matchedSource: 'AniList',
      elapsedMs: 20,
    })
    resolveJav({
      status: 'matched',
      result: makeResult('SSIS-001', { javCode: 'SSIS-001' }),
      matchedSource: 'JavDB',
      elapsedMs: 20,
    })
    await clock.advance(20)

    expect((await libStore.getBinding(createFileUid(srcId, 'a_1')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'j_1')))?.status).toBe('matched')
    await clock.advance(5_000)
    expect(movieScrapeCalls).toBe(0)

    movieCooldownUntil = 0
    const fgPromise = library.requestForeground(createFileUid(srcId, 'fg_1'), 0)
    await clock.advance(5)

    await library.retryItems([createFileUid(srcId, 'j_1')])
    await clock.advance(100)
    expect(resolveJav).toBeDefined()
    resolveJav({
      status: 'matched',
      result: makeResult('SSIS-001-Re', { javCode: 'SSIS-001' }),
      matchedSource: 'JavDB',
      elapsedMs: 10,
    })
    await clock.advance(20)
    expect((await libStore.getBinding(createFileUid(srcId, 'j_1')))?.status).toBe('matched')

    resolveFg({
      status: 'matched',
      result: makeResult('ForegroundBlock', { tmdbId: '9999' }),
      matchedSource: 'JustWatch',
      elapsedMs: 3_000,
    })
    await clock.advance(20)
    const fgResult = await fgPromise
    expect(fgResult.hit).toBe('scraped')

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('uses short 15s-60s backoff for queue_timeout failures instead of 5m+ schedule', async () => {
    const srcId = createSourceId('local', 'qt-backoff')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(2_000_000)

    const { source } = createMutableSource(srcId, [
      makeVideoInput('q1', 'QueueTimedOut.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const scraper = createStubScraper(async () => ({
      status: 'failed',
      failureReason: '排队等待超时',
      errorCode: 'queue_timeout',
      elapsedMs: 3_500,
    }))

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      fileBackoffScheduleMs: [5 * 60_000, 30 * 60_000],
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(20)

    const q1Binding = await libStore.getBinding(createFileUid(srcId, 'q1'))
    expect(q1Binding?.status).toBe('failed')
    expect(q1Binding?.retryCount).toBe(1)
    const delayMs = (q1Binding?.retryNotBeforeMs ?? 0) - clock.now()
    expect(delayMs).toBeGreaterThanOrEqual(15_000 - 20)
    expect(delayMs).toBeLessThanOrEqual(60_000)

    library.dispose()
  })

  it('settles queued bindings as observable cooldown failures, keeps counts/panel consistent, and recovers at retryNotBeforeMs', async () => {
    const srcId = createSourceId('local', 'cooldown-visible')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(3_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('j1', 'SSIS-001.mp4'),
      makeVideoInput('j2', 'SSIS-002.mp4'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let scrapeCalls = 0
    let cooldownUntil = 0
    const scraper: ScraperEngine = {
      ...createStubScraper(async ({ input }) => {
        scrapeCalls += 1
        if (scrapeCalls === 1) {
          cooldownUntil = clock.now() + 60_000
          return {
            status: 'failed',
            failureReason: 'JavDB触发风控冷却',
            allSourcesCooldown: true,
            retryAfterMs: 60_000,
            elapsedMs: 240,
          }
        }
        const code = input.fileName.includes('SSIS-001') ? 'SSIS-001' : 'SSIS-002'
        return {
          status: 'matched',
          result: makeResult(code, { javCode: code }),
          matchedSource: 'JavDB',
          elapsedMs: 10,
        }
      }),
      getSourceHealth: () => [
        {
          id: 'JavDB',
          state: cooldownUntil > clock.now() ? 'open' : 'closed',
          health: cooldownUntil > clock.now() ? 'cooldown' : 'healthy',
          ...(cooldownUntil > clock.now() ? { cooldownUntil } : {}),
          consecutiveFailures: cooldownUntil > clock.now() ? 1 : 0,
        },
      ],
    }

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['JavDB'] }),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [300_000],
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(50)

    const j1Uid = createFileUid(srcId, 'j1')
    const j2Uid = createFileUid(srcId, 'j2')
    const b1 = await libStore.getBinding(j1Uid)
    const b2 = await libStore.getBinding(j2Uid)

    expect(scrapeCalls).toBe(1)
    expect(b1?.status).toBe('failed')
    expect(b1?.failureReason).toBe('JavDB触发风控冷却')
    expect(b1?.retryCount).toBe(0)
    expect(b1?.elapsedMs).toBe(240)
    expect(b2?.status).toBe('failed')
    expect(b2?.failureReason).toBe('JavDB触发风控冷却')
    expect(b2?.retryCount).toBe(0)
    expect(b1?.retryNotBeforeMs).toBeDefined()
    expect(b2?.retryNotBeforeMs).toBe(b1?.retryNotBeforeMs)

    const snapshot = library.getSnapshot()
    expect(snapshot.counts).toMatchObject({ presentFiles: 2, failed: 2, pending: 0, processed: 2, pendingRetry: 0, retrying: 2 })
    expect(deriveMediaLibraryDisplayState(snapshot)).toBe('retrying')
    expect(computeMediaLibraryPercent(snapshot)).toBe(100)

    const retryAt = b1!.retryNotBeforeMs!
    await clock.advance(Math.max(0, retryAt - clock.now() - 1))
    expect(scrapeCalls).toBe(1)
    expect((await libStore.getBinding(j2Uid))?.status).toBe('failed')

    await clock.advance(1 + 100)
    expect(scrapeCalls).toBe(3)
    expect((await libStore.getBinding(j1Uid))?.status).toBe('matched')
    expect((await libStore.getBinding(j2Uid))?.status).toBe('matched')
    expect((await libStore.getBinding(j1Uid))?.retryCount).toBe(0)
    expect((await libStore.getBinding(j2Uid))?.failureReason).toBeUndefined()
    const recovered = library.getSnapshot()
    expect(recovered.counts).toMatchObject({ matched: 2, failed: 0, retrying: 0 })
    expect(deriveMediaLibraryDisplayState(recovered)).toBe('ready')

    library.dispose()
  })

  it('persists health-driven category cooldown on queued pending bindings and resumes after expiry', async () => {
    const srcId = createSourceId('local', 'health-cooldown')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(4_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'Arrival.2016.mkv'),
      makeVideoInput('m2', 'Dune.2021.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let sourceOpen = true
    const cooldownUntil = clock.now() + 60_000
    let scrapeCalls = 0
    const scraper: ScraperEngine = {
      ...createStubScraper(async ({ input }) => {
        scrapeCalls += 1
        const title = input.fileName.startsWith('Arrival') ? 'Arrival' : 'Dune'
        return {
          status: 'matched',
          result: makeResult(title, { tmdbId: title === 'Arrival' ? '329865' : '438631' }),
          matchedSource: 'Douban',
          elapsedMs: 20,
        }
      }),
      getSourceHealth: () => [
        { id: 'Douban', state: sourceOpen ? 'open' : 'closed', health: sourceOpen ? 'cooldown' : 'healthy', ...(sourceOpen ? { cooldownUntil } : {}), consecutiveFailures: sourceOpen ? 3 : 0 },
        { id: 'JustWatch', state: sourceOpen ? 'open' : 'closed', health: sourceOpen ? 'cooldown' : 'healthy', ...(sourceOpen ? { cooldownUntil } : {}), consecutiveFailures: sourceOpen ? 3 : 0 },
      ],
    }

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['Douban', 'JustWatch'] }),
      clock,
      backgroundTickDelayMs: 10,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(50)

    const m1Uid = createFileUid(srcId, 'm1')
    const m2Uid = createFileUid(srcId, 'm2')
    expect(scrapeCalls).toBe(0)
    for (const uid of [m1Uid, m2Uid]) {
      const binding = await libStore.getBinding(uid)
      expect(binding?.status).toBe('failed')
      expect(binding?.retryNotBeforeMs).toBe(cooldownUntil)
      expect(binding?.failureReason).toBe('豆瓣冷却中，稍后重试')
      expect(binding?.retryCount).toBe(0)
    }
    const snapshot = library.getSnapshot()
    expect(snapshot.counts).toMatchObject({ pending: 0, failed: 2, processed: 2, retrying: 2 })
    expect(deriveMediaLibraryDisplayState(snapshot)).toBe('retrying')
    expect(computeMediaLibraryPercent(snapshot)).toBe(100)

    sourceOpen = false
    await clock.advance(cooldownUntil - clock.now() + 100)
    expect(scrapeCalls).toBe(2)
    expect((await libStore.getBinding(m1Uid))?.status).toBe('matched')
    expect((await libStore.getBinding(m2Uid))?.status).toBe('matched')
    const recovered = library.getSnapshot()
    expect(recovered.counts).toMatchObject({ matched: 2, failed: 0, retrying: 0 })
    expect(deriveMediaLibraryDisplayState(recovered)).toBe('ready')

    library.dispose()
  })

  it('handles 5-minute retry followed by allSourcesCooldown without burning retryCount or faking timeout, then recovers', async () => {
    const srcId = createSourceId('local', 'five-minute-cooldown')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(5_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'Interstellar.2014.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let scrapeCalls = 0
    const scraper = createStubScraper(async () => {
      scrapeCalls += 1
      if (scrapeCalls === 1)
        return { status: 'failed', failureReason: '请求超时', matchedSource: 'IMDb', elapsedMs: 2_800 }
      if (scrapeCalls === 2) {
        return {
          status: 'failed',
          failureReason: 'Bangumi冷却中，稍后重试',
          allSourcesCooldown: true,
          retryAfterMs: 120_000,
          elapsedMs: 3,
        }
      }
      return {
        status: 'matched',
        result: makeResult('Interstellar', { tmdbId: '157336' }),
        matchedSource: 'JustWatch',
        elapsedMs: 25,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['Douban', 'JustWatch'] }),
      clock,
      backgroundTickDelayMs: 10,
      fileBackoffScheduleMs: [300_000, 1_800_000],
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(30)

    const uid = createFileUid(srcId, 'm1')
    const first = await libStore.getBinding(uid)
    expect(scrapeCalls).toBe(1)
    expect(first).toMatchObject({ status: 'failed', failureReason: '请求超时', retryCount: 1, elapsedMs: 2_800 })
    expect(library.getSnapshot().counts).toMatchObject({ failed: 1, pending: 0, pendingRetry: 0, retrying: 1 })
    expect(deriveMediaLibraryDisplayState(library.getSnapshot())).toBe('retrying')
    const fiveMinuteRetryAt = first!.retryNotBeforeMs!
    expect(fiveMinuteRetryAt).toBeGreaterThanOrEqual(clock.now() + 299_000)

    await clock.advance(fiveMinuteRetryAt - clock.now() + 20)
    const second = await libStore.getBinding(uid)
    expect(scrapeCalls).toBe(2)
    expect(second?.status).toBe('failed')
    expect(second?.failureReason).toBe('Bangumi冷却中，稍后重试')
    expect(second?.failureReason).not.toContain('超时')
    expect(second?.matchedSource).toBeUndefined()
    expect(second?.retryCount).toBe(1)
    expect(second?.elapsedMs).toBe(300_000)
    expect(library.getSnapshot().counts).toMatchObject({ failed: 1, retrying: 1 })
    expect(deriveMediaLibraryDisplayState(library.getSnapshot())).toBe('retrying')
    const cooldownRetryAt = second!.retryNotBeforeMs!
    expect(cooldownRetryAt - clock.now()).toBeGreaterThan(110_000)
    expect(cooldownRetryAt - clock.now()).toBeLessThanOrEqual(120_000)

    await clock.advance(cooldownRetryAt - clock.now() - 100)
    expect(scrapeCalls).toBe(2)

    await clock.advance(100 + 50)
    expect(scrapeCalls).toBe(3)
    const finalBinding = await libStore.getBinding(uid)
    expect(finalBinding?.status).toBe('matched')
    expect(finalBinding?.elapsedMs).toBe(420_000)
    expect(finalBinding?.retryCount).toBe(0)
    expect(finalBinding?.failureReason).toBeUndefined()
    expect(library.getSnapshot().counts).toMatchObject({ matched: 1, failed: 0, retrying: 0 })
    expect(deriveMediaLibraryDisplayState(library.getSnapshot())).toBe('ready')

    library.dispose()
  })

  it('admits single-source overflow work across categories in order and counts the wait', async () => {
    const srcId = createSourceId('local', 'serial-overflow')
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'Lake Harbor.2024.mkv'),
      makeVideoInput('s1', 'Forest Bridge.S02E03.2024.mkv'),
      makeVideoInput('m2', 'Glass Bridge.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: createMemoryFileIndexStore(), now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const starts: string[] = []
    const finishes: (() => void)[] = []
    const scraper = createStubScraper(async ({ input: { fileName } }) => {
      starts.push(fileName)
      await new Promise<void>(resolve => finishes.push(resolve))
      return { status: 'unmatched', elapsedMs: 0 }
    })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['Douban'] }),
      clock,
      autoSyncOnChanges: false,
    })
    try {
      const arrivedAt = clock.now()
      await library.enable()
      await library.syncFromIndex(srcId)
      await clock.advance(100)
      expect(starts).toHaveLength(1)
      finishes.shift()?.()
      await clock.advance(100)
      expect(starts).toHaveLength(2)
      finishes.shift()?.()
      await clock.advance(100)
      expect(starts).toHaveLength(3)
      finishes.shift()?.()
      await clock.advance(0)
      const bindings = await libStore.listAllBindings()
      expect(bindings).toHaveLength(3)
      for (const binding of bindings) {
        expect(binding.status).toBe('unmatched')
        expect(binding.elapsedMs).toBe(binding.scrapedAtMs! - arrivedAt)
      }
      expect(new Set(starts)).toEqual(new Set(bindings.map(row => row.fileSnapshot.name)))
    }
    finally {
      library.dispose()
    }
  })

  it('runs distinct movie keys concurrently instead of serializing behind the primary lookup source', async () => {
    const srcId = createSourceId('local', 'parallel-movies')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(5_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('m1', 'MovieAlpha.2024.mkv'),
      makeVideoInput('m2', 'MovieBeta.2024.mkv'),
      makeVideoInput('m3', 'MovieGamma.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let active = 0
    let maxActive = 0
    const pending: Array<() => void> = []
    const scraper = createStubScraper(async ({ input }) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        await new Promise<void>((resolve) => {
          pending.push(resolve)
        })
        return {
          status: 'matched',
          result: makeResult(input.identity.parsed.title ?? input.fileName, { tmdbId: input.fileName.length.toString() }),
          matchedSource: 'IMDb',
          elapsedMs: 30,
        }
      }
      finally {
        active -= 1
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(30)

    expect(maxActive).toBe(3)
    for (const resolve of pending.splice(0))
      resolve()
    await clock.advance(50)

    expect((await libStore.getBinding(createFileUid(srcId, 'm1')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'm2')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'm3')))?.status).toBe('matched')
    library.dispose()
  })

  it('caps non-overflow primary categories at their source concurrency so slow-paced sources do not pile up', async () => {
    const srcId = createSourceId('local', 'jav-category-cap')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('j1', 'SSIS-001.mp4'),
      makeVideoInput('j2', 'SSIS-002.mp4'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let calls = 0
    let active = 0
    let maxActive = 0
    const pending: Array<() => void> = []
    const scraper = createStubScraper(async ({ input }) => {
      calls += 1
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        await new Promise<void>((resolve) => {
          pending.push(resolve)
        })
        const code = input.fileName.includes('SSIS-001') ? 'SSIS-001' : 'SSIS-002'
        return {
          status: 'matched',
          result: makeResult(code, { javCode: code }),
          matchedSource: 'JavDB',
          elapsedMs: 20,
        }
      }
      finally {
        active -= 1
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(30)

    expect(calls).toBe(1)
    expect(maxActive).toBe(1)
    pending.splice(0).forEach(resolve => resolve())
    await clock.advance(50)
    expect(calls).toBe(2)
    expect(maxActive).toBe(1)
    pending.splice(0).forEach(resolve => resolve())
    await clock.advance(50)
    expect((await libStore.getBinding(createFileUid(srcId, 'j1')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'j2')))?.status).toBe('matched')
    library.dispose()
  })

  it('defers duplicate dedupe-key files so they do not occupy background slots while the leader lookup runs', async () => {
    const srcId = createSourceId('local', 'dedupe-slot-sharing')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(7_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('tv1', 'Same.Show.S01E01.2020.mkv'),
      makeVideoInput('tv2', 'Same.Show.S01E02.2020.mkv'),
      makeVideoInput('m1', 'Other.Movie.2020.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const startedCategories: string[] = []
    const pending: Array<() => void> = []
    const scraper = createStubScraper(async ({ input }) => {
      startedCategories.push(input.identity.parsed.category)
      await new Promise<void>((resolve) => {
        pending.push(resolve)
      })
      return {
        status: 'matched',
        result: makeResult(input.identity.parsed.title ?? input.fileName, { tmdbId: '12345' }),
        matchedSource: 'IMDb',
        elapsedMs: 25,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 10,
      maxBackgroundConcurrency: 2,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(30)

    expect(pending).toHaveLength(2)
    expect(startedCategories.sort()).toEqual(['movie', 'tv_episode'])

    for (const resolve of pending.splice(0))
      resolve()
    await clock.advance(80)

    expect(startedCategories.filter(category => category === 'tv_episode')).toHaveLength(1)
    expect((await libStore.getBinding(createFileUid(srcId, 'tv1')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'tv2')))?.status).toBe('matched')
    expect((await libStore.getBinding(createFileUid(srcId, 'm1')))?.status).toBe('matched')
    library.dispose()
  })

  it('keeps single-source cooldown per file when another enabled source is healthy so remaining bindings still process', async () => {
    const srcId = createSourceId('local', 'single-source-cooldown')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('c1', 'CooldownOne.2024.mkv'),
      makeVideoInput('c2', 'CooldownTwo.2024.mkv'),
      makeVideoInput('c3', 'HealthyFallback.2024.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const cooldownUntil = clock.now() + 60_000
    let scrapeCalls = 0
    const scraper: ScraperEngine = {
      ...createStubScraper(async ({ input }) => {
        scrapeCalls += 1
        if (scrapeCalls <= 2) {
          return {
            status: 'failed',
            failureReason: 'JustWatch冷却中，稍后重试',
            allSourcesCooldown: true,
            retryAfterMs: 60_000,
            elapsedMs: 2,
          }
        }
        return {
          status: 'matched',
          result: makeResult(input.identity.parsed.title ?? input.fileName, { tmdbId: '333' }),
          matchedSource: 'JustWatch',
          elapsedMs: 5,
        }
      }),
      getSourceHealth: () => [
        {
          id: 'Douban',
          state: 'open',
          health: 'cooldown',
          cooldownUntil,
          consecutiveFailures: 3,
        },
        {
          id: 'JustWatch',
          state: 'closed',
          health: 'healthy',
          consecutiveFailures: 0,
        },
      ],
    }

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(1, { enabledSources: ['Douban', 'JustWatch'] }),
      clock,
      backgroundTickDelayMs: 5,
      maxBackgroundConcurrency: 1,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(200)

    expect(scrapeCalls).toBe(3)
    const bindings = await Promise.all(
      ['c1', 'c2', 'c3'].map(nativeId => libStore.getBinding(createFileUid(srcId, nativeId))),
    )
    expect(bindings.filter(binding => binding?.status === 'matched')).toHaveLength(1)
    const failed = bindings.filter(binding => binding?.status === 'failed')
    expect(failed).toHaveLength(2)
    for (const binding of failed) {
      expect(binding?.failureReason).toBe('JustWatch冷却中，稍后重试')
      expect(binding?.retryCount).toBe(0)
      expect((binding?.retryNotBeforeMs ?? 0) - clock.now()).toBeGreaterThan(50_000)
    }

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('resolves parent directory names for movie/tv/anime identities missing year, season, or title and persists the enriched identity', async () => {
    const srcId = createSourceId('local', 'parent-dir-identity')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_500_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('tv_no_year', '一箱情缘.S01E01.mkv', { parentNativeId: 'folder_tv_year' }),
      makeVideoInput('tv_no_season', '星港纪事 - EP01 - 1080p.mkv', { parentNativeId: 'folder_tv_season' }),
      makeVideoInput('movie_no_year', '雾港来信.mkv', { parentNativeId: 'folder_movie_year' }),
      makeVideoInput('movie_with_year', '已有年份.2021.mkv', { parentNativeId: 'folder_with_year' }),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const parentsByNativeId: Record<string, readonly string[] | undefined> = {
      folder_tv_year: ['www.98T.la@一箱情缘 (2024)'],
      folder_tv_season: ['Season 5', '星港纪事 (2015)'],
      folder_movie_year: ['雾港来信 (2019)'],
      folder_with_year: ['已有年份 (2021)'],
    }
    const resolverCalls: string[] = []
    const seenInputs = new Map<string, ScrapeInput>()
    const scraper = createStubScraper(async ({ input }) => {
      seenInputs.set(input.fileName, input)
      const base = makeResult(input.identity.parsed.title ?? input.fileName)
      return {
        status: 'matched',
        result: {
          ...base,
          movie: {
            ...base.movie,
            ...(input.identity.parsed.year !== undefined ? { year: String(input.identity.parsed.year) } : {}),
          },
        },
        matchedSource: 'JustWatch',
        elapsedMs: 8,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      resolveParentDirNames: async (_sourceId, parentNativeId) => {
        resolverCalls.push(parentNativeId)
        return parentsByNativeId[parentNativeId]
      },
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(300)

    const tvYearInput = seenInputs.get('一箱情缘.S01E01.mkv')
    expect(tvYearInput?.parentDirNames).toEqual(['www.98T.la@一箱情缘 (2024)'])
    expect(tvYearInput?.identity.parsed).toMatchObject({
      category: 'tv_episode',
      title: '一箱情缘',
      year: 2024,
      season: 1,
      episode: 1,
    })
    const tvYear = await libStore.getBinding(createFileUid(srcId, 'tv_no_year'))
    expect(tvYear?.status).toBe('matched')
    expect(tvYear?.parsedIdentity).toMatchObject({ title: '一箱情缘', year: 2024, season: 1, episode: 1 })
    expect(tvYear?.dedupeQueryKey).toBe('tv:一箱情缘:2024:s1')

    const tvSeasonInput = seenInputs.get('星港纪事 - EP01 - 1080p.mkv')
    expect(tvSeasonInput?.parentDirNames).toEqual(['Season 5', '星港纪事 (2015)'])
    expect(tvSeasonInput?.identity.parsed).toMatchObject({
      category: 'tv_episode',
      title: '星港纪事',
      year: 2015,
      season: 5,
      episode: 1,
    })
    const tvSeason = await libStore.getBinding(createFileUid(srcId, 'tv_no_season'))
    expect(tvSeason?.status).toBe('matched')
    expect(tvSeason?.parsedIdentity).toMatchObject({ year: 2015, season: 5, episode: 1 })
    expect(tvSeason?.dedupeQueryKey).toBe('tv:星港纪事:2015:s5')

    const movieInput = seenInputs.get('雾港来信.mkv')
    expect(movieInput?.parentDirNames).toEqual(['雾港来信 (2019)'])
    expect(movieInput?.identity.parsed).toMatchObject({ category: 'movie', title: '雾港来信', year: 2019 })
    const movie = await libStore.getBinding(createFileUid(srcId, 'movie_no_year'))
    expect(movie?.status).toBe('matched')
    expect(movie?.parsedIdentity).toMatchObject({ title: '雾港来信', year: 2019 })
    expect(movie?.dedupeQueryKey).toBe('movie:雾港来信:2019')

    expect(seenInputs.get('已有年份.2021.mkv')?.identity.parsed).toMatchObject({ title: '已有年份', year: 2021 })
    expect(resolverCalls).not.toContain('folder_with_year')
    expect(resolverCalls).toEqual(expect.arrayContaining(['folder_tv_year', 'folder_tv_season', 'folder_movie_year']))

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('resolves parent directory for unknown episodic filenames while skipping unrelated unknown files, then year-fills the matched record', async () => {
    const srcId = createSourceId('local', 'unknown-episodic-parent')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_700_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('trunk_1', 'www.98T.la@1 (1).mp4', { parentNativeId: 'folder_trunk' }),
      makeVideoInput('trunk_2', 'www.98T.la@1 (2).mp4', { parentNativeId: 'folder_trunk' }),
      makeVideoInput('cn_ep', '第3集.mp4', { parentNativeId: 'folder_trunk' }),
      makeVideoInput('bare_number', '1.mp4', { parentNativeId: 'folder_bare', path: '/1.mp4' }),
      makeVideoInput('camera', 'IMG_20240101_123456.mp4', { parentNativeId: 'folder_camera' }),
      makeVideoInput('screen_record', '录屏2024.mp4', { parentNativeId: 'folder_screen' }),
      makeVideoInput('digits_only', '12345.mp4', { parentNativeId: 'folder_digits' }),
      makeVideoInput('conflict', 'ABC-123 海上来信 第二话 [字幕].wmv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const parentsByNativeId: Record<string, readonly string[] | undefined> = {
      folder_trunk: ['www.98T.la@一箱情缘'],
      folder_bare: ['www.98T.la@一箱情缘'],
      folder_camera: ['Camera'],
      folder_screen: ['ScreenRecord'],
      folder_digits: ['李式剧集'],
    }
    const resolverCalls: string[] = []
    const scrapedInputs: ScrapeInput[] = []
    const scraper = createStubScraper(async ({ input }) => {
      scrapedInputs.push(input)
      return {
        status: 'matched',
        result: makeResult(input.identity.parsed.title ?? input.fileName),
        matchedSource: 'JustWatch',
        elapsedMs: 5,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      resolveParentDirNames: async (_sourceId, parentNativeId) => {
        resolverCalls.push(parentNativeId)
        return parentsByNativeId[parentNativeId]
      },
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(500)

    expect(resolverCalls).toContain('folder_trunk')
    for (const [nativeId, episode] of [['trunk_1', 1], ['trunk_2', 2]] as const) {
      const binding = await libStore.getBinding(createFileUid(srcId, nativeId))
      expect(binding?.status).toBe('matched')
      expect(binding?.parsedIdentity).toMatchObject({
        category: 'tv_episode',
        title: '一箱情缘',
        year: 2024,
        season: 1,
        episode,
      })
      expect(binding?.season).toBe(1)
      expect(binding?.episode).toBe(episode)
      expect(binding?.dedupeQueryKey).toBe('tv:一箱情缘:2024:s1')
      const record = binding?.mediaKey ? await libStore.getRecord(binding.mediaKey) : undefined
      expect(record?.year).toBe(2024)
    }
    const persisted = await libStore.findRecordByDedupeKey('tv:一箱情缘::s1')
    expect(persisted).toBeDefined()
    expect(persisted?.year).toBe(2024)

    const cnEp = await libStore.getBinding(createFileUid(srcId, 'cn_ep'))
    expect(cnEp?.status).toBe('matched')
    expect(cnEp?.parsedIdentity).toMatchObject({
      category: 'tv_episode',
      title: '一箱情缘',
      year: 2024,
      episode: 3,
    })
    expect(cnEp?.episode).toBe(3)

    for (const folder of ['folder_bare', 'folder_camera', 'folder_screen', 'folder_digits'])
      expect(resolverCalls).not.toContain(folder)
    for (const nativeId of ['bare_number', 'camera', 'screen_record', 'digits_only', 'conflict']) {
      const binding = await libStore.getBinding(createFileUid(srcId, nativeId))
      expect(binding?.parsedIdentity.category).toBe('unknown')
      expect(binding?.status).toBe('unmatched')
    }
    expect((await libStore.getBinding(createFileUid(srcId, 'conflict')))?.failureReason).toContain('番号和季集')
    expect(scrapedInputs).toHaveLength(2)

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('matches all episodes through one shared bilingual altTitle lookup without producing cooldown failures', async () => {
    const srcId = createSourceId('local', 'bilingual-alt-title')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_800_000)
    const episodes = Array.from({ length: 23 }, (_, index) => index + 1)
    const { source } = createMutableSource(
      srcId,
      episodes.map(ep => makeVideoInput(
        `bi_${ep}`,
        `示例剧.ExampleShow.EP${String(ep).padStart(2, '0')}.mkv`,
        { parentNativeId: 'folder_bilingual' },
      )),
    )
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const scrapedInputs: ScrapeInput[] = []
    const scraper = createStubScraper(async ({ input }) => {
      scrapedInputs.push(input)
      return {
        status: 'matched',
        result: makeResult('示例剧'),
        matchedSource: 'Douban',
        elapsedMs: 5,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      resolveParentDirNames: async () => ['示例剧 (2006)'],
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    for (let i = 0; i < 40; i += 1)
      await clock.advance(25)

    const bindings = await Promise.all(episodes.map(ep => libStore.getBinding(createFileUid(srcId, `bi_${ep}`))))
    expect(bindings.filter(binding => binding?.status === 'matched')).toHaveLength(23)
    expect(bindings.filter(binding => binding?.status === 'failed')).toHaveLength(0)
    const cooldownFailed = bindings.filter(binding =>
      binding?.status === 'failed' && /冷却|风控/.test(binding.failureReason ?? ''),
    )
    expect(cooldownFailed).toHaveLength(0)
    for (const binding of bindings)
      expect(binding?.dedupeQueryKey).toBe('tv:示例剧:2006:s1')

    expect(scrapedInputs).toHaveLength(1)
    expect(scrapedInputs[0]?.identity.parsed).toMatchObject({
      category: 'tv_episode',
      title: '示例剧',
      altTitle: 'ExampleShow',
      year: 2006,
      season: 1,
    })

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('recovers a failed no-year episode once siblings resolve parent context and match a year record', async () => {
    const srcId = createSourceId('local', 'bilingual-late-parent')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(6_900_000)
    const epInput = (ep: number) => makeVideoInput(
      `bi_late_${ep}`,
      `ExampleShowEP${String(ep).padStart(2, '0')}.mkv`,
      { parentNativeId: 'folder_bilingual_late' },
    )
    const { source, setItems } = createMutableSource(srcId, [epInput(1)])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let resolverCalls = 0
    const scrapedInputs: ScrapeInput[] = []
    const scraper = createStubScraper(async ({ input }) => {
      scrapedInputs.push(input)
      if (input.fileName === 'ExampleShowEP01.mkv' && scrapedInputs.length === 1) {
        return { status: 'failed', failureReason: '请求超时', matchedSource: 'IMDb', elapsedMs: 5000 }
      }
      return {
        status: 'matched',
        result: {
          ...makeResult('示例剧'),
          movie: { ...makeResult('示例剧').movie, year: '2006' },
        },
        matchedSource: 'Bangumi',
        elapsedMs: 5,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      resolveParentDirNames: async () => {
        resolverCalls += 1
        return resolverCalls <= 2 ? [] : ['示例剧 (2006)']
      },
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    for (let i = 0; i < 40; i += 1)
      await clock.advance(25)

    const failedFirst = await libStore.getBinding(createFileUid(srcId, 'bi_late_1'))
    expect(failedFirst?.status).toBe('failed')
    expect(failedFirst?.failureReason).toBe('请求超时')
    expect(failedFirst?.dedupeQueryKey).toBe('tv:exampleshow::s1')

    const episodes = Array.from({ length: 22 }, (_, index) => index + 2)
    setItems([epInput(1), ...episodes.map(ep => epInput(ep))])
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    await library.syncFromIndex(srcId)
    for (let i = 0; i < 120; i += 1)
      await clock.advance(25)

    expect(resolverCalls).toBe(3)
    const bindings = await Promise.all(
      [1, ...episodes].map(ep => libStore.getBinding(createFileUid(srcId, `bi_late_${ep}`))),
    )
    expect(bindings.filter(binding => binding?.status === 'matched')).toHaveLength(23)
    expect(bindings.filter(binding => binding?.status === 'failed')).toHaveLength(0)
    expect(bindings.filter(binding => /冷却|风控/.test(binding?.failureReason ?? ''))).toHaveLength(0)
    for (const binding of bindings) {
      expect(binding?.parsedIdentity).toMatchObject({ category: 'tv_episode', title: 'ExampleShow', year: 2006, season: 1 })
      expect(binding?.dedupeQueryKey).toBe('tv:exampleshow:2006:s1')
    }
    expect(scrapedInputs).toHaveLength(2)

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('fills missing parsedIdentity.year from a matched 4-digit record year and keeps dedupeQueryKey consistent', async () => {
    const srcId = createSourceId('local', 'matched-year-fill')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(8_000_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('fill', '无年份电影.mkv'),
      makeVideoInput('fill_dup', '无年份电影.1080p.mkv'),
      makeVideoInput('fill_with_year', '无年份电影.2024.mkv'),
      makeVideoInput('keep', '核准年份.2021.mkv'),
      makeVideoInput('unmatched', '未命中电影.mkv'),
      makeVideoInput('failed', '失败电影.mkv'),
      makeVideoInput('invalid_year', '无效年份电影.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const onlineTitles: string[] = []
    const scraper = createStubScraper(async ({ input }) => {
      onlineTitles.push(input.fileName)
      if (input.fileName.startsWith('未命中电影'))
        return { status: 'unmatched', failureReason: '无命中来源', elapsedMs: 3 }
      if (input.fileName.startsWith('失败电影'))
        return { status: 'failed', failureReason: '网络错误', elapsedMs: 3 }
      if (input.fileName.startsWith('无效年份电影')) {
        return {
          status: 'matched',
          result: {
            ...makeResult('无效年份电影'),
            movie: { title: '无效年份电影', year: '24' },
          },
          matchedSource: 'JustWatch',
          elapsedMs: 4,
        }
      }
      return {
        status: 'matched',
        result: makeResult(input.identity.parsed.title ?? input.fileName),
        matchedSource: 'JustWatch',
        elapsedMs: 4,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      maxBackgroundConcurrency: 1,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(300)

    const fillUid = createFileUid(srcId, 'fill')
    const fillBinding = await libStore.getBinding(fillUid)
    expect(fillBinding?.status).toBe('matched')
    expect(fillBinding?.parsedIdentity.year).toBe(2024)
    expect(fillBinding?.dedupeQueryKey).toBe('movie:无年份电影:2024')
    const fillRecord = await libStore.getRecord(fillBinding!.mediaKey!)
    expect(fillRecord?.year).toBe(2024)
    expect(fillRecord?.dedupeQueryKey).toBe('movie:无年份电影:')

    for (const nativeId of ['fill_dup', 'fill_with_year']) {
      const duplicate = await libStore.getBinding(createFileUid(srcId, nativeId))
      expect(duplicate?.status).toBe('matched')
      expect(duplicate?.parsedIdentity.year).toBe(2024)
      expect(duplicate?.dedupeQueryKey).toBe('movie:无年份电影:2024')
      expect(duplicate?.mediaKey).toBe(fillBinding?.mediaKey)
    }
    expect(onlineTitles.filter(name => name.startsWith('无年份电影'))).toHaveLength(1)

    const keepBinding = await libStore.getBinding(createFileUid(srcId, 'keep'))
    expect(keepBinding?.status).toBe('matched')
    expect(keepBinding?.parsedIdentity.year).toBe(2021)
    expect(keepBinding?.dedupeQueryKey).toBe('movie:核准年份:2021')

    const unmatchedBinding = await libStore.getBinding(createFileUid(srcId, 'unmatched'))
    expect(unmatchedBinding?.status).toBe('unmatched')
    expect(unmatchedBinding?.parsedIdentity.year).toBeUndefined()
    expect(unmatchedBinding?.dedupeQueryKey).toBe('movie:未命中电影:')

    const failedBinding = await libStore.getBinding(createFileUid(srcId, 'failed'))
    expect(failedBinding?.status).toBe('failed')
    expect(failedBinding?.parsedIdentity.year).toBeUndefined()
    expect(failedBinding?.dedupeQueryKey).toBe('movie:失败电影:')

    const invalidBinding = await libStore.getBinding(createFileUid(srcId, 'invalid_year'))
    expect(invalidBinding?.status).toBe('matched')
    expect(invalidBinding?.parsedIdentity.year).toBeUndefined()

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('does not reuse an arbitrary local record when the filename has no year and two same-title films exist', async () => {
    const srcId = createSourceId('local', 'same-title-records')
    const store = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('original', 'Copper Harbor.2005.mkv'),
      makeVideoInput('remake', 'Copper Harbor.2015.mkv'),
      makeVideoInput('original-copy', 'Copper Harbor.2005.1080p.mkv'),
      makeVideoInput('no-year', 'Copper Harbor.mkv'),
    ])
    const index = createFileIndexEngine({ source, store: createMemoryFileIndexStore(), now: clock.now })
    await index.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
    const queried: string[] = []
    const library = createMediaLibraryEngine({
      indexReader: index.asReader(),
      store,
      clock,
      initialPolicy: makePolicy(),
      autoSyncOnChanges: false,
      scraper: createStubScraper(async ({ input }) => {
        queried.push(input.fileName)
        const year = input.identity.parsed.year
        if (!year)
          return { status: 'unmatched', elapsedMs: 0 }
        const result = makeResult('Copper Harbor', { tmdbId: String(year) })
        return { status: 'matched', result: { ...result, movie: { ...result.movie, year: String(year) } }, matchedSource: 'JustWatch', elapsedMs: 0 }
      }),
    })

    try {
      for (const [id, year] of [['original', 2005], ['remake', 2015], ['original-copy', 2005]] as const) {
        const result = await library.requestForeground(createFileUid(srcId, id))
        expect(result.binding?.mediaKey).toBe(createMediaKey(`tmdb:movie:${year}`))
      }
      const ambiguous = await library.requestForeground(createFileUid(srcId, 'no-year'))
      expect(ambiguous.binding).toMatchObject({ status: 'unmatched' })
      expect(ambiguous.binding?.mediaKey).toBeUndefined()
      expect(queried).toEqual(['Copper Harbor.2005.mkv', 'Copper Harbor.2015.mkv', 'Copper Harbor.mkv'])
    }
    finally {
      library.dispose()
    }
  })

  it('isolates dedupe keys and records across seasons while sharing same-season episode lookups', async () => {
    const srcId = createSourceId('local', 'season-dedupe-isolation')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock(7_500_000)
    const { source } = createMutableSource(srcId, [
      makeVideoInput('s5e1', '风骚律师.S05E01.2015.mkv'),
      makeVideoInput('s5e2', '风骚律师.S05E02.2015.mkv'),
      makeVideoInput('s6e1', '风骚律师.S06E01.2015.mkv'),
      makeVideoInput('s6e2', '风骚律师.S06E02.2015.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const onlineSeasons: number[] = []
    const scraper = createStubScraper(async ({ input }) => {
      const season = input.identity.parsed.season ?? 0
      onlineSeasons.push(season)
      return {
        status: 'matched',
        result: {
          provider: { id: 'JustWatch', name: 'JustWatch' },
          sources: ['JustWatch'],
          movie: {
            title: `风骚律师 第${season}季`,
            year: '2015',
            uniqueIds: [{ type: 'douban', value: `900${season}` }],
          },
        },
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      }
    })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      maxBackgroundConcurrency: 1,
      autoSyncOnChanges: false,
    })

    await library.enable()
    await library.syncFromIndex(srcId)
    await clock.advance(300)

    expect([...onlineSeasons].sort()).toEqual([5, 6])
    expect(onlineSeasons).toHaveLength(2)

    const s5e1 = await libStore.getBinding(createFileUid(srcId, 's5e1'))
    const s5e2 = await libStore.getBinding(createFileUid(srcId, 's5e2'))
    const s6e1 = await libStore.getBinding(createFileUid(srcId, 's6e1'))
    const s6e2 = await libStore.getBinding(createFileUid(srcId, 's6e2'))
    expect(s5e1?.dedupeQueryKey).toBe('tv:风骚律师:2015:s5')
    expect(s5e2?.dedupeQueryKey).toBe('tv:风骚律师:2015:s5')
    expect(s6e1?.dedupeQueryKey).toBe('tv:风骚律师:2015:s6')
    expect(s6e2?.dedupeQueryKey).toBe('tv:风骚律师:2015:s6')
    expect(s5e1?.mediaKey).toBe(createMediaKey('douban:9005'))
    expect(s5e2?.mediaKey).toBe(createMediaKey('douban:9005'))
    expect(s6e1?.mediaKey).toBe(createMediaKey('douban:9006'))
    expect(s6e2?.mediaKey).toBe(createMediaKey('douban:9006'))
    expect(s5e1?.mediaKey).not.toBe(s6e1?.mediaKey)

    expect((await libStore.getRecord(createMediaKey('douban:9005')))?.title).toBe('风骚律师 第5季')
    expect((await libStore.getRecord(createMediaKey('douban:9006')))?.title).toBe('风骚律师 第6季')

    library.dispose()
    expect(clock.activeTimers()).toBe(0)
  })

  it('coalesces concurrent init and enable initialization so they share one settings read', async () => {
    const srcId = createSourceId('local', 'init-coalesce')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    let settingsCalls = 0
    let releaseSettings!: () => void
    const settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    const originalGetSettings = libStore.getSettings.bind(libStore)
    const getSettingsSpy = vi.spyOn(libStore, 'getSettings').mockImplementation(async () => {
      settingsCalls += 1
      await settingsGate
      return originalGetSettings()
    })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 0 })),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })
    try {
      const initPromise = library.init()
      for (let i = 0; i < 5; i += 1)
        await Promise.resolve()
      expect(settingsCalls).toBe(1)

      const enablePromise = library.enable()
      for (let i = 0; i < 5; i += 1)
        await Promise.resolve()
      expect(settingsCalls).toBe(1)

      releaseSettings()
      await Promise.all([initPromise, enablePromise])
      expect(settingsCalls).toBe(1)
      expect(library.getSnapshot().enabled).toBe(true)
      expect(await libStore.getSettings()).toMatchObject({ enabled: true, backgroundPaused: false })
    }
    finally {
      getSettingsSpy.mockRestore()
      library.dispose()
    }
  })

  it('serializes snapshot reads so an older counts read cannot overwrite a newer update', async () => {
    const srcId = createSourceId('local', 'snapshot-order')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const scraper = createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 0 }))
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })
    await library.init()

    const empty = await libStore.getCounts()
    const oldCounts: LibraryCounts = { ...empty, totalFiles: 7, presentFiles: 7, matched: 7, processed: 7 }
    const newCounts: LibraryCounts = { ...empty, totalFiles: 9, presentFiles: 9, matched: 9, processed: 9 }
    let resolveFirst!: (counts: LibraryCounts) => void
    let countCalls = 0
    const getCountsSpy = vi.spyOn(libStore, 'getCounts').mockImplementation(() => {
      countCalls += 1
      if (countCalls === 1) {
        return new Promise<LibraryCounts>((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve(newCounts)
    })
    try {
      const first = library.updateSourcePolicy(makePolicy(2))
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve()
        if (countCalls > 0)
          break
      }
      expect(countCalls).toBe(1)

      const second = library.updateSourcePolicy(makePolicy(3))
      for (let i = 0; i < 10; i += 1)
        await Promise.resolve()

      resolveFirst(oldCounts)
      await Promise.all([first, second])

      expect(library.getSnapshot().counts.totalFiles).toBe(9)
      expect(library.getSnapshot().counts.matched).toBe(9)
    }
    finally {
      getCountsSpy.mockRestore()
      library.dispose()
    }
  })

  it('emits syncing false after an empty file-index sync completes', async () => {
    const srcId = createSourceId('local', 'empty-sync')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({ status: 'unmatched', elapsedMs: 0 })),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })
    const emittedSyncing: boolean[] = []
    library.subscribe((snapshot) => {
      emittedSyncing.push(snapshot.syncing)
    })
    try {
      await library.init()
      await library.syncFromIndex(srcId)
      expect(library.getSnapshot().syncing).toBe(false)
      expect(library.getSnapshot().hasPendingWork).toBe(false)
      expect(emittedSyncing.at(-1)).toBe(false)

      await library.syncFromIndex(srcId)
      expect(library.getSnapshot().syncing).toBe(false)
      expect(emittedSyncing.at(-1)).toBe(false)
    }
    finally {
      library.dispose()
    }
    expect(clock.activeTimers()).toBe(0)
  })

  it('keeps totalKnown false for foreground-only bindings until full index sync completes and supports frozen progress denominators', async () => {
    const srcId = createSourceId('local', 'progress-known')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Inception.2010.mkv'),
      makeVideoInput('v2', 'Interstellar.2014.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async ({ input }) => ({
        status: 'matched',
        result: makeResult(input.fileName.replace(/\.[^.]+$/, ''), { tmdbId: '1234' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      })),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })
    try {
      await library.init()
      const fg = await library.requestForeground(createFileUid(srcId, 'v1'), 0)
      expect(fg.hit).toBe('scraped')

      const before = await library.init()
      expect(before.counts.presentFiles).toBe(1)
      expect(before.totalKnown).toBe(false)
      expect(computeMediaLibraryPercent(before)).toBeUndefined()

      await library.syncFromIndex(srcId)
      const after = library.getSnapshot()
      expect(after.totalKnown).toBe(true)
      expect(after.counts.presentFiles).toBe(2)
      expect(computeMediaLibraryPercent(after)).toBe(50)

      const frozen: typeof after = {
        ...after,
        progressTotal: 4,
        counts: { ...after.counts, totalFiles: 4, presentFiles: 4 },
      }
      expect(computeMediaLibraryPercent(frozen)).toBe(25)
    }
    finally {
      library.dispose()
    }
    expect(clock.activeTimers()).toBe(0)
  })

  it('cancels and waits for in-flight foreground scrapes during resetDerivedState so late results cannot repopulate the library', async () => {
    const srcId = createSourceId('local', 'reset-foreground')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Dune.2021.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let resolveScrape!: (outcome: ScrapeOutcome) => void
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let scrapeSignal: AbortSignal | undefined
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async ({ signal }) => {
        scrapeSignal = signal
        markStarted()
        return await new Promise<ScrapeOutcome>((resolve) => {
          resolveScrape = resolve
        })
      }),
      initialPolicy: makePolicy(),
      clock,
      autoSyncOnChanges: false,
    })
    try {
      await library.init()
      await library.syncFromIndex(srcId)
      const v1Uid = createFileUid(srcId, 'v1')
      const fgPromise = library.requestForeground(v1Uid, 0)
      await started

      let resetDone = false
      const resetPromise = library.resetDerivedState({ keepManualOverrides: false, resync: false })
      void resetPromise.then(() => {
        resetDone = true
      })
      for (let i = 0; i < 8; i += 1)
        await Promise.resolve()
      expect(scrapeSignal?.aborted).toBe(true)
      expect(resetDone).toBe(false)

      const blocked = await library.requestForeground(v1Uid, 0)
      expect(blocked.hit).toBe('failed')

      resolveScrape({
        status: 'matched',
        result: makeResult('Dune', { tmdbId: '438631' }),
        matchedSource: 'JustWatch',
        elapsedMs: 20,
      })
      const [fgResult] = await Promise.all([fgPromise, resetPromise])
      expect(fgResult.hit).toBe('failed')
      expect(fgResult.failureReason).toBe('影库已更新')
      expect(await libStore.listAllBindings()).toEqual([])
      expect(await libStore.listAllRecords()).toEqual([])
      expect(library.getSnapshot().totalKnown).toBe(false)
    }
    finally {
      library.dispose()
    }
    expect(clock.activeTimers()).toBe(0)
  })

  it('resumes background scheduling after another tab pauses then resumes through persisted settings', async () => {
    const srcId = createSourceId('local', 'multi-tab-pause')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let grantLeaderA: (() => void) | undefined
    const guardA: LeaderGuardPort = {
      acquireLeader(_key, _signal, onGranted) {
        const controller = new AbortController()
        grantLeaderA = () => {
          void onGranted(controller.signal)
        }
        return () => controller.abort()
      },
    }
    const guardB: LeaderGuardPort = {
      acquireLeader() {
        return () => {}
      },
    }
    const scrapeSpy = vi.fn(async (): Promise<ScrapeOutcome> => ({
      status: 'matched',
      result: makeResult('降临', { tmdbId: '329865' }),
      matchedSource: 'JustWatch',
      elapsedMs: 10,
    }))
    const scraper = createStubScraper(scrapeSpy)
    const tabA = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      leaderGuard: guardA,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })
    const tabB = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      leaderGuard: guardB,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    try {
      await tabA.enable()
      await tabA.syncFromIndex(srcId)
      await tabB.init()
      await tabB.pauseBackground()
      await tabA.init()
      grantLeaderA?.()
      for (let i = 0; i < 20; i += 1)
        await Promise.resolve()
      await clock.advance(30)
      expect(scrapeSpy).not.toHaveBeenCalled()

      await tabB.resumeBackground()
      await tabA.init()
      await clock.advance(60)
      expect(scrapeSpy).toHaveBeenCalledTimes(1)
      const binding = await libStore.getBinding(createFileUid(srcId, 'v1'))
      expect(binding?.status).toBe('matched')
      expect(tabA.getSnapshot().backgroundPaused).toBe(false)
    }
    finally {
      tabA.dispose()
      tabB.dispose()
    }
  })

  it('runs pending background work when a follower takes over after previously observing pause', async () => {
    const srcId = createSourceId('local', 'takeover-pause')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let grantLeader: (() => void) | undefined
    const leaderGuard: LeaderGuardPort = {
      acquireLeader(_key, _signal, onGranted) {
        const controller = new AbortController()
        grantLeader = () => {
          void onGranted(controller.signal)
        }
        return () => controller.abort()
      },
    }
    const scrapeSpy = vi.fn(async (): Promise<ScrapeOutcome> => ({
      status: 'matched',
      result: makeResult('降临', { tmdbId: '329865' }),
      matchedSource: 'JustWatch',
      elapsedMs: 10,
    }))
    await libStore.saveSettings({
      key: 'config',
      enabled: true,
      backgroundPaused: true,
      policyVersion: 1,
      updatedAtMs: clock.now(),
    })
    const follower = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(scrapeSpy),
      leaderGuard,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    try {
      await follower.init()
      await libStore.saveSettings({
        key: 'config',
        enabled: true,
        backgroundPaused: false,
        policyVersion: 1,
        updatedAtMs: clock.now(),
      })
      await follower.init()
      await follower.syncFromIndex(srcId)
      grantLeader?.()
      for (let i = 0; i < 20; i += 1)
        await Promise.resolve()
      await clock.advance(80)
      expect(scrapeSpy).toHaveBeenCalledTimes(1)
      const binding = await libStore.getBinding(createFileUid(srcId, 'v1'))
      expect(binding?.status).toBe('matched')
    }
    finally {
      follower.dispose()
    }
  })

  it('requeues a foreground-preempted video after cancellation and retries it in background', async () => {
    const srcId = createSourceId('local', 'foreground-cancel-requeue')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let calls = 0
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const scraper = createStubScraper(async ({ signal }) => {
      calls += 1
      if (calls === 1) {
        markStarted()
        await new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          }, { once: true })
        })
      }
      return {
        status: 'matched',
        result: makeResult('降临', { tmdbId: '329865' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      }
    })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    try {
      await library.enable()
      await library.syncFromIndex(srcId)
      const controller = new AbortController()
      const fgPromise = library.requestForeground(createFileUid(srcId, 'v1'), 0, { signal: controller.signal })
      await started
      controller.abort()
      await expect(fgPromise).rejects.toBeTruthy()

      await clock.advance(80)
      expect(calls).toBe(2)
      const binding = await libStore.getBinding(createFileUid(srcId, 'v1'))
      expect(binding?.status).toBe('matched')
    }
    finally {
      library.dispose()
    }
  })

  it('requeues a failed foreground scrape with backoff so background auto-retry recovers it', async () => {
    const srcId = createSourceId('local', 'foreground-failed-requeue')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })

    let calls = 0
    const scraper = createStubScraper(async () => {
      calls += 1
      if (calls === 1)
        return { status: 'failed', failureReason: '网络错误', elapsedMs: 5 }
      return {
        status: 'matched',
        result: makeResult('降临', { tmdbId: '329865' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      }
    })
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper,
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    try {
      await library.enable()
      await library.syncFromIndex(srcId)
      const fg = await library.requestForeground(createFileUid(srcId, 'v1'), 0)
      expect(fg.hit).toBe('failed')
      expect(fg.binding?.status).toBe('failed')
      expect(fg.binding?.retryNotBeforeMs).toBe(clock.now() + 5 * 60_000)

      await clock.advance(4 * 60_000)
      expect(calls).toBe(1)
      await clock.advance(2 * 60_000)
      expect(calls).toBe(2)
      const binding = await libStore.getBinding(createFileUid(srcId, 'v1'))
      expect(binding?.status).toBe('matched')
    }
    finally {
      library.dispose()
    }
  })

  it('runs throttled GC automatically on leader sync and persists cleanup summary', async () => {
    const srcId = createSourceId('local', 'auto-gc')
    const indexStore = createMemoryFileIndexStore()
    const libStore = createMemoryMediaLibraryStore()
    const clock = createVirtualClock()
    const { source, setItems } = createMutableSource(srcId, [
      makeVideoInput('v1', 'Arrival.2016.mkv'),
    ])
    const indexEngine = createFileIndexEngine({ source, store: indexStore, now: clock.now })
    const gcSpy = vi.spyOn(libStore, 'gcMissingAndOrphans')
    const library = createMediaLibraryEngine({
      indexReader: indexEngine.asReader(),
      store: libStore,
      scraper: createStubScraper(async () => ({
        status: 'matched',
        result: makeResult('降临', { tmdbId: '329865' }),
        matchedSource: 'JustWatch',
        elapsedMs: 10,
      })),
      initialPolicy: makePolicy(),
      clock,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })

    try {
      await library.enable()
      await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
      await library.syncFromIndex(srcId)
      await clock.advance(100)
      const v1Uid = createFileUid(srcId, 'v1')
      expect((await libStore.getBinding(v1Uid))?.status).toBe('matched')
      const gcCallsAfterFirstSync = gcSpy.mock.calls.length
      expect(gcCallsAfterFirstSync).toBeGreaterThan(0)

      setItems([])
      await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
      await library.syncFromIndex(srcId)
      expect((await libStore.getBinding(v1Uid))?.presence).toBe('missing')

      await clock.advance(DEFAULT_MISSING_GRACE_MS + 1_000)
      await indexEngine.syncFull({ id: 'root', sourceId: srcId, rootNativeId: 'dir_1' })
      await library.syncFromIndex(srcId)
      expect(await libStore.getBinding(v1Uid)).toBeUndefined()
      expect(library.getSnapshot().lastGcResult?.purgedBindings).toBeGreaterThanOrEqual(1)
      expect(library.getSnapshot().lastGcAtMs).toBe(clock.now())
      expect((await libStore.getSettings())?.lastGcAtMs).toBe(clock.now())

      await clock.advance(DEFAULT_ORPHAN_GRACE_MS + 1_000)
      await library.syncFromIndex(srcId)
      expect(library.getSnapshot().lastGcResult?.purgedRecords).toBeGreaterThanOrEqual(1)
      expect(await libStore.listAllRecords()).toEqual([])
    }
    finally {
      library.dispose()
      gcSpy.mockRestore()
    }
  })
})
