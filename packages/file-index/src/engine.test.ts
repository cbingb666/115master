import type {
  FileSourceDeltaPage,
  FileSourceListPage,
  FileSourcePort,
  LeaderGuardPort,
  SourceEntryInput,
  SourceId,
  SyncScope,
} from './types.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { createFileIndexEngine, mergeOverlappingScopes } from './engine.ts'
import { createMemoryFileIndexStore } from './memoryStore.ts'
import { createSqliteFileIndexStore } from './sqliteStore.ts'
import { createFileUid, createSourceId, MassDeleteGuardError } from './types.ts'

function makeInput(nativeId: string, overrides: Partial<SourceEntryInput> = {}): SourceEntryInput {
  return {
    nativeId,
    parentNativeId: 'root',
    name: `${nativeId}.mkv`,
    path: `/media/${nativeId}.mkv`,
    kind: 'video',
    sizeBytes: 1_000_000,
    modifiedAtMs: 1_700_000_000_000,
    ...overrides,
  }
}

function createMockSource(options: {
  sourceId: SourceId
  stableNativeId?: boolean
  incrementalDelta?: boolean
  pages?: FileSourceListPage[]
  listEntries?: FileSourcePort['listEntries']
  listDelta?: FileSourcePort['listDelta']
}): FileSourcePort {
  return {
    sourceId: options.sourceId,
    provider: 'local',
    capabilities: {
      incrementalDelta: options.incrementalDelta ?? Boolean(options.listDelta),
      recursiveListing: true,
      stableNativeId: options.stableNativeId ?? true,
    },
    listEntries: options.listEntries ?? (async (req) => {
      const pages = options.pages ?? [{ items: [] }]
      const idx = req.cursor ? Number(req.cursor) : 0
      return pages[idx] ?? { items: [] }
    }),
    listDelta: options.listDelta,
  }
}

