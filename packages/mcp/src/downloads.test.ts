import type { DownloadSource } from './downloads.ts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { Downloads } from './downloads.ts'
import { RequestControlError } from './runtime/requestControl.ts'

const bytes = new TextEncoder().encode('Synthetic download fixture.\n')
const sha1 = createHash('sha1').update(bytes).digest('hex').toUpperCase()
const finished = new Set(['completed', 'failed', 'cancelled', 'interrupted'])

afterEach(() => vi.useRealTimers())

async function setup(prepare?: (pickcode: string, signal: AbortSignal) => Promise<DownloadSource>) {
  const directory = await mkdtemp(join(tmpdir(), '115-download-test-'))
  const root = join(directory, 'allowed')
  const state = join(directory, 'state')
  await mkdir(root)
  const open = vi.fn(async () => new Response(bytes))
  const resolveSource = prepare || vi.fn(async () => ({ size: bytes.length, sha1, open }))
  const downloads = new Downloads(state, [root], resolveSource)
  onTestFinished(async () => {
    await downloads.close()
    await rm(directory, { recursive: true, force: true })
  })
  return { directory, root, state, downloads, open, prepare: resolveSource }
}

async function settled(downloads: Downloads, id: string) {
  let status = await downloads.status(id)
  await vi.waitFor(async () => {
    status = await downloads.status(id)
    expect(finished.has(status.phase)).toBe(true)
  })
  return status
}

it('downloads in the background and commits only a complete verified file', async () => {
  const { downloads, root, state } = await setup()
  const path = join(root, '中文 文件.txt')
  const started = await downloads.start({ pickcode: 'fixture-pickcode', path })
  expect(started).toMatchObject({ path, phase: 'queued', completed: 0 })
  const result = await settled(downloads, started.downloadId)
  expect(result).toMatchObject({ phase: 'completed', completed: bytes.length, total: bytes.length, sha1, verified: true })
  expect(new Uint8Array(await readFile(path))).toEqual(bytes)
  await downloads.close()
  expect(await readdir(root)).toEqual(['中文 文件.txt'])
  const saved = JSON.parse(await readFile(join(state, 'downloads', `${started.downloadId}.json`), 'utf8'))
  expect(saved).not.toHaveProperty('url')
  expect(saved).not.toHaveProperty('cookies')
  expect(saved).not.toHaveProperty('headers')
  expect(await new Downloads(state, [root], vi.fn()).status(started.downloadId)).toMatchObject({ phase: 'completed', verified: true })
})

