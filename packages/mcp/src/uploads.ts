import type { FileHandle } from 'node:fs/promises'
import type { Session } from './session.ts'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { Api } from '@115master/drive115'
import { z } from 'zod'
import { publicError } from './results.ts'

interface SavedUpload {
  version: 1
  path: string
  cid: string
  userid: string
  filename: string
  session?: Api.UploadApi.UploadSession
  phase?: Api.UploadApi.UploadStage
}

const resumeId = z.uuid()

export class Uploads {
  constructor(private session: Session, private roots: string[]) {}

  async list() {
    let names: string[]
    try {
      names = await readdir(this.directory())
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return []
      throw error
    }
    const result = []
    for (const name of names.filter(name => name.endsWith('.json'))) {
      const id = name.slice(0, -5)
      if (!resumeId.safeParse(id).success)
        continue
      const item = await this.read(id)
      result.push({ resumeId: id, filename: item.filename, cid: item.cid, phase: item.phase || item.session?.phase || 'hashing' })
    }
    return result
  }

  async upload(input: { path: string, cid: string, resumeId?: string }, signal?: AbortSignal, progress?: (completed: number, total: number) => void) {
    signal?.throwIfAborted()
    if (!this.roots.length)
      throw new Error('请通过 --upload-root 指定允许上传的本地目录')
    const path = await this.allowedPath(input.path)
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    let unlock: (() => Promise<void>) | undefined
    try {
      if (process.platform === 'linux')
        await this.allowedPath(`/proc/self/fd/${handle.fd}`)
      const info = await handle.stat()
      const current = await stat(await this.allowedPath(path))
      if (!info.isFile() || info.ino !== current.ino || info.dev !== current.dev)
        throw new Error('只允许上传授权目录内的普通文件')
      const user = await this.session.drive.user.getUserAq()
      if (!user.state || !user.data?.uid)
        throw new Error('请先登录')
      const userid = String(user.data.uid)
      const id = input.resumeId ? resumeId.parse(input.resumeId) : randomUUID()
      await mkdir(this.directory(), { recursive: true, mode: 0o700 })
      const lock = join(this.directory(), `${id}.lock`)
      unlock = await this.lock(lock)
      let saved: SavedUpload = { version: 1, path, filename: basename(path), cid: input.cid, userid }
      if (input.resumeId) {
        saved = await this.read(id)
        if (saved.path !== path || saved.cid !== input.cid || saved.userid !== userid)
          throw new Error('恢复记录与文件、目标目录或账号不匹配')
      }
      const source: Api.UploadApi.FileSource = { size: info.size, read: (offset, length) => this.readChunk(handle, offset, length) }
      let phase: Api.UploadApi.UploadStage = saved.phase || (saved.session ? saved.session.phase === 'uploading' ? 'uploading' : 'registering' : 'hashing')
      const options = {
        onStage: async (stage: Api.UploadApi.UploadStage) => {
          phase = stage
          saved.phase = stage
          await this.save(id, saved)
        },
        onProgress: (value: Api.UploadApi.Progress) => progress?.((phase === 'hashing' ? 0 : info.size) + value.completed, 2 * info.size),
        onCheckpoint: async (checkpoint: Api.UploadApi.UploadSession) => {
          saved.session = checkpoint
          await this.save(id, saved)
        },
      }
      await this.save(id, saved)
      let task: Api.UploadApi.MultipartUpload | undefined
      const cancel = () => {
        void task?.pause()
      }
      try {
        task = saved.session
          ? await Api.UploadApi.MultipartUpload.resume(saved.session, source, this.session.drive.upload, options)
          : new Api.UploadApi.MultipartUpload({ ...options, source, filename: saved.filename, userid, target: `U_1_${input.cid}`, client: this.session.drive.upload })
        signal?.addEventListener('abort', cancel, { once: true })
        signal?.throwIfAborted()
        const result = await task.start()
        progress?.(2 * info.size, 2 * info.size)
        await rm(join(this.directory(), `${id}.json`), { force: true })
        return { state: true, ...result }
      }
      catch (cause) {
        const error = publicError(cause)
        if (signal?.aborted)
          return { ...error, state: false, resumeId: id, phase, action: 'retry', retryable: true, message: '上传已取消，可使用 resumeId 和原文件恢复。' }
        let { message } = error
        if (error.action === 'relogin' || error.action === 'verify')
          message += '，之后可使用 resumeId 和原文件恢复。'
        else if (error.action === 'wait')
          message += ' 冷却结束后，可使用 resumeId 和原文件恢复。'
        else if (error.retryable)
          message = '上传未完成，可使用 resumeId 和原文件恢复。'
        else if (!('ossCode' in error) || !error.ossCode)
          message = '上传未完成，请核对原文件和目标目录后再决定是否恢复。'
        return { ...error, state: false, resumeId: id, phase, message }
      }
      finally {
        signal?.removeEventListener('abort', cancel)
      }
    }
    finally {
      await handle.close()
      if (unlock)
        await unlock()
    }
  }

