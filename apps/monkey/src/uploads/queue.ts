import type { Api } from '@115master/drive115'
import { Core, Api as DriveApi } from '@115master/drive115'

export interface UploadEntry { path: string, file?: File }
export interface RemoteEntry { id: string, name: string, directory: boolean, sha1?: string, size?: number, pickcode?: string }
export type TaskStatus = 'queued' | 'preparing' | 'hashing' | 'uploading' | 'registering' | 'paused' | 'needs-file' | 'failed' | 'completed' | 'cancelled'
export interface UploadTask {
  id: string
  batch: string
  path: string
  name: string
  target: string
  destination?: string
  instant?: boolean
  preparedBytes?: number
  remedy?: 'retry' | 'restart' | 'relogin' | 'verify'
  cid?: string
  remoteId?: string
  prepared?: boolean
  attempted?: boolean
  size: number
  directory: boolean
  status: TaskStatus
  completed: number
  speed: number
  samples?: number
  error?: string
  pickcode?: string
  sha1?: string
  session?: Api.UploadApi.UploadSession
}
interface Dependencies {
  account: string
  client: Api.UploadApiClient
  storage: { load: () => Promise<unknown>, save: (value: unknown) => Promise<void> }
  directory: { list: (cid: string) => Promise<RemoteEntry[]>, create: (cid: string, name: string) => Promise<string> }
  changed?: () => void
  completed?: (cid: string) => void
}

/** 应用级任务队列，不依赖页面或 Vue 组件生命周期。 */
export class UploadQueue {
  private records: UploadTask[] = []
  private sources = new Map<string, File>()
  private readers = new WeakMap<File, Api.UploadApi.BlobFileSource>()
  private active = new Map<string, Api.UploadApi.MultipartUpload>()
  private checks = new Map<string, { controller: AbortController, promise: Promise<unknown> }>()
  private intent = new Map<string, 'paused' | 'cancelled'>()
  private running?: Promise<void>
  private saving: Promise<void> = Promise.resolve()

  constructor(private dependencies: Dependencies) {}
  get tasks(): readonly UploadTask[] { return structuredClone(this.records) }

  async load() {
    const value = await this.dependencies.storage.load()
    if (value === null || value === undefined)
      return
    if (typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('account' in value) || value.account !== this.dependencies.account || !('tasks' in value) || !Array.isArray(value.tasks))
      throw new Error('上传记录无效，未覆盖已有记录')
    const statuses = new Set(['queued', 'preparing', 'hashing', 'uploading', 'registering', 'paused', 'needs-file', 'failed', 'completed', 'cancelled'])
    for (const task of value.tasks as UploadTask[]) {
      if (!task || typeof task.id !== 'string' || typeof task.batch !== 'string' || typeof task.path !== 'string' || typeof task.name !== 'string' || !/^\d+$/.test(task.target) || !Number.isSafeInteger(task.size) || task.size < 0 || !statuses.has(task.status))
        throw new Error('上传记录损坏，未覆盖已有记录')
    }
    this.records = structuredClone(value.tasks as UploadTask[]).map(task => ({ ...task, speed: 0, samples: 0, preparedBytes: 0, completed: task.status === 'completed' ? task.size : task.session?.parts.reduce((sum, part) => sum + part.size, 0) ?? 0, status: task.status === 'completed' || task.status === 'cancelled' ? task.status : task.directory ? 'paused' : task.session && task.session.phase !== 'uploading' ? 'queued' : 'needs-file' }))
    this.dependencies.changed?.()
  }

  async enqueue(entries: UploadEntry[], target: string, destination?: string) {
    if (!/^\d+$/.test(target))
      throw new Error('请选择上传目标目录')
    const batch = crypto.randomUUID()
    const expanded = new Map<string, UploadEntry>()
    for (const entry of entries) {
      const segments = entry.path.split('/')
      if (segments.some(segment => !segment || segment === '.' || segment === '..'))
        throw new Error('文件路径无效')
      for (let depth = 1; depth < segments.length; depth++) {
        const path = segments.slice(0, depth).join('/')
        expanded.set(path, { path })
      }
      if (!entry.file)
        expanded.set(entry.path, entry)
    }
    for (const entry of [...expanded.values(), ...entries.filter(entry => entry.file)].sort((a, b) => a.path.split('/').length - b.path.split('/').length)) {
      const id = crypto.randomUUID()
      if (entry.file)
        this.sources.set(id, entry.file)
      this.records.push({ id, batch, path: entry.path, name: entry.path.slice(entry.path.lastIndexOf('/') + 1), target, destination, size: entry.file?.size ?? 0, directory: !entry.file, status: 'queued', completed: 0, speed: 0 })
    }
    await this.save()
    return batch
  }