it('rejects missing roots, paths outside roots, credentials directories, and existing targets before network access', async () => {
  const { downloads, root, directory, state, prepare } = await setup()
  const existing = join(root, 'existing.txt')
  await writeFile(existing, 'keep')
  await mkdir(state)
  await expect(new Downloads(state, [], prepare).start({ path: join(root, 'new.txt'), pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_ROOT_REQUIRED' })
  await expect(downloads.start({ path: join(directory, 'outside.txt'), pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_PATH_FORBIDDEN' })
  await expect(downloads.start({ path: existing, pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_EXISTS' })
  await expect(new Downloads(state, [directory], prepare).start({ path: join(state, 'private.txt'), pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_PATH_FORBIDDEN' })
  expect(prepare).not.toHaveBeenCalled()
  expect(await readFile(existing, 'utf8')).toBe('keep')
})

it('allows a root alias after an unavailable mount, but rejects links inside that root', async () => {
  const { directory, state, root, prepare } = await setup()
  const alias = join(directory, 'alias')
  await symlink(root, alias, 'junction')
  await mkdir(join(root, 'nested'))
  await symlink(join(root, 'nested'), join(root, 'redirect'), 'junction')
  const downloads = new Downloads(state, [join(directory, 'missing'), alias], prepare)
  onTestFinished(() => downloads.close())
  await expect(downloads.start({ pickcode: 'fixture', path: join(alias, 'redirect', 'file') }))
    .rejects
    .toMatchObject({ code: 'DOWNLOAD_PATH_INVALID' })
  const started = await downloads.start({ pickcode: 'fixture', path: join(alias, 'nested', 'file') })
  expect(await settled(downloads, started.downloadId)).toMatchObject({ phase: 'completed', verified: true })
})

it('rejects symbolic-link parents and symbolic-link targets', async () => {
  const { downloads, root, directory, prepare } = await setup()
  const outside = join(directory, 'outside')
  await mkdir(outside)
  await symlink(outside, join(root, 'escape'), 'junction')
  await expect(downloads.start({ path: join(root, 'escape', 'file.txt'), pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_PATH_INVALID' })
  await symlink(join(outside, 'file.txt'), join(root, 'file.txt'))
  await expect(downloads.start({ path: join(root, 'file.txt'), pickcode: 'fixture' })).rejects.toMatchObject({ code: 'DOWNLOAD_EXISTS' })
  expect(prepare).not.toHaveBeenCalled()
})

it('stops before opening a source if the authorized parent was replaced', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const open = vi.fn(async () => new Response(bytes))
  const { downloads, root, directory } = await setup(async () => {
    await gate
    return { size: bytes.length, sha1, open }
  })
  const path = join(root, 'file.txt')
  const started = await downloads.start({ pickcode: 'fixture', path })
  await rename(root, join(directory, 'moved'))
  await mkdir(root)
  release()
  expect(await settled(downloads, started.downloadId)).toMatchObject({ phase: 'failed', error: { code: 'DOWNLOAD_PATH_CHANGED' } })
  expect(open).not.toHaveBeenCalled()
  expect(await readdir(root)).toEqual([])
})

it('does not overwrite a target created while downloading', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { downloads, root } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => {
      await gate
      return new Response(bytes)
    },
  }))
  const path = join(root, 'file.txt')
  const started = await downloads.start({ pickcode: 'fixture', path })
  await writeFile(path, 'existing file')
  release()
  expect(await settled(downloads, started.downloadId)).toMatchObject({ phase: 'failed' })
  await downloads.close()
  expect(await readFile(path, 'utf8')).toBe('existing file')
  expect(await readdir(root)).toEqual(['file.txt'])
})

it.each([
  { expectedSize: bytes.length - 1, expectedSha1: sha1, code: 'DOWNLOAD_SIZE_MISMATCH' },
  { expectedSize: bytes.length + 1, expectedSha1: sha1, code: 'DOWNLOAD_CHECKSUM_MISMATCH' },
  { expectedSize: bytes.length, expectedSha1: '0'.repeat(40), code: 'DOWNLOAD_CHECKSUM_MISMATCH' },
])('does not expose a completed file after $code', async ({ expectedSize, expectedSha1, code }) => {
  const { downloads, root } = await setup(async () => ({ size: expectedSize, sha1: expectedSha1, open: async () => new Response(bytes) }))
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  expect(await settled(downloads, job.downloadId)).toMatchObject({ phase: 'failed', error: { code } })
  await downloads.close()
  expect(await readdir(root)).toEqual([])
})

it('rejects upstream errors without persisting the upstream response or a signed URL', async () => {
  const { downloads, root, state } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => new Response('fixture-private-token', { status: 403 }),
  }))
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  expect(await settled(downloads, job.downloadId)).toMatchObject({ phase: 'failed', error: { code: 'DOWNLOAD_HTTP_ERROR', statusCode: 403, retryable: false } })
  await downloads.close()
  expect(await readdir(root)).toEqual([])
  expect(await readFile(join(state, 'downloads', `${job.downloadId}.json`), 'utf8')).not.toContain('fixture-private-token')
})

it('cancels a blocked stream and removes the partial file', async () => {
  const cancelled = vi.fn()
  const { downloads, root } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes.subarray(0, 3)) }, cancel: cancelled })),
  }))
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  await vi.waitFor(async () => expect((await downloads.status(job.downloadId)).completed).toBe(3))
  expect(await downloads.cancel(job.downloadId)).toMatchObject({ phase: 'cancelled', completed: 3, error: { code: 'DOWNLOAD_CANCELLED' } })
  expect(cancelled).toHaveBeenCalledOnce()
  expect(await readdir(root)).toEqual([])
})

it('times out a blocked stream instead of waiting indefinitely', async () => {
  let reading = false
  const { downloads, root } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => new Response(new ReadableStream<Uint8Array>({ pull() { reading = true } }, { highWaterMark: 0 })),
  }))
  vi.useFakeTimers()
  const timed = await downloads.start({ pickcode: 'fixture', path: join(root, 'timed.txt') })
  await vi.waitFor(() => expect(reading).toBe(true))
  await vi.advanceTimersByTimeAsync(30_001)
  vi.useRealTimers()
  expect(await settled(downloads, timed.downloadId)).toMatchObject({ phase: 'failed', error: { code: 'DOWNLOAD_TIMEOUT', retryable: true } })
  await downloads.close()
  expect(await readdir(root)).toEqual([])
})

