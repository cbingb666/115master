import type { FileHandle } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { isProcessAlive } from '@115master/node-runtime/fileLock'
import { z } from 'zod'
import { publicError } from './results.ts'
import { runWithSignal } from './runtime/nodeRequest.ts'
import { availableRoots, within } from './runtime/pathPolicy.ts'

export interface DownloadSource {
  size: number
  sha1: string
  open: (signal: AbortSignal) => Promise<Response>
  validate?: () => Promise<void>
}

const phase = z.enum(['queued', 'preparing', 'downloading', 'verifying', 'completed', 'failed', 'cancelled', 'interrupted'])
const errorSchema = z.object({
  code: z.union([z.string(), z.number()]),
  message: z.string(),
  action: z.string(),
  retryable: z.boolean(),
  statusCode: z.number().optional(),
  requestSent: z.boolean().optional(),
  retryAfterSeconds: z.number().optional(),
  resumeAt: z.string().optional(),
})
const savedSchema = z.object({
  version: z.literal(1),
  pid: z.number().int().positive(),
  owner: z.string(),
  downloadId: z.uuid(),
  pickcode: z.string(),
  path: z.string(),
  phase,
  completed: z.number().nonnegative(),
  total: z.number().nonnegative().optional(),
  sha1: z.string().optional(),
  verified: z.boolean().optional(),
  error: errorSchema.optional(),
})
type SavedDownload = z.infer<typeof savedSchema>
export type DownloadStatus = Omit<SavedDownload, 'version' | 'pid' | 'owner'>

interface ActiveDownload {
  record: SavedDownload
  controller: AbortController
  done: Promise<void>
}
interface Destination {
  path: string
  parent: string
  directory: FileHandle
  anchored: string
}

const terminal = new Set<DownloadStatus['phase']>(['completed', 'failed', 'cancelled', 'interrupted'])
const idleTimeout = 30_000

class DownloadError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false, readonly statusCode?: number) {
    super(message)
  }
}

function view(record: SavedDownload): DownloadStatus {
  const { version: _version, pid: _pid, owner: _owner, ...result } = record
  return structuredClone(result)
}

export function publicDownloadError(cause: unknown) {
  if (cause instanceof DownloadError)
    return { code: cause.code, message: cause.message, retryable: cause.retryable, action: cause.retryable ? 'retry' : 'none', ...(cause.statusCode === undefined ? {} : { statusCode: cause.statusCode }) }
  return publicError(cause)
}

/** Abort even when a transport or stream does not settle on its own. */
async function bounded<T>(operation: () => Promise<T>, controller: AbortController): Promise<T> {
  controller.signal.throwIfAborted()
  const timer = setTimeout(() => controller.abort(new DownloadError('DOWNLOAD_TIMEOUT', '下载长时间未收到数据，请重新发起。', true)), idleTimeout)
  timer.unref()
  let abort: () => void = () => {}
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(controller.signal.reason)
        controller.signal.addEventListener('abort', abort, { once: true })
        if (controller.signal.aborted)
          abort()
      }),
    ])
  }
  finally {
    clearTimeout(timer)
    controller.signal.removeEventListener('abort', abort)
  }
}

/** Local background jobs. Download URLs and authentication never enter the journal. */
export class Downloads {
  private active = new Map<string, ActiveDownload>()
  private unpersisted = new Map<string, SavedDownload>()
  private owner = randomUUID()
  private closed = false
  private pending = 0
  private generation = 0

  constructor(
    private dataDir: string,
    private roots: string[],
    private prepare: (pickcode: string, signal: AbortSignal) => Promise<DownloadSource>,
  ) {}

  async start(input: { pickcode: string, path: string }): Promise<DownloadStatus> {
    if (this.closed)
      throw new DownloadError('DOWNLOADS_CLOSED', '下载服务正在关闭。')
    if (this.active.size + this.pending >= 4)
      throw new DownloadError('DOWNLOAD_QUEUE_FULL', '同时最多运行四个下载任务，请等待已有任务结束。', true)
    this.pending++
    try {
      return await this.startPending(input, this.generation)
    }
    finally {
      this.pending--
    }
  }