  async reselect(batch: string, entries: UploadEntry[], options: { signal?: AbortSignal, progress?: (value: { name: string, completed: number, total: number }) => void } = {}) {
    const matches: { task: UploadTask, file: File }[] = []
    const issues: string[] = []
    for (const entry of entries) {
      options.signal?.throwIfAborted()
      if (!entry.file)
        continue
      const candidates = this.records.filter(task => task.batch === batch && task.status === 'needs-file' && !matches.some(match => match.task.id === task.id) && (task.path === entry.path || (!entry.path.includes('/') && task.path.endsWith(`/${entry.path}`))))
      if (!candidates.length)
        continue
      const sized = candidates.filter(task => task.size === entry.file!.size)
      if (!sized.length) {
        issues.push(`${entry.path}：文件大小与原文件不一致`)
        continue
      }
      if (!sized.some(task => task.session?.sha1 || task.sha1)) {
        issues.push(`${entry.path}：原任务尚未完成内容校验，请使用重新上传以重新添加文件`)
        continue
      }
      options.progress?.({ name: entry.path, completed: 0, total: entry.file.size })
      const hash = await DriveApi.UploadApi.MultipartUpload.fingerprint(this.source(entry.file), options.signal, value => options.progress?.({ name: entry.path, completed: value.completed, total: value.total }))
      const task = sized.find(task => (task.session?.sha1 ?? task.sha1) === hash)
      if (!task) {
        issues.push(`${entry.path}：文件内容与原文件不一致`)
        continue
      }
      matches.push({ task, file: entry.file })
    }
    options.signal?.throwIfAborted()
    if (!matches.length)
      throw new Error(issues.join('；') || '未找到匹配的文件，请选择原文件或原文件夹')
    for (const { task, file } of matches) {
      this.sources.set(task.id, file)
      task.status = 'queued'
      task.error = undefined
    }
    this.records.filter(task => task.batch === batch && task.directory && task.status === 'paused').forEach(task => task.status = 'queued')
    await this.save()
    return { matched: matches.length, remaining: this.records.filter(task => task.batch === batch && task.status === 'needs-file').length, issues }
  }

  async pause(id?: string, batch?: string) {
    const pending: Promise<void>[] = []
    for (const task of this.records) {
      if ((id && task.id !== id) || (batch && task.batch !== batch) || ['completed', 'cancelled', 'needs-file', 'failed'].includes(task.status))
        continue
      this.intent.set(task.id, 'paused')
      const check = this.checks.get(task.id)
      if (check) {
        check.controller.abort()
        pending.push(check.promise.catch(() => undefined).then(() => undefined))
      }
      const upload = this.active.get(task.id)
      if (upload)
        pending.push(upload.pause())
      task.status = 'paused'
      task.speed = 0
    }
    await Promise.all(pending)
    await this.save()
  }

  async resume(id?: string, status?: 'paused' | 'failed', batch?: string) {
    for (const task of this.records) {
      if ((id && task.id !== id) || (batch && task.batch !== batch) || (status && task.status !== status) || (status === 'failed' && task.remedy === 'restart') || !['paused', 'failed'].includes(task.status))
        continue
      if (this.active.has(task.id) || this.checks.has(task.id))
        continue
      this.intent.delete(task.id)
      task.status = task.directory || this.sources.has(task.id) || (task.session && task.session.phase !== 'uploading') ? 'queued' : 'needs-file'
      task.error = undefined
    }
    await this.save()
  }

  async cancel(id?: string, batch?: string) {
    const selected = this.records.find(task => task.id === id)
    const tasks = this.records.filter((task) => {
      if ((batch && task.batch !== batch) || ['completed', 'cancelled'].includes(task.status))
        return false
      return !id || task.id === id || (selected?.directory && task.batch === selected.batch && task.path.startsWith(`${selected.path}/`))
    })
    tasks.forEach(task => this.intent.set(task.id, 'cancelled'))
    for (const task of tasks) {
      const check = this.checks.get(task.id)
      if (check) {
        check.controller.abort()
        await check.promise.catch(() => undefined)
      }
      const upload = this.active.get(task.id) ?? (task.session
        ? await DriveApi.UploadApi.MultipartUpload.resume(task.session, { size: task.size, read: async () => { throw new Error('取消不读取文件') } }, this.dependencies.client)
        : undefined)
      try {
        if (upload)
          await upload.abort()
        if (upload?.state === 'completed') {
          task.status = 'completed'
          task.pickcode = upload.session?.pickcode ?? task.pickcode
        }
        else {
          task.status = 'cancelled'
        }
        this.sources.delete(task.id)
      }
      catch (error) {
        task.status = 'failed'
        task.error = error instanceof Error ? error.message : String(error)
      }
      task.speed = 0
      await this.save()
    }
  }