describe('fileIndexEngine', () => {
  it('performs paginated full scan, classifies added/renamed/moved/replaced/updated/deleted accurately, and skips noise on identical rescans', async () => {
    const sourceId = createSourceId('115', 'u1')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'all', sourceId, rootNativeId: 'root' }

    let currentPages: FileSourceListPage[] = [
      {
        items: [
          makeInput('dir_a', { parentNativeId: null, name: 'DirA', path: '/DirA', kind: 'directory', sizeBytes: 0 }),
          makeInput('dir_b', { parentNativeId: null, name: 'DirB', path: '/DirB', kind: 'directory', sizeBytes: 0 }),
          makeInput('f_rename', { parentNativeId: 'dir_a', name: 'Old.mkv', path: '/DirA/Old.mkv', contentHash: { algo: 'sha1', value: 'h1' } }),
          makeInput('f_move', { parentNativeId: 'dir_a', name: 'MoveMe.mkv', path: '/DirA/MoveMe.mkv', contentHash: { algo: 'sha1', value: 'h2' } }),
        ],
        nextCursor: '1',
        totalHint: 7,
      },
      {
        items: [
          makeInput('f_replace', { parentNativeId: 'dir_a', name: 'Rep.mkv', path: '/DirA/Rep.mkv', sizeBytes: 500, contentHash: { algo: 'sha1', value: 'h3' } }),
          makeInput('f_update', { parentNativeId: 'dir_a', name: 'Upd.mkv', path: '/DirA/Upd.mkv', ext: { v: 1 } }),
          makeInput('f_delete', { parentNativeId: 'dir_a', name: 'Del.mkv', path: '/DirA/Del.mkv' }),
        ],
      },
    ]

    const pageCallbacks: number[] = []
    const fetchedVideoTotals: number[] = []
    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async (req) => {
          const idx = req.cursor ? Number(req.cursor) : 0
          return currentPages[idx] ?? { items: [] }
        },
      }),
      store,
      now: () => 50_000,
    })

    const first = await engine.syncFull(scope, {
      onPageFetched: (info) => {
        pageCallbacks.push(info.pageCount)
        fetchedVideoTotals.push(info.fetchedVideoTotal)
      },
    })
    expect(pageCallbacks).toEqual([4, 3])
    expect(fetchedVideoTotals).toEqual([2, 5])
    expect(first.mode).toBe('full')
    expect(first.committedEpoch).toBe(1)
    expect(first.added).toBe(7)
    expect(first.headSeq).toBe(7)

    /** Identical rescan emits zero change events while advancing committedEpoch. */
    const identical = await engine.syncFull(scope)
    expect(identical.committedEpoch).toBe(2)
    expect(identical.added + identical.updated + identical.renamed + identical.moved + identical.replaced + identical.deleted).toBe(0)
    expect(identical.headSeq).toBe(7)

    // Apply one of each mutation type in the next scan.
    currentPages = [{
      items: [
        makeInput('dir_a', { parentNativeId: null, name: 'DirA', path: '/DirA', kind: 'directory', sizeBytes: 0 }),
        makeInput('dir_b', { parentNativeId: null, name: 'DirB', path: '/DirB', kind: 'directory', sizeBytes: 0 }),
        makeInput('f_rename', { parentNativeId: 'dir_a', name: 'New.mkv', path: '/DirA/New.mkv', contentHash: { algo: 'sha1', value: 'h1' } }),
        makeInput('f_move', { parentNativeId: 'dir_b', name: 'MoveMe.mkv', path: '/DirB/MoveMe.mkv', contentHash: { algo: 'sha1', value: 'h2' } }),
        makeInput('f_replace', { parentNativeId: 'dir_a', name: 'Rep.mkv', path: '/DirA/Rep.mkv', sizeBytes: 900, contentHash: { algo: 'sha1', value: 'h3_new' } }),
        makeInput('f_update', { parentNativeId: 'dir_a', name: 'Upd.mkv', path: '/DirA/Upd.mkv', ext: { v: 2 } }),
        makeInput('f_added', { parentNativeId: 'dir_b', name: 'Added.nfo', path: '/DirB/Added.nfo', kind: 'nfo', sizeBytes: 200 }),
      ],
    }]

    const third = await engine.syncFull(scope)
    expect(third.committedEpoch).toBe(3)
    expect(third.renamed).toBe(1)
    expect(third.moved).toBe(1)
    expect(third.replaced).toBe(1)
    expect(third.updated).toBe(1)
    expect(third.added).toBe(1)
    expect(third.deleted).toBe(1)

    const changes = await engine.asReader().readChangesSince(sourceId, 7, 50)
    const byUid = new Map(changes.events.map(e => [e.uid, e.kind]))
    expect(byUid.get(createFileUid(sourceId, 'f_rename'))).toBe('renamed')
    expect(byUid.get(createFileUid(sourceId, 'f_move'))).toBe('moved')
    expect(byUid.get(createFileUid(sourceId, 'f_replace'))).toBe('replaced')
    expect(byUid.get(createFileUid(sourceId, 'f_update'))).toBe('updated')
    expect(byUid.get(createFileUid(sourceId, 'f_added'))).toBe('added')
    expect(byUid.get(createFileUid(sourceId, 'f_delete'))).toBe('deleted')
  })

  it('coalesces unique 1-to-1 reliable hash moves/renames for stableNativeId=false sources and rejects weak ETag or ambiguous matches', async () => {
    const sourceId = createSourceId('webdav', 'dav-1')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'dav', sourceId, rootNativeId: '/' }

    let items: SourceEntryInput[] = [
      // Unique strong ETag -> moved across directories
      makeInput('/a/strong.mkv', { parentNativeId: '/a', name: 'strong.mkv', path: '/a/strong.mkv', sizeBytes: 5000, contentHash: { algo: 'etag', value: '"etag-strong-1"' } }),
      // Unique sha1 -> renamed in same directory
      makeInput('/a/sha1-old.mkv', { parentNativeId: '/a', name: 'sha1-old.mkv', path: '/a/sha1-old.mkv', sizeBytes: 6000, contentHash: { algo: 'sha1', value: 'ABCDEF1234' } }),
      // Weak ETag -> MUST NOT coalesce
      makeInput('/a/weak.mkv', { parentNativeId: '/a', name: 'weak.mkv', path: '/a/weak.mkv', sizeBytes: 7000, contentHash: { algo: 'etag', value: 'W/"weak-etag"' } }),
      // Ambiguous 2 deleted -> 2 added with identical sha1 & size -> MUST NOT coalesce
      makeInput('/a/dup1.mkv', { parentNativeId: '/a', name: 'dup1.mkv', path: '/a/dup1.mkv', sizeBytes: 8000, contentHash: { algo: 'md5', value: 'same-md5' } }),
      makeInput('/a/dup2.mkv', { parentNativeId: '/a', name: 'dup2.mkv', path: '/a/dup2.mkv', sizeBytes: 8000, contentHash: { algo: 'md5', value: 'same-md5' } }),
    ]

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        stableNativeId: false,
        listEntries: async () => ({ items }),
      }),
      store,
    })

    await engine.syncFull(scope)
    const seqBefore = (await engine.asReader().readChangesSince(sourceId, 0, 20)).headSeq

    items = [
      makeInput('/b/strong.mkv', { parentNativeId: '/b', name: 'strong.mkv', path: '/b/strong.mkv', sizeBytes: 5000, contentHash: { algo: 'etag', value: '"etag-strong-1"' } }),
      makeInput('/a/sha1-new.mkv', { parentNativeId: '/a', name: 'sha1-new.mkv', path: '/a/sha1-new.mkv', sizeBytes: 6000, contentHash: { algo: 'sha1', value: 'abcdef1234' } }),
      makeInput('/b/weak.mkv', { parentNativeId: '/b', name: 'weak.mkv', path: '/b/weak.mkv', sizeBytes: 7000, contentHash: { algo: 'etag', value: 'W/"weak-etag"' } }),
      makeInput('/b/dup1.mkv', { parentNativeId: '/b', name: 'dup1.mkv', path: '/b/dup1.mkv', sizeBytes: 8000, contentHash: { algo: 'md5', value: 'same-md5' } }),
      makeInput('/b/dup2.mkv', { parentNativeId: '/b', name: 'dup2.mkv', path: '/b/dup2.mkv', sizeBytes: 8000, contentHash: { algo: 'md5', value: 'same-md5' } }),
    ]

    const summary = await engine.syncFull(scope)
    expect(summary.moved).toBe(1)
    expect(summary.renamed).toBe(1)
    expect(summary.added).toBe(3)
    expect(summary.deleted).toBe(3)

    const batch = await engine.asReader().readChangesSince(sourceId, seqBefore, 50)
    const movedEvent = batch.events.find(e => e.kind === 'moved')
    expect(movedEvent?.uid).toBe(createFileUid(sourceId, '/b/strong.mkv'))
    expect(movedEvent?.previousUid).toBe(createFileUid(sourceId, '/a/strong.mkv'))

    const renamedEvent = batch.events.find(e => e.kind === 'renamed')
    expect(renamedEvent?.uid).toBe(createFileUid(sourceId, '/a/sha1-new.mkv'))
    expect(renamedEvent?.previousUid).toBe(createFileUid(sourceId, '/a/sha1-old.mkv'))

    const weakAdded = batch.events.find(e => e.uid === createFileUid(sourceId, '/b/weak.mkv'))
    const weakDeleted = batch.events.find(e => e.uid === createFileUid(sourceId, '/a/weak.mkv'))
    expect(weakAdded?.kind).toBe('added')
    expect(weakDeleted?.kind).toBe('deleted')
  })

  it('coalesces unique reliable hash moves in syncDelta for stableNativeId=false sources', async () => {
    const sourceId = createSourceId('webdav', 'dav-delta')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'dav', sourceId, rootNativeId: '/' }

    let pageCall = 0
    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        stableNativeId: false,
        incrementalDelta: true,
        listEntries: async () => ({ items: [] }),
        listDelta: async () => {
          pageCall += 1
          if (pageCall === 1) {
            return {
              events: [
                {
                  type: 'upsert',
                  nativeId: '/a/ep01.mkv',
                  entry: makeInput('/a/ep01.mkv', {
                    parentNativeId: '/a',
                    name: 'ep01.mkv',
                    path: '/a/ep01.mkv',
                    sizeBytes: 9_000,
                    contentHash: { algo: 'oshash', value: '0123456789abcdef' },
                  }),
                },
              ],
              nextCursor: 'd1',
              hasMore: false,
            }
          }
          return {
            events: [
              { type: 'delete', nativeId: '/a/ep01.mkv' },
              {
                type: 'upsert',
                nativeId: '/b/ep01.mkv',
                entry: makeInput('/b/ep01.mkv', {
                  parentNativeId: '/b',
                  name: 'ep01.mkv',
                  path: '/b/ep01.mkv',
                  sizeBytes: 9_000,
                  contentHash: { algo: 'oshash', value: '0123456789abcdef' },
                }),
              },
            ],
            nextCursor: 'd2',
            hasMore: false,
          }
        },
      }),
      store,
    })

    await engine.syncDelta(scope)
    const seqAfterInit = (await engine.asReader().readChangesSince(sourceId, 0, 10)).headSeq
    const deltaMove = await engine.syncDelta(scope)
    expect(deltaMove.moved).toBe(1)
    expect(deltaMove.added).toBe(0)
    expect(deltaMove.deleted).toBe(0)
    const batch = await engine.asReader().readChangesSince(sourceId, seqAfterInit, 10)
    expect(batch.events).toHaveLength(1)
    expect(batch.events[0]?.kind).toBe('moved')
    expect(batch.events[0]?.previousUid).toBe(createFileUid(sourceId, '/a/ep01.mkv'))
    expect(batch.events[0]?.uid).toBe(createFileUid(sourceId, '/b/ep01.mkv'))
  })

  it('guards against >50% mass deletion when existingCount >= 100 and allows explicit forcePrune: true', async () => {
    const sourceId = createSourceId('local', 'guard-test')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'all', sourceId, rootNativeId: 'root' }

    let items: SourceEntryInput[] = Array.from({ length: 100 }, (_, i) => makeInput(`f_${i}`))

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async () => ({ items }),
      }),
      store,
    })

    const initial = await engine.syncFull(scope)
    expect(initial.committedEpoch).toBe(1)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(100)

    // 51/100 missing (51% > 50%) -> throws MassDeleteGuardError and leaves store & committedEpoch untouched.
    items = items.slice(0, 49)
    let caught: unknown
    try {
      await engine.syncFull(scope)
    }
    catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(MassDeleteGuardError)
    const guardErr = caught as MassDeleteGuardError
    expect(guardErr.existingCount).toBe(100)
    expect(guardErr.staleCount).toBe(51)
    expect(guardErr.ratio).toBeCloseTo(0.51, 5)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(100)
    expect((await store.getScopeState(sourceId, 'all'))?.committedEpoch).toBe(1)

    /** Confirming with forcePrune: true performs deletion and commits epoch 2. */
    const forced = await engine.syncFull(scope, { forcePrune: true })
    expect(forced.committedEpoch).toBe(2)
    expect(forced.deleted).toBe(51)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(49)

    /** Boundary check: exactly 50% (50/100) must not trigger the strictly-greater-than >50% guard. */
    items = Array.from({ length: 100 }, (_, i) => makeInput(`b_${i}`))
    await engine.syncFull(scope, { forcePrune: true })
    items = items.slice(0, 50)
    const exactHalf = await engine.syncFull(scope)
    expect(exactHalf.deleted).toBe(50)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(50)
  })

  it('does not commit committedEpoch or delete existing entries when pagination throws or aborts mid-scan', async () => {
    const sourceId = createSourceId('115', 'crash-test')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'all', sourceId, rootNativeId: 'root' }

    let mode: 'ok' | 'throw_page2' | 'abort_page2' = 'ok'
    const controller = new AbortController()

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async (req) => {
          if (mode === 'ok') {
            return {
              items: [makeInput('f1'), makeInput('f2'), makeInput('f3')],
            }
          }
          if (!req.cursor) {
            if (mode === 'abort_page2')
              controller.abort('user-cancel')
            return { items: [makeInput('f1')], nextCursor: 'p2' }
          }
          throw new Error('network boom on page 2')
        },
      }),
      store,
    })

    await engine.syncFull(scope)
    expect((await store.getScopeState(sourceId, 'all'))?.committedEpoch).toBe(1)

    mode = 'throw_page2'
    await expect(engine.syncFull(scope)).rejects.toThrow('network boom on page 2')
    expect((await store.getScopeState(sourceId, 'all'))?.committedEpoch).toBe(1)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(3)

    mode = 'abort_page2'
    await expect(engine.syncFull(scope, { signal: controller.signal })).rejects.toThrow()
    expect((await store.getScopeState(sourceId, 'all'))?.committedEpoch).toBe(1)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(3)
  })

  it('merges overlapping scopes by rootPath and parentNativeId tree and finishes with a single source-level epoch', async () => {
    const sourceId = createSourceId('local', 'multi-scope')
    const store = createMemoryFileIndexStore()

    const scannedRoots: string[] = []
    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async (req) => {
          scannedRoots.push(req.rootNativeId)
          if (req.rootNativeId === 'root_media') {
            return {
              items: [
                makeInput('root_media', { parentNativeId: null, name: 'media', path: '/media', kind: 'directory', sizeBytes: 0 }),
                makeInput('dir_movies', { parentNativeId: 'root_media', name: 'movies', path: '/media/movies', kind: 'directory', sizeBytes: 0 }),
                makeInput('m1', { parentNativeId: 'dir_movies', name: 'm1.mkv', path: '/media/movies/m1.mkv' }),
              ],
            }
          }
          if (req.rootNativeId === 'root_tv') {
            return {
              items: [
                makeInput('root_tv', { parentNativeId: null, name: 'tv', path: '/tv', kind: 'directory', sizeBytes: 0 }),
                makeInput('t1', { parentNativeId: 'root_tv', name: 'S01E01.mkv', path: '/tv/S01E01.mkv' }),
              ],
            }
          }
          return { items: [] }
        },
      }),
      store,
    })

    const scopes: SyncScope[] = [
      { id: 'media', sourceId, rootNativeId: 'root_media', rootPath: '/media' },
      { id: 'movies-nested', sourceId, rootNativeId: 'dir_movies', rootPath: '/media/movies' },
      { id: 'tv', sourceId, rootNativeId: 'root_tv', rootPath: '/tv' },
    ]

    const summary = await engine.syncScopes(scopes)
    expect(scannedRoots).toEqual(['root_media', 'root_tv'])
    expect(summary.scopeIds).toEqual(['media', 'tv'])
    expect(summary.committedEpoch).toBe(1)
    expect((await store.listEntriesBySource(sourceId)).length).toBe(5)

    /** Verify ancestor-tree deduplication even when rootPath is omitted. */
    const existing = await store.listEntriesBySource(sourceId)
    const mergedByTree = mergeOverlappingScopes(
      [
        { id: 's1', sourceId, rootNativeId: 'root_media' },
        { id: 's2', sourceId, rootNativeId: 'dir_movies' },
      ],
      existing,
    )
    expect(mergedByTree.map(s => s.id)).toEqual(['s1'])
  })

  it('does not delete sibling scope entries when running syncFull on an empty ID-only scope', async () => {
    const sourceId = createSourceId('115', 'sibling-isolation')
    const store = createMemoryFileIndexStore()

    const scopeA: SyncScope = { id: 'scope-a', sourceId, rootNativeId: 'dir_a' }
    const scopeB: SyncScope = { id: 'scope-b', sourceId, rootNativeId: 'dir_b' }

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async (req) => {
          if (req.rootNativeId === 'dir_a') {
            return {
              items: [
                {
                  nativeId: 'fid_1',
                  parentNativeId: 'dir_a',
                  name: 'MovieA.mkv',
                  kind: 'video',
                  sizeBytes: 1000,
                  modifiedAtMs: 1_700_000_000_000,
                },
                {
                  nativeId: 'fid_2',
                  parentNativeId: 'dir_a',
                  name: 'MovieB.mkv',
                  kind: 'video',
                  sizeBytes: 2000,
                  modifiedAtMs: 1_700_000_000_000,
                },
              ],
            }
          }
          return { items: [] }
        },
      }),
      store,
    })

    const resA = await engine.syncFull(scopeA)
    expect(resA.added).toBe(2)

    const resB = await engine.syncFull(scopeB)
    expect(resB.deleted).toBe(0)
    expect((await store.listEntriesBySource(sourceId)).map(e => e.nativeId)).toEqual(['fid_1', 'fid_2'])
  })

  it('preserves non-covered kinds per scope when syncScopes combines scopes with different kinds', async () => {
    const sourceId = createSourceId('local', 'heterogeneous-kinds')
    const store = createMemoryFileIndexStore()

    await store.applyBatch({
      sourceId,
      upserts: [
        {
          uid: createFileUid(sourceId, 'm_keep'),
          sourceId,
          nativeId: 'm_keep',
          parentNativeId: 'dir_movies',
          name: 'Keep.mkv',
          path: '/movies/Keep.mkv',
          kind: 'video',
          sizeBytes: 1000,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
        {
          uid: createFileUid(sourceId, 'm_stale'),
          sourceId,
          nativeId: 'm_stale',
          parentNativeId: 'dir_movies',
          name: 'Stale.mkv',
          path: '/movies/Stale.mkv',
          kind: 'video',
          sizeBytes: 1000,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
        {
          uid: createFileUid(sourceId, 'm_poster'),
          sourceId,
          nativeId: 'm_poster',
          parentNativeId: 'dir_movies',
          name: 'poster.jpg',
          path: '/movies/poster.jpg',
          kind: 'image',
          sizeBytes: 500,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
        {
          uid: createFileUid(sourceId, 'p_keep'),
          sourceId,
          nativeId: 'p_keep',
          parentNativeId: 'dir_posters',
          name: 'cover.jpg',
          path: '/posters/cover.jpg',
          kind: 'image',
          sizeBytes: 500,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
        {
          uid: createFileUid(sourceId, 'p_stale'),
          sourceId,
          nativeId: 'p_stale',
          parentNativeId: 'dir_posters',
          name: 'old.jpg',
          path: '/posters/old.jpg',
          kind: 'image',
          sizeBytes: 500,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
        {
          uid: createFileUid(sourceId, 'p_video'),
          sourceId,
          nativeId: 'p_video',
          parentNativeId: 'dir_posters',
          name: 'teaser.mkv',
          path: '/posters/teaser.mkv',
          kind: 'video',
          sizeBytes: 2000,
          modifiedAtMs: 100,
          scanEpoch: 1,
        },
      ],
    })

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async (req) => {
          if (req.rootNativeId === 'dir_movies') {
            return {
              items: [
                makeInput('m_keep', { parentNativeId: 'dir_movies', name: 'Keep.mkv', path: '/movies/Keep.mkv', kind: 'video', sizeBytes: 1000, modifiedAtMs: 100 }),
              ],
            }
          }
          if (req.rootNativeId === 'dir_posters') {
            return {
              items: [
                makeInput('p_keep', { parentNativeId: 'dir_posters', name: 'cover.jpg', path: '/posters/cover.jpg', kind: 'image', sizeBytes: 500, modifiedAtMs: 100 }),
              ],
            }
          }
          return { items: [] }
        },
      }),
      store,
    })

    const summary = await engine.syncScopes([
      { id: 'movies', sourceId, rootNativeId: 'dir_movies', rootPath: '/movies', kinds: ['video'] },
      { id: 'posters', sourceId, rootNativeId: 'dir_posters', rootPath: '/posters', kinds: ['image'] },
    ])

    expect(summary.deleted).toBe(2)
    const remainingIds = (await store.listEntriesBySource(sourceId)).map(e => e.nativeId)
    expect(remainingIds).toEqual(['m_keep', 'm_poster', 'p_keep', 'p_video'])
  })

  it('consumes multi-page incremental delta atomically and falls back to syncFull on resetRequired', async () => {
    const sourceId = createSourceId('115', 'delta-test')
    const db = new DatabaseSync(':memory:')
    const store = createSqliteFileIndexStore(db)
    const scope: SyncScope = { id: 'main', sourceId, rootNativeId: '0' }

    const deltaPagesByCursor = new Map<string | undefined, FileSourceDeltaPage>([
      [undefined, {
        events: [
          { type: 'upsert', nativeId: 'v1', entry: makeInput('v1', { name: 'One.mkv' }) },
          { type: 'upsert', nativeId: 'v2', entry: makeInput('v2', { name: 'Two.mkv' }) },
        ],
        nextCursor: 'c1',
        hasMore: true,
      }],
      ['c1', {
        events: [
          { type: 'upsert', nativeId: 'v1', entry: makeInput('v1', { name: 'One-Renamed.mkv' }) },
          { type: 'delete', nativeId: 'v2' },
        ],
        nextCursor: 'c2',
        hasMore: false,
      }],
      ['c2', {
        events: [],
        nextCursor: 'c3',
        hasMore: false,
        resetRequired: true,
      }],
    ])

    const fullItems: SourceEntryInput[] = [
      makeInput('v1', { name: 'One-Renamed.mkv' }),
      makeInput('v3', { name: 'Three.mkv' }),
    ]

    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        incrementalDelta: true,
        listEntries: async () => ({ items: fullItems }),
        listDelta: async req => deltaPagesByCursor.get(req.cursor) ?? { events: [], nextCursor: req.cursor ?? 'end', hasMore: false },
      }),
      store,
    })

    const deltaSummary = await engine.syncDelta(scope)
    expect(deltaSummary.mode).toBe('delta')
    expect(deltaSummary.added).toBe(2)
    expect(deltaSummary.renamed).toBe(1)
    expect(deltaSummary.deleted).toBe(1)
    expect(deltaSummary.deltaCursor).toBe('c2')
    expect((await store.getScopeState(sourceId, 'main'))?.deltaCursor).toBe('c2')
    expect((await store.listEntriesBySource(sourceId)).map(e => e.nativeId)).toEqual(['v1'])

    /** Next delta returns resetRequired -> automatically falls back to full sync. */
    const fallback = await engine.syncDelta(scope)
    expect(fallback.mode).toBe('delta_fallback_full')
    expect(fallback.committedEpoch).toBe(1)
    expect(fallback.added).toBe(1)
    expect((await store.listEntriesBySource(sourceId)).map(e => e.nativeId)).toEqual(['v1', 'v3'])

    store.close()
  })

  it('coordinates write syncs via LeaderGuardPort and exposes strict read-only FileIndexReader via asReader()', async () => {
    const sourceId = createSourceId('local', 'leader-test')
    const store = createMemoryFileIndexStore()
    const scope: SyncScope = { id: 'root', sourceId, rootNativeId: '.' }

    const timeline: string[] = []
    const releaseQueue: Array<() => void> = []
    let locked = false

    const leaderGuard: LeaderGuardPort = {
      acquireLeader: (lockKey, signal, onGranted) => {
        timeline.push(`request:${lockKey}`)
        const controller = new AbortController()
        const grant = () => {
          if (signal.aborted) {
            locked = false
            const next = releaseQueue.shift()
            if (next)
              queueMicrotask(next)
            return
          }
          timeline.push(`granted:${lockKey}`)
          void onGranted(controller.signal)
        }
        if (!locked) {
          locked = true
          queueMicrotask(grant)
        }
        else {
          releaseQueue.push(grant)
        }

        return () => {
          timeline.push(`release:${lockKey}`)
          controller.abort()
          const next = releaseQueue.shift()
          if (next)
            queueMicrotask(next)
          else
            locked = false
        }
      },
    }

    let callNum = 0
    const engine = createFileIndexEngine({
      source: createMockSource({
        sourceId,
        listEntries: async () => {
          callNum += 1
          timeline.push(`scan:${callNum}`)
          return { items: [makeInput(`v${callNum}`)] }
        },
      }),
      store,
      leaderGuard,
    })

    const [r1, r2] = await Promise.all([
      engine.syncFull(scope),
      engine.syncFull(scope),
    ])

    expect(r1.committedEpoch).toBe(1)
    expect(r2.committedEpoch).toBe(2)
    expect(timeline.indexOf('scan:1')).toBeLessThan(timeline.indexOf('release:file-index:local:leader-test'))
    expect(timeline.indexOf('release:file-index:local:leader-test')).toBeLessThan(timeline.indexOf('scan:2'))

    /** Verify asReader() exposes ONLY the 5 narrow read-only methods. */
    const reader = engine.asReader()
    expect(Object.keys(reader).sort()).toEqual([
      'getEntry',
      'listAllVideos',
      'listSiblings',
      'onChanges',
      'readChangesSince',
    ])
    expect(Object.isFrozen(reader)).toBe(true)

    const clearSpy = vi.spyOn(store, 'clearSource')
    const beforeInc = await store.getStoreIncarnation()
    const cleared = await engine.clearSource()
    expect(clearSpy).toHaveBeenCalledWith(sourceId)
    expect(cleared.storeIncarnation).not.toBe(beforeInc)

    engine.dispose()
    await expect(engine.syncFull(scope)).rejects.toThrow()
  })
})