  async status(downloadId: string): Promise<DownloadStatus> {
    const id = z.uuid().parse(downloadId)
    const active = this.active.get(id)
    if (active)
      return view(active.record)
    const pending = this.unpersisted.get(id)
    if (pending) {
      await this.save(pending).catch(() => {})
      return view(pending)
    }
    const record = await this.read(id)
    if (!terminal.has(record.phase) && !isProcessAlive(record.pid)) {
      record.phase = 'interrupted'
      record.error = { code: 'DOWNLOAD_INTERRUPTED', message: '下载进程已结束，请重新发起下载。', action: 'retry', retryable: true }
      await this.save(record)
    }
    return view(record)
  }

  async cancel(downloadId: string): Promise<DownloadStatus> {
    const id = z.uuid().parse(downloadId)
    const job = this.active.get(id)
    if (job) {
      job.controller.abort(new DownloadError('DOWNLOAD_CANCELLED', '下载已取消。'))
      await job.done
      return view(job.record)
    }
    const result = await this.status(id)
    if (!terminal.has(result.phase))
      throw new DownloadError('DOWNLOAD_OTHER_PROCESS', '下载由另一个 MCP 进程运行，请在发起下载的连接中取消。')
    return result
  }

  async close() {
    this.closed = true
    await this.cancelAll()
  }

  async cancelAll() {
    this.generation++
    const jobs = [...this.active.values()]
    for (const job of jobs)
      job.controller.abort(new DownloadError('DOWNLOAD_CANCELLED', '下载服务已关闭。'))
    await Promise.all(jobs.map(job => job.done))
  }

  private async startPending(input: { pickcode: string, path: string }, generation: number): Promise<DownloadStatus> {
    const destination = await this.destination(input.path)
    const record: SavedDownload = {
      version: 1,
      pid: process.pid,
      owner: this.owner,
      downloadId: randomUUID(),
      pickcode: input.pickcode,
      path: destination.path,
      phase: 'queued',
      completed: 0,
    }
    try {
      await this.save(record)
    }
    catch (cause) {
      await destination.directory.close()
      throw cause
    }
    if (this.closed || generation !== this.generation) {
      record.phase = 'cancelled'
      await this.save(record).finally(() => destination.directory.close())
      return view(record)
    }
    const controller = new AbortController()
    const job: ActiveDownload = { record, controller, done: Promise.resolve() }
    this.active.set(record.downloadId, job)
    // Run after start returns, without inheriting the MCP call's cancellation signal.
    job.done = runWithSignal(undefined, () => Promise.resolve().then(() => this.run(job, destination))).catch(async () => {
      if (!terminal.has(record.phase)) {
        record.phase = 'failed'
        record.error = { code: 'DOWNLOAD_FAILED', message: '下载任务未完成，请重新发起。', action: 'retry', retryable: true }
      }
      await this.save(record).catch(() => {})
    }).finally(() => this.active.delete(record.downloadId))
    return view(record)
  }