  async restart(id: string, replacement?: File) {
    const task = this.records.find(task => task.id === id)
    if (!task || task.directory || !['failed', 'needs-file', 'paused'].includes(task.status))
      throw new Error('此任务不能重新上传')
    const file = replacement ?? this.sources.get(id)
    if (!file)
      return false
    if (file.size !== task.size || ![task.name, task.path.split('/').pop()].includes(file.name))
      throw new Error('请选择原任务的文件，名称或大小不一致')
    const hash = task.session?.sha1 ?? task.sha1
    if (hash && await DriveApi.UploadApi.MultipartUpload.fingerprint(this.source(file)) !== hash)
      throw new Error('文件内容与原任务不一致，请重新选择')
    const parents = this.records.filter(entry => entry.batch === task.batch && entry.directory && task.path.startsWith(`${entry.path}/`)).sort((a, b) => a.path.length - b.path.length)
    const parent = parents[parents.length - 1]
    const cid = task.cid ?? (parent?.status === 'completed' ? parent.remoteId : undefined)
    const destination = cid && parents.length ? [task.destination ?? `目录 ${task.target}`, ...parents.map(entry => entry.name)].join(' / ') : task.destination
    await this.cancel(id)
    if (task.status as TaskStatus === 'completed')
      return true
    if (task.status as TaskStatus !== 'cancelled')
      throw new Error(task.error || '旧上传尚未停止，请稍后重试')
    await this.enqueue([{ path: cid ? file.name : task.path, file }], cid ?? task.target, destination)
    return true
  }

  async clear() {
    const retained = new Set(this.records.filter(task => !['completed', 'cancelled'].includes(task.status)).map(task => task.batch))
    this.records.filter(task => !retained.has(task.batch)).forEach((task) => {
      this.sources.delete(task.id)
      this.intent.delete(task.id)
    })
    this.records = this.records.filter(task => retained.has(task.batch))
    await this.save()
  }

  run(): Promise<void> {
    if (this.running)
      return this.running
    this.running = this.drain().finally(() => {
      this.running = undefined
    })
    return this.running
  }

  private source(file: File) {
    const existing = this.readers.get(file)
    if (existing)
      return existing
    const source = new DriveApi.UploadApi.BlobFileSource(file)
    this.readers.set(file, source)
    return source
  }

  private async save() {
    this.dependencies.changed?.()
    const snapshot = structuredClone({ version: 1, account: this.dependencies.account, tasks: this.records })
    this.saving = this.saving.catch(() => undefined).then(() => this.dependencies.storage.save(snapshot))
    await this.saving
  }