it('marks dead-owner records interrupted without changing a live owner record', async () => {
  const { state, downloads } = await setup()
  const directory = join(state, 'downloads')
  await mkdir(directory, { recursive: true })
  const dead = randomUUID()
  const live = randomUUID()
  const write = async (id: string, pid: number) => writeFile(join(directory, `${id}.json`), JSON.stringify({
    version: 1,
    pid,
    owner: 'fixture-owner',
    downloadId: id,
    pickcode: 'fixture',
    path: join(dirname(state), 'allowed', 'fixture.txt'),
    phase: 'downloading',
    completed: 3,
  }))
  await write(dead, 2147483647)
  await write(live, process.pid)
  expect(await downloads.status(dead)).toMatchObject({ phase: 'interrupted', error: { code: 'DOWNLOAD_INTERRUPTED' } })
  expect(await downloads.status(live)).toMatchObject({ phase: 'downloading' })
  await expect(downloads.cancel(live)).rejects.toMatchObject({ code: 'DOWNLOAD_OTHER_PROCESS' })
})

it('revalidates the account before committing a verified file', async () => {
  const { downloads, root } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => new Response(bytes),
    validate: async () => { throw new Error('fixture-private-account') },
  }))
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  const status = await settled(downloads, job.downloadId)
  expect(status.phase).toBe('failed')
  expect(JSON.stringify(status)).not.toContain('fixture-private-account')
  await downloads.close()
  expect(await readdir(root)).toEqual([])
})

it('can start another task after cancelling all active downloads', async () => {
  const { downloads, root } = await setup()
  await downloads.cancelAll()
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  expect(await settled(downloads, job.downloadId)).toMatchObject({ phase: 'completed' })
})

it('reserves capacity before awaiting filesystem work', async () => {
  const { downloads, root } = await setup(() => new Promise<DownloadSource>(() => {}))
  const attempts = await Promise.allSettled(Array.from({ length: 5 }, (_, index) => downloads.start({ pickcode: 'fixture', path: join(root, `${index}.txt`) })))
  expect(attempts.filter(item => item.status === 'fulfilled')).toHaveLength(4)
  expect(attempts.filter(item => item.status === 'rejected')).toEqual([{ status: 'rejected', reason: expect.objectContaining({ code: 'DOWNLOAD_QUEUE_FULL' }) }])
  await downloads.close()
  expect(await readdir(root)).toEqual([])
})

it('preserves cooldown guidance in persisted status', async () => {
  const { downloads, root, state } = await setup(async () => {
    throw new RequestControlError('RATE_LIMITED', 'fixture', { action: 'wait', retryable: true, requestSent: false, retryAfterSeconds: 12, resumeAt: '2030-01-01T00:00:12.000Z' })
  })
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  await settled(downloads, job.downloadId)
  await downloads.close()
  expect(await new Downloads(state, [root], vi.fn()).status(job.downloadId)).toMatchObject({
    phase: 'failed',
    error: { code: 'RATE_LIMITED', action: 'wait', retryAfterSeconds: 12, resumeAt: '2030-01-01T00:00:12.000Z', requestSent: false },
  })
})

it('keeps the completed result when the final journal write fails and retries persistence on status', async () => {
  let statePath = ''
  const { downloads, root, state } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => new Response(bytes),
    validate: async () => {
      await rename(join(statePath, 'downloads'), join(statePath, 'saved-downloads'))
      await writeFile(join(statePath, 'downloads'), 'fixture blocked state directory')
    },
  }))
  statePath = state
  const path = join(root, 'file.txt')
  const job = await downloads.start({ pickcode: 'fixture', path })
  await settled(downloads, job.downloadId)
  await downloads.close()
  expect(await downloads.status(job.downloadId)).toMatchObject({ phase: 'completed', verified: true })
  expect(new Uint8Array(await readFile(path))).toEqual(bytes)
  await unlink(join(state, 'downloads'))
  await rename(join(state, 'saved-downloads'), join(state, 'downloads'))
  expect(await downloads.status(job.downloadId)).toMatchObject({ phase: 'completed', verified: true })
  expect(await new Downloads(state, [root], vi.fn()).status(job.downloadId)).toMatchObject({ phase: 'completed', verified: true })
})

it('rejects a replaced temporary file instead of committing bytes that were not verified', async () => {
  let targetRoot = ''
  const { downloads, root } = await setup(async () => ({
    size: bytes.length,
    sha1,
    open: async () => {
      const staging = (await readdir(targetRoot)).find(name => name.startsWith('.115master-'))!
      const directory = join(targetRoot, staging)
      if (process.platform !== 'win32')
        expect((await stat(directory)).mode & 0o777).toBe(0o700)
      const part = join(directory, 'content.part')
      await unlink(part)
      await writeFile(part, 'x'.repeat(bytes.length))
      return new Response(bytes)
    },
  }))
  targetRoot = root
  const job = await downloads.start({ pickcode: 'fixture', path: join(root, 'file.txt') })
  expect(await settled(downloads, job.downloadId)).toMatchObject({ phase: 'failed', error: { code: 'DOWNLOAD_TEMP_CHANGED' } })
  await downloads.close()
  expect(await readdir(root)).toEqual([])
})
