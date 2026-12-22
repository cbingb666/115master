import type { FileSourcePort, SourceEntryInput } from '@115master/file-index'
import type { MovieSourceResult, ScrapePolicy, ScraperEngine } from '@115master/movie-source'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createFileIndexEngine, createFileUid, createSourceId } from '@115master/file-index'
import { createSqliteFileIndexStore } from '@115master/file-index/sqlite'
import { createDefaultCategorySourceOrders, decodeNfoDocument, DEFAULT_KEY_FREE_MOVIE_SOURCES, parseNfo } from '@115master/movie-source'
import { describe, expect, it, vi } from 'vitest'
import { createMediaLibraryEngine } from './engine.ts'
import { createSqliteMediaLibraryStore } from './sqliteStore.ts'
import { createMediaKey } from './types.ts'

function makePolicy(): ScrapePolicy {
  return {
    version: 1,
    nfoEnabled: true,
    enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES, 'StashDB'],
    categoryOrders: createDefaultCategorySourceOrders(),
  }
}

function makeMovieResult(title: string, id: string, source: 'JustWatch' | 'StashDB' = 'JustWatch'): MovieSourceResult {
  return {
    provider: { id, name: source },
    sources: [source],
    movie: {
      title,
      year: '2024',
      uniqueIds: [{ type: source === 'StashDB' ? 'jav' : 'tmdb', value: id, default: true }],
    },
  }
}