  private async drain() {
    for (const task of this.records) {
      if (task.status !== 'queued')
        continue
      try {
        task.status = 'preparing'
        if (!this.sources.has(task.id) && task.session && task.session.phase !== 'uploading') {
          task.status = 'registering'
          this.dependencies.changed?.()
          const controller = new AbortController()
          const promise = DriveApi.UploadApi.MultipartUpload.confirm(task.session, this.dependencies.client, controller.signal)
          this.checks.set(task.id, { controller, promise })
          const result = await promise
          task.status = result ? 'completed' : this.intent.get(task.id) ?? 'needs-file'
          if (result) {
            task.pickcode = result.pickcode
            task.completed = task.size
            task.session.phase = 'completed'
            task.session.pickcode = result.pickcode
          }
          await this.save()
          if (result)
            this.dependencies.completed?.(task.cid ?? task.target)
          continue
        }
        const parent = task.path.includes('/') ? this.records.find(entry => entry.directory && entry.batch === task.batch && entry.path === task.path.slice(0, task.path.lastIndexOf('/'))) : undefined
        if (parent && (!parent.remoteId || parent.status !== 'completed'))
          throw new Error('父目录尚未创建，请先重试父目录')
        const cid = parent?.remoteId ?? task.target
        if (!task.prepared) {
          const names = new Set([
            ...(await this.dependencies.directory.list(cid)).map(entry => entry.name),
            ...this.records.filter(entry => entry.id !== task.id && entry.cid === cid).map(entry => entry.name),
          ])
          const index = task.directory ? -1 : task.name.lastIndexOf('.')
          const stem = index > 0 ? task.name.slice(0, index) : task.name
          const suffix = index > 0 ? task.name.slice(index) : ''
          let name = task.name
          for (let n = 1; names.has(name); n++)
            name = `${stem} (${n})${suffix}`
          task.name = name
          task.cid = cid
          task.prepared = true
          await this.save()
        }
        if (task.directory) {
          const existing = task.attempted ? (await this.dependencies.directory.list(cid)).filter(entry => entry.directory && entry.name === task.name) : []
          if (existing.length > 1)
            throw new Error('同名目录不唯一，无法确定恢复目标')
          if (!this.intent.has(task.id))
            await this.dependencies.client.account(this.dependencies.account)
          task.attempted = true
          await this.save()
          const intent = this.intent.get(task.id)
          if (intent) {
            task.status = intent
            await this.save()
            continue
          }
          task.remoteId = existing[0]?.id ?? await this.dependencies.directory.create(cid, task.name)
          task.status = 'completed'
          await this.save()
          this.dependencies.completed?.(cid)
          continue
        }
        const intent = this.intent.get(task.id)
        if (intent) {
          task.status = intent
          await this.save()
          continue
        }
        const file = this.sources.get(task.id)
        if (!file) {
          task.status = 'needs-file'
          continue
        }
        if (task.attempted && !task.session && task.sha1) {
          const found = (await this.dependencies.directory.list(cid)).filter(entry => !entry.directory && entry.name === task.name)
          const registered = found.find(entry => entry.sha1?.toUpperCase() === task.sha1 && entry.size === task.size && entry.pickcode)
          if (registered) {
            task.status = 'completed'
            task.pickcode = registered.pickcode
            task.completed = task.size
            this.sources.delete(task.id)
            await this.save()
            this.dependencies.completed?.(cid)
            continue
          }
          if (found.length)
            throw new Error('目标同名文件内容不同，请重新添加任务以保留两份')
        }
        const source = this.source(file)
        let sample = { time: performance.now(), bytes: 0 }
        const callbacks = {
          expectedSha1: task.sha1,
          onFingerprint: async (hash: string) => {
            task.sha1 = hash
            task.attempted = true
            await this.save()
          },
          onCheckpoint: async (session: Api.UploadApi.UploadSession) => {
            task.session = session
            task.sha1 = session.sha1
            await this.save()
          },
          onState: (state: Api.UploadApi.UploadState) => {
            if (state === 'uploading') {
              sample = { time: performance.now(), bytes: task.session?.parts.reduce((sum, part) => sum + part.size, 0) ?? 0 }
              task.samples = 0
              task.speed = 0
            }
            if (state !== 'idle' && state !== 'aborted' && (!this.intent.has(task.id) || state === 'completed'))
              task.status = state
            this.dependencies.changed?.()
          },
          onProgress: (progress: Api.UploadApi.Progress) => {
            const now = performance.now()
            if (task.status === 'hashing')
              task.preparedBytes = progress.completed
            else
              task.completed = progress.completed
            if (task.status === 'uploading' && progress.completed > sample.bytes) {
              task.speed = (progress.completed - sample.bytes) / Math.max(0.001, (now - sample.time) / 1000)
              task.samples = (task.samples ?? 0) + 1
              sample = { time: now, bytes: progress.completed }
            }
            this.dependencies.changed?.()
          },
        }
        const upload = task.session
          ? await DriveApi.UploadApi.MultipartUpload.resume(task.session, source, this.dependencies.client, callbacks)
          : new DriveApi.UploadApi.MultipartUpload({ source, filename: task.name, userid: this.dependencies.account, target: `U_1_${task.cid}`, client: this.dependencies.client, ...callbacks })
        this.active.set(task.id, upload)
        const result = await upload.start()
        task.status = 'completed'
        task.instant = result.instant
        task.pickcode = result.pickcode
        task.sha1 = result.sha1
        task.completed = task.size
        this.sources.delete(task.id)
        this.dependencies.completed?.(task.cid!)
      }
      catch (error) {
        task.status = this.intent.get(task.id) ?? 'failed'
        task.error = task.status === 'failed' ? error instanceof Error ? error.message : String(error) : undefined
        const failure = Core.toDrive115Error(error)
        task.remedy = failure.action === 'relogin' || failure.action === 'verify' ? failure.action : failure.statusCode === 404 && task.session ? 'restart' : 'retry'
      }
      finally {
        this.active.delete(task.id)
        this.checks.delete(task.id)
        task.speed = 0
      }
      await this.save()
    }
  }
}
