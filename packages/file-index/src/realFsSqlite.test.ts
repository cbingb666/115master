import type { FileSourcePort, SourceEntryInput, SourceId, SyncScope } from './types.ts'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createFileIndexEngine } from './engine.ts'
import { createSqliteFileIndexStore } from './sqliteStore.ts'
import { classifyEntryKind, createFileUid, createSourceId } from './types.ts'

function createRealFsSource(sourceId: SourceId, rootDir: string): FileSourcePort {
  return {
    sourceId,
    provider: 'local',
    capabilities: {
      incrementalDelta: false,
      recursiveListing: true,
      stableNativeId: true,
    },
    listEntries: async ({ signal }) => {
      const items: SourceEntryInput[] = []
      const rootStat = statSync(rootDir)
      const rootIno = String(rootStat.ino)

      const walk = (dirPath: string, parentNativeId: string) => {
        if (signal.aborted)
          throw new Error('aborted')
        for (const dirent of readdirSync(dirPath, { withFileTypes: true })) {
          const fullPath = join(dirPath, dirent.name)
          const st = statSync(fullPath)
          const nativeId = String(st.ino)
          const relPath = `/${relative(rootDir, fullPath).replaceAll('\\', '/')}`
          const kind = classifyEntryKind(dirent.name, { isDirectory: dirent.isDirectory() })
          items.push({
            nativeId,
            parentNativeId,
            name: dirent.name,
            path: relPath,
            kind,
            sizeBytes: dirent.isDirectory() ? 0 : st.size,
            modifiedAtMs: Math.trunc(st.mtimeMs),
          })
          if (dirent.isDirectory())
            walk(fullPath, nativeId)
        }
      }

      walk(rootDir, rootIno)
      return { items }
    },
  }
}

describe('real filesystem + node:sqlite integration', () => {
  it('indexes real directory, tracks rename / nfo add / delete, preserves incarnation across reopen, and rotates on clearSource', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'file-index-realfs-'))
    const mediaDir = join(workDir, 'media')
    const movieDir = join(mediaDir, 'Dune (2024)')
    const dbFile = join(workDir, 'file-index.sqlite')

    try {
      mkdirSync(movieDir, { recursive: true })
      const videoPath = join(movieDir, 'Dune.2024.mkv')
      const subPath = join(movieDir, 'Dune.2024.srt')
      const posterPath = join(movieDir, 'poster.jpg')
      const readmePath = join(mediaDir, 'notes.txt')

      writeFileSync(videoPath, 'video-payload-12345')
      writeFileSync(subPath, '1\n00:00:01,000 --> 00:00:02,000\nHello\n')
      writeFileSync(posterPath, 'fake-jpg-bytes')
      writeFileSync(readmePath, 'plain text')

      const videoIno = String(statSync(videoPath).ino)
      const subIno = String(statSync(subPath).ino)
      const sourceId = createSourceId('local', 'realfs-demo')
      const scope: SyncScope = { id: 'media', sourceId, rootNativeId: String(statSync(mediaDir).ino), rootPath: '/' }

      const store1 = createSqliteFileIndexStore(new DatabaseSync(dbFile))
      const engine1 = createFileIndexEngine({
        source: createRealFsSource(sourceId, mediaDir),
        store: store1,
      })

      const initial = await engine1.syncFull(scope)
      expect(initial.added).toBe(5) /** 1 dir + 4 files */
      const initialIncarnation = initial.storeIncarnation

      const allEntries = await engine1.queryEntries({})
      expect(allEntries.total).toBe(5)
      const kindByName = new Map(allEntries.items.map(e => [e.name, e.kind]))
      expect(kindByName.get('Dune (2024)')).toBe('directory')
      expect(kindByName.get('Dune.2024.mkv')).toBe('video')
      expect(kindByName.get('Dune.2024.srt')).toBe('subtitle')
      expect(kindByName.get('poster.jpg')).toBe('image')
      expect(kindByName.get('notes.txt')).toBe('other')

      /** Rename video, add .nfo, delete subtitle on real disk. */
      const renamedVideoPath = join(movieDir, 'Dune.Part.Two.2024.mkv')
      const nfoPath = join(movieDir, 'Dune.Part.Two.2024.nfo')
      renameSync(videoPath, renamedVideoPath)
      writeFileSync(nfoPath, '<movie><title>Dune: Part Two</title></movie>')
      unlinkSync(subPath)

      const second = await engine1.syncFull(scope)
      expect(second.renamed).toBe(1)
      expect(second.added).toBe(1)
      expect(second.deleted).toBe(1)

      const deltaBatch = await engine1.asReader().readChangesSince(sourceId, initial.headSeq, 50)
      const eventByUid = new Map(deltaBatch.events.map(e => [e.uid, e]))
      expect(eventByUid.get(createFileUid(sourceId, videoIno))?.kind).toBe('renamed')
      expect(eventByUid.get(createFileUid(sourceId, videoIno))?.entry?.name).toBe('Dune.Part.Two.2024.mkv')
      expect(eventByUid.get(createFileUid(sourceId, subIno))?.kind).toBe('deleted')
      expect(deltaBatch.events.some(e => e.kind === 'added' && e.entry?.kind === 'nfo')).toBe(true)

      engine1.dispose()
      store1.close()

      /** Reopen file-index.sqlite -> storeIncarnation stays stable and data persists. */
      const store2 = createSqliteFileIndexStore(new DatabaseSync(dbFile))
      expect(await store2.getStoreIncarnation()).toBe(initialIncarnation)
      const reopenedChanges = await store2.readChangesSince(sourceId, initial.headSeq, 50)
      expect(reopenedChanges.events.length).toBe(deltaBatch.events.length)

      /** Clearing source MUST rotate storeIncarnation. */
      const cleared = await store2.clearSource(sourceId)
      expect(cleared.storeIncarnation).not.toBe(initialIncarnation)
      expect(await store2.listEntriesBySource(sourceId)).toEqual([])
      store2.close()
    }
    finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  })
})