describe('dual independent node:sqlite integration (file-index.sqlite + media-library.sqlite)', () => {
  it('runs multi-source sync, derived OSHASH isolation, resetDerivedState zero-rescan rebuild, index DB recreation, and physical library DB deletion', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'ml-dual-sqlite-'))
    const indexDbPath = join(workDir, 'file-index.sqlite')
    const libraryDbPath = join(workDir, 'media-library.sqlite')

    try {
      const localSrcId = createSourceId('local', 'disk1')
      const davSrcId = createSourceId('webdav', 'dav1')

      let localItems: SourceEntryInput[] = [
        {
          nativeId: 'ino_1',
          parentNativeId: 'dir_movies',
          name: 'Dune.Part.Two.2024.2160p.REMUX.mkv',
          path: '/movies/Dune.Part.Two.2024.2160p.REMUX.mkv',
          kind: 'video',
          sizeBytes: 60_000_000_000,
          modifiedAtMs: 1_760_000_000_000,
          contentHash: { algo: 'sha1', value: 'sha_dune' },
        },
        {
          nativeId: 'ino_2',
          parentNativeId: 'dir_jav',
          name: 'SSIS-001.mp4',
          path: '/jav/SSIS-001.mp4',
          kind: 'video',
          sizeBytes: 5_000_000_000,
          modifiedAtMs: 1_760_000_000_000,
        },
      ]

      const davItems: SourceEntryInput[] = [
        {
          nativeId: '/dav/Arrival.2016.mkv',
          parentNativeId: '/dav',
          name: 'Arrival.2016.mkv',
          path: '/dav/Arrival.2016.mkv',
          kind: 'video',
          sizeBytes: 8_000_000_000,
          modifiedAtMs: 1_760_000_000_000,
          contentHash: { algo: 'sha1', value: 'sha_arrival' },
        },
      ]

      const localSource: FileSourcePort = {
        sourceId: localSrcId,
        provider: 'local',
        capabilities: { incrementalDelta: false, recursiveListing: true, stableNativeId: true },
        listEntries: vi.fn(async () => ({ items: [...localItems] })),
      }

      const davSource: FileSourcePort = {
        sourceId: davSrcId,
        provider: 'webdav',
        capabilities: { incrementalDelta: false, recursiveListing: true, stableNativeId: false },
        listEntries: vi.fn(async () => ({ items: [...davItems] })),
      }

      let indexStore = createSqliteFileIndexStore(new DatabaseSync(indexDbPath))
      let libStore = createSqliteMediaLibraryStore(new DatabaseSync(libraryDbPath))

      let localIndex = createFileIndexEngine({ source: localSource, store: indexStore })
      const davIndex = createFileIndexEngine({ source: davSource, store: indexStore })

      const oshashSpy = vi.fn(async () => '1122334455667788')
      const scraper: ScraperEngine = {
        scrapeOne: async ({ input, signal }) => {
          if (input.loadLocalNfo) {
            const movie = await input.loadLocalNfo(signal, {
              parseNfo: raw => parseNfo(raw),
              decodeNfoDocument: bytes => decodeNfoDocument(bytes),
            })
            if (movie) {
              return {
                status: 'matched',
                result: { movie, provider: { id: 'NFO', name: 'NFO' }, sources: ['NFO'] },
                matchedSource: 'NFO',
                elapsedMs: 2,
              }
            }
          }
          if (input.computeOshash)
            await input.computeOshash(signal)
          if (input.identity.parsed.category === 'jav_code') {
            return {
              status: 'matched',
              result: makeMovieResult('SSIS-001 作品', 'SSIS-001', 'StashDB'),
              matchedSource: 'StashDB',
              elapsedMs: 5,
            }
          }
          const title = input.identity.parsed.title || input.fileName
          const id = title.toLowerCase().includes('dune') ? '693134' : '329865'
          return {
            status: 'matched',
            result: makeMovieResult(title, id),
            matchedSource: 'JustWatch',
            elapsedMs: 5,
          }
        },
        getSourceHealth: () => [],
        parseNfo: raw => parseNfo(raw),
        dispose: () => {},
      }

      let library = createMediaLibraryEngine({
        indexReader: indexStore,
        store: libStore,
        scraper,
        capabilitiesFor: sourceId => sourceId === localSrcId ? { oshash: { computeOshash: oshashSpy } } : undefined,
        initialPolicy: makePolicy(),
        autoSyncOnChanges: false,
      })

      // 1. Sync both sources into file-index.sqlite and consume into media-library.sqlite
      await localIndex.syncFull({ id: 'local-root', sourceId: localSrcId, rootNativeId: '/' })
      await davIndex.syncFull({ id: 'dav-root', sourceId: davSrcId, rootNativeId: '/dav' })
      await library.syncFromIndex(localSrcId)
      await library.syncFromIndex(davSrcId)

      const duneUid = createFileUid(localSrcId, 'ino_1')
      const javUid = createFileUid(localSrcId, 'ino_2')
      const arrivalUid = createFileUid(davSrcId, '/dav/Arrival.2016.mkv')

      await library.requestForeground(duneUid, 0)
      await library.requestForeground(javUid, 0)
      await library.requestForeground(arrivalUid, 0)

      // Derived OSHASH cached in media-library.sqlite, NEVER written back to file-index.sqlite
      expect((await libStore.getBinding(javUid))?.derived?.oshash?.value).toBe('1122334455667788')
      expect((await indexStore.getEntry(javUid))?.contentHash).toBeUndefined()

      /** 2. Pin manual override on Dune & run resetDerivedState({ keepManualOverrides: true }) -> zero disk rescan! */
      const pinnedKey = createMediaKey('tmdb:movie:693134')
      await library.setManualOverride(duneUid, {
        mode: 'pinned_media',
        mediaKey: pinnedKey,
        lockedAtMs: Date.now(),
        note: '用户手动锁定',
      })

      const localScanCallsBefore = (localSource.listEntries as ReturnType<typeof vi.fn>).mock.calls.length
      const davScanCallsBefore = (davSource.listEntries as ReturnType<typeof vi.fn>).mock.calls.length

      await library.resetDerivedState({ keepManualOverrides: true })

      // Zero source rescan!
      expect((localSource.listEntries as ReturnType<typeof vi.fn>).mock.calls.length).toBe(localScanCallsBefore)
      expect((davSource.listEntries as ReturnType<typeof vi.fn>).mock.calls.length).toBe(davScanCallsBefore)

      /** Pinned override & its record survived and immediately re-attached! */
      const duneAfterReset = await library.getLocalRecordForFile(duneUid)
      expect(duneAfterReset.binding?.status).toBe('matched')
      expect(duneAfterReset.binding?.mediaKey).toBe(pinnedKey)
      expect(duneAfterReset.record?.mediaKey).toBe(pinnedKey)
      expect(await library.getManualOverride(duneUid)).toMatchObject({ mode: 'pinned_media', mediaKey: pinnedKey })
      // Non-pinned bindings rebuilt as pending ready for re-scrape
      expect((await libStore.getBinding(arrivalUid))?.status).toBe('pending')

      // 3. Recreate file-index.sqlite from scratch (new storeIncarnation) -> library auto-reconciles & keeps overrides!
      localIndex.dispose()
      davIndex.dispose()
      indexStore.close()
      rmSync(indexDbPath, { force: true })

      indexStore = createSqliteFileIndexStore(new DatabaseSync(indexDbPath))
      localIndex = createFileIndexEngine({ source: localSource, store: indexStore })
      localItems = [localItems[0]!]
      await localIndex.syncFull({ id: 'local-root', sourceId: localSrcId, rootNativeId: '/' })

      library.dispose()
      library = createMediaLibraryEngine({
        indexReader: indexStore,
        store: libStore,
        scraper,
        initialPolicy: makePolicy(),
        autoSyncOnChanges: false,
      })

      const afterIndexRecreate = await library.syncFromIndex(localSrcId)
      expect(afterIndexRecreate.mode).toBe('reconcile')
      expect(afterIndexRecreate.reason).toBe('incarnation_changed')
      expect((await libStore.getBinding(duneUid))?.mediaKey).toBe(pinnedKey)
      expect((await libStore.getBinding(javUid))?.presence).toBe('missing')

      // 4. Physically delete media-library.sqlite -> fresh empty DB rebuilds automatic matches from untouched file-index.sqlite!
      library.dispose()
      libStore.close()
      rmSync(libraryDbPath, { force: true })

      libStore = createSqliteMediaLibraryStore(new DatabaseSync(libraryDbPath))
      library = createMediaLibraryEngine({
        indexReader: indexStore,
        store: libStore,
        scraper,
        initialPolicy: makePolicy(),
        autoSyncOnChanges: false,
      })

      const freshReconcile = await library.syncFromIndex(localSrcId)
      expect(freshReconcile.mode).toBe('reconcile')
      expect(freshReconcile.reason).toBe('no_cursor')
      expect(freshReconcile.added).toBe(1)

      const autoRematched = await library.requestForeground(duneUid, 0)
      expect(autoRematched.hit).toBe('scraped')
      expect(autoRematched.record?.mediaKey).toBe(pinnedKey)

      library.dispose()
      localIndex.dispose()
      libStore.close()
      indexStore.close()
    }
    finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  })
})