  private async run(job: ActiveDownload, destination: Destination) {
    const { record, controller } = job
    const stagingPath = join(destination.anchored, `.115master-${record.downloadId}`)
    let staging: FileHandle | undefined
    let temporary: string | undefined
    let handle: FileHandle | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let committed = false
    try {
      controller.signal.throwIfAborted()
      record.phase = 'preparing'
      await this.save(record)
      const source = await bounded(() => this.prepare(record.pickcode, controller.signal), controller)
      if (!Number.isSafeInteger(source.size) || source.size < 0 || !/^[\da-f]{40}$/i.test(source.sha1))
        throw new DownloadError('DOWNLOAD_METADATA_INVALID', '无法取得有效的文件大小和 SHA-1，下载未开始。')
      record.total = source.size
      await this.verifyDestination(destination)
      // A private directory prevents other writers of the destination directory
      // from replacing the file that was hashed through our open descriptor.
      await mkdir(stagingPath, { mode: 0o700 })
      staging = await open(stagingPath, constants.O_RDONLY | (constants.O_DIRECTORY || 0) | (constants.O_NOFOLLOW || 0))
      const stagedDirectory = process.platform === 'linux' ? `/proc/self/fd/${staging.fd}` : stagingPath
      temporary = join(stagedDirectory, 'content.part')
      handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW || 0), 0o600)
      const response = await bounded(() => source.open(controller.signal).then((value) => {
        if (controller.signal.aborted)
          void value.body?.cancel().catch(() => {})
        return value
      }), controller)
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {})
        throw new DownloadError('DOWNLOAD_HTTP_ERROR', '下载服务未返回完整文件，请重新获取下载任务。', response.status >= 500, response.status)
      }
      record.phase = 'downloading'
      await this.save(record)
      const hash = createHash('sha1')
      let savedAt = Date.now()
      reader = response.body?.getReader()
      if (reader) {
        while (true) {
          const item = await bounded(() => reader!.read(), controller)
          if (item.done)
            break
          controller.signal.throwIfAborted()
          if (record.completed + item.value.byteLength > source.size)
            throw new DownloadError('DOWNLOAD_SIZE_MISMATCH', '下载内容大小不符，未保存最终文件。')
          let offset = 0
          while (offset < item.value.byteLength) {
            const { bytesWritten } = await handle.write(item.value, offset, item.value.byteLength - offset)
            if (!bytesWritten)
              throw new DownloadError('DOWNLOAD_WRITE_FAILED', '无法写入下载文件，请检查磁盘空间和权限。')
            offset += bytesWritten
          }
          hash.update(item.value)
          record.completed += item.value.byteLength
          if (Date.now() - savedAt >= 500) {
            await this.save(record)
            savedAt = Date.now()
          }
        }
      }
      controller.signal.throwIfAborted()
      record.phase = 'verifying'
      record.sha1 = hash.digest('hex').toUpperCase()
      await this.save(record)
      if (record.completed !== source.size || record.sha1 !== source.sha1.toUpperCase())
        throw new DownloadError('DOWNLOAD_CHECKSUM_MISMATCH', '文件大小或 SHA-1 校验失败，未保存最终文件。')
      await handle.sync()
      await this.verifyDestination(destination)
      if (source.validate)
        await bounded(source.validate, controller)
      controller.signal.throwIfAborted()
      const [opened, staged] = await Promise.all([handle.stat(), lstat(temporary)])
      if (!staged.isFile() || opened.ino !== staged.ino || opened.dev !== staged.dev || staged.size !== record.completed)
        throw new DownloadError('DOWNLOAD_TEMP_CHANGED', '下载临时文件发生变化，未保存最终文件。')
      // Hard-link creation is atomic and fails if the final name already exists.
      await link(temporary, join(destination.anchored, basename(destination.path)))
      committed = true
      record.verified = true
      record.phase = 'completed'
      await this.save(record)
    }
    catch (cause) {
      if (committed) {
        // The verified file is already committed; a journal failure must not report it as absent.
        record.phase = 'completed'
        record.verified = true
      }
      else {
        const error = controller.signal.aborted ? controller.signal.reason : cause
        record.phase = error instanceof DownloadError && error.code === 'DOWNLOAD_CANCELLED' ? 'cancelled' : 'failed'
        record.error = publicDownloadError(error)
        await this.save(record).catch(() => {})
      }
    }
    finally {
      if (reader) {
        void reader.cancel().catch(() => {})
        try {
          reader.releaseLock()
        }
        catch {}
      }
      await handle?.close().catch(() => {})
      if (temporary)
        await rm(temporary, { force: true }).catch(() => {})
      if (staging) {
        try {
          const [opened, current] = await Promise.all([staging.stat(), lstat(stagingPath)])
          if (current.isDirectory() && opened.ino === current.ino && opened.dev === current.dev)
            await rmdir(stagingPath)
        }
        catch {}
        await staging.close().catch(() => {})
      }
      await destination.directory.close().catch(() => {})
    }
  }

  private async destination(value: string): Promise<Destination> {
    if (!this.roots.length)
      throw new DownloadError('DOWNLOAD_ROOT_REQUIRED', '请通过 --download-root 指定允许保存下载文件的目录。')
    if (!isAbsolute(value) || !basename(value) || value.endsWith(sep))
      throw new DownloadError('DOWNLOAD_PATH_INVALID', '请提供包含文件名的绝对下载路径。')
    const path = resolve(value)
    const parent = await realpath(dirname(path))
    await this.allowed(parent, dirname(path))
    const directory = await open(parent, constants.O_RDONLY | (constants.O_DIRECTORY || 0) | (constants.O_NOFOLLOW || 0))
    try {
      const anchored = process.platform === 'linux' ? `/proc/self/fd/${directory.fd}` : parent
      const target = { path, parent, directory, anchored }
      await this.verifyDestination(target)
      try {
        await lstat(join(anchored, basename(path)))
        throw new DownloadError('DOWNLOAD_EXISTS', '目标文件已存在，请使用其他文件名。')
      }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
          throw cause
      }
      return target
    }
    catch (cause) {
      await directory.close()
      throw cause
    }
  }

  private async allowed(parent: string, requested = parent) {
    const state = await realpath(this.dataDir).catch(() => resolve(this.dataDir))
    if (within(state, parent))
      throw new DownloadError('DOWNLOAD_PATH_FORBIDDEN', '不能下载到 MCP 凭据或任务记录目录。')
    let redirected = false
    for await (const { path, canonical } of availableRoots(this.roots)) {
      // 允许根目录的别名，但从授权根向下的相对路径必须保持不变。
      if (within(path, requested)) {
        if (resolve(canonical, relative(path, requested)) === parent)
          return
        redirected = true
      }
      if (requested === parent && within(canonical, parent))
        return
    }
    if (redirected)
      throw new DownloadError('DOWNLOAD_PATH_INVALID', '下载路径不能经过符号链接。')
    throw new DownloadError('DOWNLOAD_PATH_FORBIDDEN', '下载路径不在 --download-root 授权目录内。')
  }

  private async verifyDestination(destination: Destination) {
    const canonical = await realpath(destination.anchored)
    if (canonical !== destination.parent || await realpath(destination.parent) !== destination.parent)
      throw new DownloadError('DOWNLOAD_PATH_CHANGED', '下载目录发生变化，任务已停止。')
    const [opened, current] = await Promise.all([destination.directory.stat(), stat(destination.parent)])
    if (!opened.isDirectory() || opened.ino !== current.ino || opened.dev !== current.dev)
      throw new DownloadError('DOWNLOAD_PATH_CHANGED', '下载目录发生变化，任务已停止。')
    await this.allowed(canonical)
  }

  private async read(id: string) {
    const record = savedSchema.parse(JSON.parse(await readFile(join(this.dataDir, 'downloads', `${id}.json`), 'utf8')))
    if (record.downloadId !== id)
      throw new DownloadError('DOWNLOAD_RECORD_INVALID', '下载任务记录无效。')
    return record
  }

  private async save(record: SavedDownload) {
    // Retain a truthful terminal status even if the journal cannot be written
    // after an atomic file commit (for example, a full state volume).
    if (terminal.has(record.phase))
      this.unpersisted.set(record.downloadId, structuredClone(record))
    const directory = join(this.dataDir, 'downloads')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const target = join(directory, `${record.downloadId}.json`)
    const temporary = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
      await rename(temporary, target)
      this.unpersisted.delete(record.downloadId)
    }
    finally {
      await rm(temporary, { force: true }).catch(() => {})
    }
  }
}
