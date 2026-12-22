import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { createFileIndexEngine, createFileUid, createSourceId } from '@115master/file-index'
import { createSqliteFileIndexStore } from '@115master/file-index/sqlite'
import { calculateOshash } from '@115master/movie-code'
import { createLocalFsCapabilities, createLocalFsFileSource } from '../index.ts'

const FILE_COUNT = 5_000
const DIR_COUNT = 50
const FILES_PER_DIR = FILE_COUNT / DIR_COUNT
const LARGE_FILE_BYTES = 100 * 1024 * 1024
const CHUNK_BYTES = 64 * 1024
const EXTENSIONS = ['.mkv', '.mp4', '.nfo', '.srt', '.jpg'] as const

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0)
    return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

function makePatternChunk(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i += 1)
    bytes[i] = (i * 17 + seed) & 0xFF
  return bytes
}

async function runBenchmarks(): Promise<void> {
  const workDir = await mkdtemp(join(tmpdir(), '115master-pr5-bench-'))
  try {
    /** 1) Prepare 5,000 local small files in 50 subdirectories. */
    const scanRoot = join(workDir, 'scan-5000')
    await mkdir(scanRoot, { recursive: true })
    const setupStart = performance.now()
    await Promise.all(Array.from({ length: DIR_COUNT }, async (_, d) => {
      const subDir = join(scanRoot, `folder-${String(d).padStart(2, '0')}`)
      await mkdir(subDir, { recursive: true })
      const writes: Promise<void>[] = []
      for (let f = 0; f < FILES_PER_DIR; f += 1) {
        const ext = EXTENSIONS[f % EXTENSIONS.length]!
        const fileName = `item-${String(d).padStart(2, '0')}-${String(f).padStart(3, '0')}${ext}`
        writes.push(writeFile(join(subDir, fileName), 'x'))
      }
      await Promise.all(writes)
    }))
    const setupMs = performance.now() - setupStart

    const sourceId = createSourceId('local', 'bench5000')
    const localSource = createLocalFsFileSource({ sourceId, rootDir: scanRoot })

    const scanOnlyStart = performance.now()
    const scanPage = await localSource.listEntries({
      rootNativeId: '.',
      recursive: true,
      signal: new AbortController().signal,
    })
    const scanOnlyMs = performance.now() - scanOnlyStart

    const syncRunsMs: number[] = []
    let indexedCount = 0
    for (let run = 0; run < 3; run += 1) {
      const dbPath = join(workDir, `file-index-run-${run}.sqlite`)
      const db = new DatabaseSync(dbPath)
      try {
        const store = createSqliteFileIndexStore(db)
        const engine = createFileIndexEngine({ source: localSource, store })
        const t0 = performance.now()
        const summary = await engine.syncFull({ id: 'bench', sourceId, rootNativeId: '.' })
        const elapsed = performance.now() - t0
        syncRunsMs.push(elapsed)
        indexedCount = summary.scannedCount
        engine.dispose()
      }
      finally {
        db.close()
      }
    }
    const sortedSync = [...syncRunsMs].sort((a, b) => a - b)

    /** 2) Prepare 100MB sparse file and benchmark fs.open 64KB+64KB OSHASH. */
    const oshashRoot = join(workDir, 'oshash-100mb')
    await mkdir(oshashRoot, { recursive: true })
    const largeFile = join(oshashRoot, 'Sample.100MB.mkv')
    const head = makePatternChunk(CHUNK_BYTES, 13)
    const tail = makePatternChunk(CHUNK_BYTES, 37)
    const handle = await open(largeFile, 'w+')
    try {
      await handle.truncate(LARGE_FILE_BYTES)
      await handle.write(head, 0, head.byteLength, 0)
      await handle.write(tail, 0, tail.byteLength, LARGE_FILE_BYTES - tail.byteLength)
    }
    finally {
      await handle.close()
    }

    const expectedHash = await calculateOshash({
      size: LARGE_FILE_BYTES,
      read: async offset => offset === 0 ? head : tail,
    })
    const caps = createLocalFsCapabilities({ rootDir: oshashRoot })
    const largeSourceId = createSourceId('local', 'bench100mb')
    const largeEntry = {
      uid: createFileUid(largeSourceId, 'large-100mb'),
      sourceId: largeSourceId,
      nativeId: 'large-100mb',
      parentNativeId: null,
      name: 'Sample.100MB.mkv',
      path: 'Sample.100MB.mkv',
      kind: 'video' as const,
      sizeBytes: LARGE_FILE_BYTES,
      modifiedAtMs: Date.now(),
      scanEpoch: 1,
    }

    const oshashRunsMs: number[] = []
    let actualHash: string | null = null
    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now()
      actualHash = await caps.oshash!.computeOshash(largeEntry, new AbortController().signal)
      oshashRunsMs.push(performance.now() - t0)
    }
    const sortedOshash = [...oshashRunsMs].sort((a, b) => a - b)

    if (actualHash !== expectedHash)
      throw new Error(`OSHASH mismatch: got ${String(actualHash)}, expected ${expectedHash}`)

    const report = {
      nodeVersion: process.version,
      platform: `${process.platform}/${process.arch}`,
      scan5000: {
        files: FILE_COUNT,
        directories: DIR_COUNT,
        totalEntries: indexedCount,
        fixtureSetupMs: Number(setupMs.toFixed(2)),
        listEntriesOnlyMs: Number(scanOnlyMs.toFixed(2)),
        syncToSqliteRunsMs: syncRunsMs.map(v => Number(v.toFixed(2))),
        syncToSqliteMedianMs: Number(percentile(sortedSync, 50).toFixed(2)),
        targetMs: 2000,
        passed: percentile(sortedSync, 50) <= 2000,
        listCountCheck: scanPage.items.length,
      },
      oshash100mb: {
        fileSizeBytes: LARGE_FILE_BYTES,
        readBytes: CHUNK_BYTES * 2,
        hash: actualHash,
        coldMs: Number(oshashRunsMs[0]!.toFixed(3)),
        medianMs: Number(percentile(sortedOshash, 50).toFixed(3)),
        p95Ms: Number(percentile(sortedOshash, 95).toFixed(3)),
        maxMs: Number(sortedOshash[sortedOshash.length - 1]!.toFixed(3)),
        targetMs: 20,
        passed: oshashRunsMs[0]! <= 20 && percentile(sortedOshash, 95) <= 20,
      },
    }

    console.log(JSON.stringify(report, null, 2))
    if (!report.scan5000.passed || !report.oshash100mb.passed)
      process.exitCode = 1
  }
  finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

await runBenchmarks()