  private async lock(path: string) {
    const owner = `${process.pid}-${randomUUID()}`
    const pending = await mkdtemp(join(this.directory(), '.lock-'))
    const removeEmpty = async () => {
      try {
        await rmdir(path)
      }
      catch (error) {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code || ''))
          throw error
      }
    }
    try {
      await writeFile(join(pending, owner), '', { mode: 0o600 })
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(pending, path)
          return async () => {
            await unlink(join(path, owner))
            await removeEmpty()
          }
        }
        catch (error) {
          if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code || '') || attempt > 1)
            throw new Error('上传正在运行或恢复记录不可写')
          let owners: string[]
          try {
            owners = await readdir(path)
          }
          catch (cause) {
            if ((cause as NodeJS.ErrnoException).code === 'ENOENT')
              continue
            throw cause
          }
          if (owners.length === 1) {
            const pid = /^([1-9]\d*)-[\da-f-]+$/.exec(owners[0])?.[1]
            if (!pid)
              throw new Error('上传恢复锁无效')
            let alive = true
            try {
              process.kill(Number(pid), 0)
            }
            catch (cause) { alive = (cause as NodeJS.ErrnoException).code !== 'ESRCH' }
            if (alive)
              throw new Error('上传任务正在运行，请稍后重试')
            await rm(join(path, owners[0]), { force: true })
          }
          await removeEmpty()
        }
      }
    }
    finally {
      await rm(pending, { recursive: true, force: true })
    }
  }

  private directory() { return join(this.session.dataDir, 'uploads') }

  private async allowedPath(value: string) {
    const path = await realpath(resolve(value))
    const dataDirectory = await realpath(this.session.dataDir).catch(() => resolve(this.session.dataDir))
    const withinData = relative(dataDirectory, path)
    if (!withinData || (withinData !== '..' && !withinData.startsWith(`..${sep}`) && !isAbsolute(withinData)))
      throw new Error('不能上传 MCP 凭据或恢复记录')
    for (const root of this.roots) {
      const parent = await realpath(resolve(root))
      const child = relative(parent, path)
      if (child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child))
        return path
    }
    throw new Error('文件不在 --upload-root 授权目录内')
  }

  private async readChunk(handle: FileHandle, offset: number, length: number) {
    const bytes = new Uint8Array(length)
    const { bytesRead } = await handle.read(bytes, 0, length, offset)
    return bytes.subarray(0, bytesRead)
  }

  private async read(id: string) {
    const value = JSON.parse(await readFile(join(this.directory(), `${resumeId.parse(id)}.json`), 'utf8')) as SavedUpload
    if (value.version !== 1 || typeof value.path !== 'string' || typeof value.userid !== 'string' || typeof value.cid !== 'string')
      throw new Error('上传恢复记录无效')
    if (value.phase !== undefined && !['hashing', 'initializing', 'creating-multipart', 'uploading', 'registering'].includes(value.phase))
      throw new Error('上传恢复阶段无效')
    return value
  }

  private async save(id: string, value: SavedUpload) {
    const destination = join(this.directory(), `${id}.json`)
    const temporary = `${destination}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
      await rename(temporary, destination)
    }
    finally {
      await rm(temporary, { force: true })
    }
  }
}
