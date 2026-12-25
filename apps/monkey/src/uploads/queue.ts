import type { Api } from '@115master/drive115'
import type { UploadSource } from './sources'
import type { UploadHandle, UploadTransport } from './transport'
import { Core, Api as DriveApi } from '@115master/drive115'
import { randomUUID } from '../utils/randomUUID'
import { createUploadTransport } from './transport'

export interface UploadEntry { path: string, root?: string, file?: File, source?: UploadSource }
export interface RemoteEntry { id: string, name: string, directory: boolean, sha1?: string, size?: number, pickcode?: string }
export type TaskStatus = 'queued' | 'preparing' | 'hashing' | 'uploading' | 'registering' | 'paused' | 'needs-file' | 'needs-permission' | 'failed' | 'completed' | 'cancelled'
export type ClearableTaskStatus = Extract<TaskStatus, 'completed' | 'failed' | 'cancelled'>
export interface UploadTask {
  id: string
  batch: string
  /** 任务创建时间（毫秒）；旧记录可能缺失。 */
  createdAt?: number
  root?: string
  hidden?: boolean
  path: string
  name: string
  target: string
  destination?: string
  restartable?: boolean
  origin?: { id: string, name: string }
  instant?: boolean
  preparedBytes?: number
  remedy?: 'retry' | 'restart' | 'relogin' | 'verify' | 'check'
  uncertain?: boolean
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
  transport?: UploadTransport
  storage: { load: () => Promise<unknown>, save: (value: unknown) => Promise<void> }
  sources?: { load: (id: string) => Promise<UploadSource | undefined>, save: (id: string, source: UploadSource) => Promise<void>, remove: (id: string) => Promise<void> }
  directory: { list: (cid: string) => Promise<RemoteEntry[]>, create: (cid: string, name: string) => Promise<string> }
  changed?: () => void
  completed?: (cid: string) => void
}

const PROGRESS_NOTIFY_INTERVAL_MS = 200
const COMPLETED_NOTIFY_INTERVAL_MS = 10_000

function cloneSession(session: Api.UploadApi.UploadSession): Api.UploadApi.UploadSession {
  return {
    ...session,
    callback: { ...session.callback },
    parts: session.parts.map(part => ({ ...part })),
  }
}

function cloneRecord(task: UploadTask): UploadTask {
  return {
    ...task,
    origin: task.origin ? { ...task.origin } : undefined,
    session: task.session ? cloneSession(task.session) : undefined,
  }
}

function freezeSnapshot(task: UploadTask): UploadTask {
  if (task.origin)
    Object.freeze(task.origin)
  if (task.session) {
    Object.freeze(task.session.callback)
    for (const part of task.session.parts)
      Object.freeze(part)
    Object.freeze(task.session.parts)
    Object.freeze(task.session)
  }
  return Object.freeze(task)
}

/** 应用级任务队列，不依赖页面或 Vue 组件生命周期。 */
export class UploadQueue {
  private records: UploadTask[] = []
  private sources = new Map<string, File>()
  private origins = new Map<string, UploadSource>()
  private readers = new WeakMap<File, Api.UploadApi.BlobFileSource>()
  private active = new Map<string, UploadHandle>()
  private transport: UploadTransport
  private checks = new Map<string, { controller: AbortController, promise: Promise<unknown> }>()
  private intent = new Map<string, 'paused' | 'cancelled'>()
  private cancelling = new Map<string, number>()
  private restarting = new Map<string, Promise<boolean>>()
  private notified = new WeakSet<UploadTask>()
  private viewSnapshots = new Map<string, UploadTask>()
  private persistedSnapshots = new Map<string, UploadTask>()
  private tasksCache?: readonly UploadTask[]
  private remoteNames = new Map<string, Set<string>>()
  private reservedNames = new Map<string, Set<string>>()
  private draining = false
  private progressNotifyTimer?: ReturnType<typeof setTimeout>
  private lastProgressNotify = 0
  private pendingProgressNotify = false
  private pendingCompleted = new Set<string>()
  private lastCompletedNotify = new Map<string, number>()
  private saveVersion = 0
  private savedVersion = 0
  private flushing?: Promise<void>
  private running?: Promise<void>
  private requested = false
  private saving: Promise<void> = Promise.resolve()

  constructor(private dependencies: Dependencies) {
    this.transport = dependencies.transport ?? createUploadTransport(dependencies.client)
  }

  get tasks(): readonly UploadTask[] {
    if (this.tasksCache)
      return this.tasksCache
    const visible: UploadTask[] = []
    for (const task of this.records) {
      if (task.hidden)
        continue
      let snapshot = this.viewSnapshots.get(task.id)
      if (!snapshot) {
        const source = this.origins.get(task.id)
        snapshot = freezeSnapshot({
          ...cloneRecord(task),
          restartable: this.sources.has(task.id) || !!source,
          origin: source ? { id: source.id, name: source.handle.name } : undefined,
        })
        this.viewSnapshots.set(task.id, snapshot)
      }
      visible.push(snapshot)
    }
    this.tasksCache = Object.freeze(visible)
    return this.tasksCache
  }

  async load() {
    const value = await this.dependencies.storage.load()
    if (value === null || value === undefined)
      return
    if (typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('account' in value) || value.account !== this.dependencies.account || !('tasks' in value) || !Array.isArray(value.tasks))
      throw new Error('上传记录无效，未覆盖已有记录')
    const statuses = new Set(['queued', 'preparing', 'hashing', 'uploading', 'registering', 'paused', 'needs-file', 'needs-permission', 'failed', 'completed', 'cancelled'])
    for (const task of value.tasks as UploadTask[]) {
      if (!task || typeof task.id !== 'string' || typeof task.batch !== 'string' || typeof task.path !== 'string' || typeof task.name !== 'string' || !/^\d+$/.test(task.target) || !Number.isSafeInteger(task.size) || task.size < 0 || !statuses.has(task.status))
        throw new Error('上传记录损坏，未覆盖已有记录')
    }
    this.records = structuredClone(value.tasks as UploadTask[]).map(task => ({ ...task, speed: 0, samples: 0, preparedBytes: 0, completed: task.status === 'completed' ? task.size : task.session?.parts.reduce((sum, part) => sum + part.size, 0) ?? 0, status: ['completed', 'cancelled', 'paused'].includes(task.status) ? task.status : task.uncertain ? 'failed' : task.directory ? 'queued' : (task.session && task.session.phase !== 'uploading') || (task.attempted && !task.session && task.sha1) ? 'queued' : 'needs-file' }))
    for (const task of this.records) {
      if (task.directory || ['completed', 'cancelled'].includes(task.status))
        continue
      if (task.status === 'needs-file')
        task.error = '未保存可恢复的本地来源，无法继续此任务。'
      const source = await this.dependencies.sources?.load(task.id).catch(() => {
        task.error = '无法读取已保存的本地来源，无法继续此任务。'
        return undefined
      })
      if (source) {
        this.origins.set(task.id, source)
        if (task.status !== 'paused' && !task.uncertain)
          task.status = 'queued'
        if (task.uncertain && !['completed', 'cancelled', 'paused'].includes(task.status))
          task.status = 'failed'
      }
    }
    this.invalidateAllSnapshots()
    this.notifyChanged()
  }

  async enqueue(entries: UploadEntry[], target: string, destination?: string) {
    if (!/^\d+$/.test(target))
      throw new Error('请选择上传目标目录')
    const batch = randomUUID()
    const createdAt = Date.now()
    const roots = new Map<string, string>()
    entries = entries.map((entry) => {
      if (entry.root)
        return entry
      const name = entry.path.split('/')[0]
      if (!entry.file && !entry.path.includes('/'))
        roots.set(name, randomUUID())
      return { ...entry, root: roots.get(name) }
    })
    const expanded = new Map<string, UploadEntry>()
    for (const entry of entries) {
      const segments = entry.path.split('/')
      if (segments.some(segment => !segment || segment === '.' || segment === '..'))
        throw new Error('文件路径无效')
      for (let depth = 1; depth < segments.length; depth++) {
        const path = segments.slice(0, depth).join('/')
        expanded.set(JSON.stringify([entry.root, path]), { path, root: entry.root })
      }
      if (!entry.file)
        expanded.set(JSON.stringify([entry.root, entry.path]), entry)
    }
    const pending = [...expanded.values(), ...entries.filter(entry => entry.file)].sort((a, b) => a.path.split('/').length - b.path.split('/').length).map(entry => ({ id: randomUUID(), entry }))
    try {
      for (const { id, entry } of pending) {
        if (entry.source)
          await this.dependencies.sources?.save(id, entry.source)
      }
      const records: UploadTask[] = pending.map(({ id, entry }) => ({ id, batch, createdAt, root: entry.root, path: entry.path, name: entry.path.slice(entry.path.lastIndexOf('/') + 1), target, destination, size: entry.file?.size ?? 0, directory: !entry.file, status: 'queued', completed: 0, speed: 0 }))
      const persistedNew = records.map(record => cloneRecord(record))
      this.saving = this.saving.catch(() => undefined).then(async () => {
        await this.dependencies.storage.save({ version: 1, account: this.dependencies.account, tasks: [...this.persistedTasks(), ...persistedNew] })
        for (const { id, entry } of pending) {
          if (entry.file)
            this.sources.set(id, entry.file)
          if (entry.source)
            this.origins.set(id, entry.source)
        }
        for (let i = 0; i < records.length; i++)
          this.persistedSnapshots.set(records[i].id, persistedNew[i])
        this.records.push(...records)
        this.tasksCache = undefined
        this.notifyChanged()
      })
      await this.saving
    }
    catch (error) {
      await Promise.all(pending.filter(item => item.entry.source).map(item => this.dependencies.sources?.remove(item.id).catch(() => undefined)))
      throw error
    }
    return batch
  }

  /** 直接由点击调用；第一次 await 前发起授权，保留浏览器的用户激活。 */
  async authorize(batch: string, id?: string) {
    const task = this.records.find(task => task.batch === batch && (!id || task.id === id) && task.status === 'needs-permission')
    const source = task && this.origins.get(task.id)
    if (!source)
      return
    const permission = await source.handle.requestPermission({ mode: 'read' })
    if (permission !== 'granted')
      return
    for (const task of this.records) {
      if (task.status !== 'needs-permission' || this.origins.get(task.id)?.id !== source.id)
        continue
      task.status = 'queued'
      task.error = undefined
      this.invalidateTask(task.id)
    }
    await this.save()
  }

  async pause(id?: string, batch?: string, ids?: readonly string[]) {
    const selected = this.records.find(task => task.id === id)
    const pending: Promise<void>[] = []
    for (const task of this.records) {
      if (ids && !ids.includes(task.id))
        continue
      if ((id && task.id !== id && !(selected?.directory && task.batch === selected.batch && task.root === selected.root && task.path.startsWith(`${selected.path}/`))) || (batch && task.batch !== batch) || ['completed', 'cancelled', 'needs-file', 'needs-permission', 'failed'].includes(task.status))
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
      this.invalidateTask(task.id)
    }
    await Promise.all(pending)
    await this.save()
  }

  async resume(id?: string, status?: 'paused' | 'failed', batch?: string, ids?: readonly string[]) {
    const selected = this.records.find(task => task.id === id)
    for (const task of this.records) {
      if (ids && !ids.includes(task.id))
        continue
      if ((id && task.id !== id && !(selected?.directory && task.batch === selected.batch && task.root === selected.root && task.path.startsWith(`${selected.path}/`))) || (batch && task.batch !== batch) || (status && task.status !== status) || (status === 'failed' && task.remedy === 'restart') || !['paused', 'failed'].includes(task.status))
        continue
      if (this.active.has(task.id) || this.checks.has(task.id))
        continue
      this.intent.delete(task.id)
      task.status = task.directory || this.sources.has(task.id) || this.origins.has(task.id) || (task.session && task.session.phase !== 'uploading') ? 'queued' : 'needs-file'
      task.error = undefined
      this.invalidateTask(task.id)
    }
    await this.save()
  }

  async cancel(id?: string, batch?: string, ids?: readonly string[]) {
    const selected = this.records.find(task => task.id === id)
    const tasks = this.records.filter((task) => {
      if (ids && !ids.includes(task.id))
        return false
      if ((batch && task.batch !== batch) || ['completed', 'cancelled'].includes(task.status))
        return false
      return !id || task.id === id || (selected?.directory && task.batch === selected.batch && task.root === selected.root && task.path.startsWith(`${selected.path}/`))
    })
    const cancelling = new Set(tasks.map(task => task.id))
    for (const taskId of cancelling) {
      this.intent.set(taskId, 'cancelled')
      this.cancelling.set(taskId, (this.cancelling.get(taskId) ?? 0) + 1)
    }
    const finishCancel = (taskId: string) => {
      if (!cancelling.delete(taskId))
        return
      const count = this.cancelling.get(taskId) ?? 0
      if (count <= 1)
        this.cancelling.delete(taskId)
      else
        this.cancelling.set(taskId, count - 1)
    }
    try {
      for (const task of tasks) {
        const abandon = ['needs-file', 'needs-permission'].includes(task.status)
        try {
          const check = this.checks.get(task.id)
          if (check) {
            check.controller.abort()
            await check.promise.catch(() => undefined)
          }
          const upload = this.active.get(task.id) ?? (task.session
            ? await this.transport.open({ kind: 'resume', session: task.session, source: { size: task.size, read: async () => { throw new Error('取消不读取文件') } } })
            : undefined)
          if (upload)
            await upload.abort()
          if (upload?.state === 'completed' || task.status === 'completed') {
            task.status = 'completed'
            task.pickcode = upload?.session?.pickcode ?? task.pickcode
            task.completed = task.size
            this.notifyCompleted(task)
          }
          else {
            task.status = 'cancelled'
          }
          this.sources.delete(task.id)
        }
        catch (error) {
          task.status = abandon ? 'cancelled' : 'failed'
          task.error = abandon ? undefined : error instanceof Error ? error.message : String(error)
          if (task.session?.phase === 'registering') {
            task.uncertain = true
            task.remedy = 'check'
          }
          if (abandon)
            this.sources.delete(task.id)
        }
        finally {
          task.speed = 0
          finishCancel(task.id)
          this.invalidateTask(task.id)
          if (task.cid) {
            if (task.status === 'completed')
              this.remoteNames.get(task.cid)?.add(task.name)
            this.invalidateReservedNames(task.cid)
          }
        }
      }
    }
    finally {
      for (const taskId of [...cancelling])
        finishCancel(taskId)
      if (tasks.length)
        this.invalidateReservedNames()
    }
    if (tasks.length)
      await this.save()
  }

  async forget(id: string) {
    const task = this.records.find(task => task.id === id)
    if (!task?.uncertain || !['failed', 'paused', 'needs-file', 'needs-permission'].includes(task.status))
      throw new Error('此任务无需停止核对')
    task.status = 'cancelled'
    task.error = '已停止核对，网盘中可能已有文件。'
    this.sources.delete(id)
    this.invalidateTask(id)
    this.invalidateReservedNames(task.cid)
    await this.save()
  }

  restart(id: string, acknowledged = false) {
    const pending = this.restarting.get(id)
    if (pending)
      return pending
    const restart = this.restartOnce(id, acknowledged).finally(() => this.restarting.delete(id))
    this.restarting.set(id, restart)
    return restart
  }

  async clear(status?: ClearableTaskStatus) {
    const statuses = new Set<ClearableTaskStatus>(status ? [status] : ['completed', 'cancelled'])
    for (const task of this.records) {
      if (statuses.has(task.status as ClearableTaskStatus)) {
        task.hidden = true
        this.invalidateTask(task.id)
      }
    }
    this.records = this.records.filter((task) => {
      if (!task.hidden || (task.directory && this.records.some(entry => !entry.hidden && !['completed', 'cancelled'].includes(entry.status) && entry.batch === task.batch && entry.root === task.root && entry.path.startsWith(`${task.path}/`))))
        return true
      this.sources.delete(task.id)
      this.intent.delete(task.id)
      this.viewSnapshots.delete(task.id)
      this.persistedSnapshots.delete(task.id)
      return false
    })
    this.tasksCache = undefined
    this.invalidateReservedNames()
    await this.save()
  }

  run(): Promise<void> {
    if (this.running) {
      this.requested = true
      return this.running
    }
    this.running = (async () => {
      do {
        this.requested = false
        await this.drain()
      } while (this.requested && this.records.some(task => task.status === 'queued'))
    })().finally(() => {
      this.running = undefined
    })
    return this.running
  }

  private hasQueuedForCid(cid: string) {
    for (const entry of this.records) {
      if (entry.status !== 'queued' || this.intent.has(entry.id))
        continue
      const entryCid = entry.cid ?? (!entry.path.includes('/') ? entry.target : undefined)
      if (entryCid === cid)
        return true
    }
    return false
  }

  private flushCompleted(cid?: string) {
    if (cid !== undefined) {
      if (!this.pendingCompleted.delete(cid))
        return
      this.lastCompletedNotify.set(cid, performance.now())
      this.dependencies.completed?.(cid)
      return
    }
    if (this.pendingCompleted.size === 0)
      return
    const cids = [...this.pendingCompleted]
    this.pendingCompleted.clear()
    const now = performance.now()
    for (const targetCid of cids) {
      this.lastCompletedNotify.set(targetCid, now)
      this.dependencies.completed?.(targetCid)
    }
  }

  private notifyCompleted(task: UploadTask) {
    if (this.notified.has(task))
      return
    this.notified.add(task)
    const cid = task.cid ?? task.target
    if (!this.draining || !this.hasQueuedForCid(cid)) {
      this.pendingCompleted.delete(cid)
      this.lastCompletedNotify.set(cid, performance.now())
      this.dependencies.completed?.(cid)
      return
    }
    this.pendingCompleted.add(cid)
    const now = performance.now()
    const last = this.lastCompletedNotify.get(cid)
    if (last === undefined) {
      this.lastCompletedNotify.set(cid, now)
      return
    }
    if (now - last >= COMPLETED_NOTIFY_INTERVAL_MS)
      this.flushCompleted(cid)
  }

  private async restartOnce(id: string, acknowledged: boolean) {
    const task = this.records.find(task => task.id === id)
    if (!task || task.directory || this.active.has(id) || this.checks.has(id) || !['failed', 'needs-file', 'paused'].includes(task.status))
      throw new Error('此任务不能重新上传')
    if (task.uncertain) {
      if (!acknowledged)
        throw new Error('上传结果未确认，重新上传可能产生重复文件，请先确认')
      const result = task.session && await this.transport.confirm(task.session)
      if (result) {
        task.status = 'completed'
        task.pickcode = result.pickcode
        task.completed = task.size
        task.uncertain = false
        if (task.session) {
          task.session.phase = 'completed'
          task.session.pickcode = result.pickcode
        }
        this.sources.delete(id)
        this.invalidateTask(id)
        await this.save()
        this.notifyCompleted(task)
        return false
      }
    }
    const file = this.sources.get(id) ?? await this.read(task)
    if (!file) {
      await this.save()
      return false
    }
    if (file.size !== task.size || ![task.name, task.path.split('/').pop()].includes(file.name))
      throw new Error('本地文件名称或大小已变化，无法继续此任务')
    const hash = task.session?.sha1 ?? task.sha1
    if (hash && await DriveApi.UploadApi.MultipartUpload.fingerprint(this.source(file)) !== hash)
      throw new Error('本地文件内容已变化，无法继续此任务')
    const parents = this.records.filter(entry => entry.batch === task.batch && entry.root === task.root && entry.directory && task.path.startsWith(`${entry.path}/`)).sort((a, b) => a.path.length - b.path.length)
    const parent = parents[parents.length - 1]
    const cid = task.cid ?? (parent?.status === 'completed' ? parent.remoteId : undefined)
    const destination = cid && parents.length ? [task.destination ?? `目录 ${task.target}`, ...parents.map(entry => entry.name)].join(' / ') : task.destination
    const origin = this.origins.get(id)
    if (task.uncertain) {
      task.status = 'failed'
      this.invalidateTask(id)
      await this.forget(id)
    }
    else {
      await this.cancel(id)
    }
    if (task.status as TaskStatus === 'completed')
      return true
    if (task.status as TaskStatus !== 'cancelled')
      throw new Error(task.error || '旧上传尚未停止，请稍后重试')
    await this.enqueue([{ path: cid ? file.name : task.path, file, source: origin }], cid ?? task.target, destination)
    return true
  }

  private source(file: File) {
    const existing = this.readers.get(file)
    if (existing)
      return existing
    const source = new DriveApi.UploadApi.BlobFileSource(file)
    this.readers.set(file, source)
    return source
  }

  private async read(task: UploadTask) {
    const source = this.origins.get(task.id)
    if (!source) {
      task.status = 'needs-file'
      task.error = '未保存可恢复的本地来源，无法继续此任务。'
      this.invalidateTask(task.id)
      return
    }
    const controller = new AbortController()
    const promise = (async () => {
      try {
        const permission = await source.handle.queryPermission({ mode: 'read' })
        controller.signal.throwIfAborted()
        if (permission !== 'granted') {
          task.status = 'needs-permission'
          task.error = undefined
          this.invalidateTask(task.id)
          return
        }
        let handle = source.handle
        for (const [index, name] of source.path.entries()) {
          if (handle.kind !== 'directory')
            throw new Error('本地来源路径无效')
          handle = index === source.path.length - 1 ? await handle.getFileHandle(name) : await handle.getDirectoryHandle(name)
        }
        if (handle.kind !== 'file')
          throw new Error('本地来源不是文件')
        const file = await handle.getFile()
        controller.signal.throwIfAborted()
        const hash = task.session?.sha1 ?? task.sha1
        if (file.size !== task.size || file.name !== task.path.split('/').pop() || (!hash && file.lastModified !== source.modified)) {
          task.status = 'needs-file'
          task.error = '本地文件已发生变化，无法继续此任务。'
          this.invalidateTask(task.id)
          return
        }
        if (hash) {
          task.status = 'hashing'
          this.invalidateTask(task.id)
          this.notifyChanged()
          const actual = await DriveApi.UploadApi.MultipartUpload.fingerprint(this.source(file), controller.signal, (progress) => {
            task.preparedBytes = progress.completed
            this.invalidateTask(task.id)
            this.notifyProgressChanged()
          })
          controller.signal.throwIfAborted()
          if (actual !== hash) {
            task.status = 'needs-file'
            task.error = '本地文件内容已发生变化，无法继续此任务。'
            this.invalidateTask(task.id)
            return
          }
        }
        task.error = undefined
        this.sources.set(task.id, file)
        this.invalidateTask(task.id)
        return file
      }
      catch (error) {
        task.status = this.intent.get(task.id) ?? (error instanceof DOMException && error.name === 'NotAllowedError' ? 'needs-permission' : 'needs-file')
        task.error = task.status === 'needs-file' ? '本地文件不可用，文件可能已移动、删除或无法读取。' : undefined
        this.invalidateTask(task.id)
      }
    })()
    this.checks.set(task.id, { controller, promise })
    try {
      return await promise
    }
    finally { this.checks.delete(task.id) }
  }

  private invalidateTask(id: string) {
    this.viewSnapshots.delete(id)
    this.persistedSnapshots.delete(id)
    this.tasksCache = undefined
  }

  private invalidateAllSnapshots() {
    this.viewSnapshots.clear()
    this.persistedSnapshots.clear()
    this.tasksCache = undefined
  }

  private persistedTasks(): UploadTask[] {
    const tasks: UploadTask[] = []
    for (const task of this.records) {
      let snapshot = this.persistedSnapshots.get(task.id)
      if (!snapshot) {
        snapshot = cloneRecord(task)
        this.persistedSnapshots.set(task.id, snapshot)
      }
      tasks.push(snapshot)
    }
    return tasks
  }

  private clearProgressNotify() {
    if (this.progressNotifyTimer !== undefined) {
      clearTimeout(this.progressNotifyTimer)
      this.progressNotifyTimer = undefined
    }
    this.pendingProgressNotify = false
  }

  private notifyChanged() {
    this.clearProgressNotify()
    this.lastProgressNotify = performance.now()
    this.dependencies.changed?.()
  }

  private notifyProgressChanged() {
    const now = performance.now()
    const elapsed = now - this.lastProgressNotify
    if (elapsed >= PROGRESS_NOTIFY_INTERVAL_MS) {
      this.clearProgressNotify()
      this.lastProgressNotify = now
      this.dependencies.changed?.()
      return
    }
    this.pendingProgressNotify = true
    if (this.progressNotifyTimer === undefined) {
      this.progressNotifyTimer = setTimeout(() => {
        this.progressNotifyTimer = undefined
        if (!this.pendingProgressNotify)
          return
        this.pendingProgressNotify = false
        this.lastProgressNotify = performance.now()
        this.dependencies.changed?.()
      }, Math.max(0, PROGRESS_NOTIFY_INTERVAL_MS - elapsed))
    }
  }

  private invalidateDirectoryCache(cid?: string) {
    if (cid === undefined) {
      this.remoteNames.clear()
      this.reservedNames.clear()
      return
    }
    this.remoteNames.delete(cid)
    this.reservedNames.delete(cid)
  }

  private invalidateReservedNames(cid?: string) {
    if (cid === undefined) {
      this.reservedNames.clear()
      return
    }
    this.reservedNames.delete(cid)
  }

  private async listRemoteNames(cid: string): Promise<Set<string>> {
    const cached = this.remoteNames.get(cid)
    if (cached)
      return cached
    const entries = await this.dependencies.directory.list(cid)
    const names = new Set(entries.map(entry => entry.name))
    if (this.draining)
      this.remoteNames.set(cid, names)
    return names
  }

  private getReservedNames(cid: string): Set<string> {
    let names = this.reservedNames.get(cid)
    if (!names) {
      names = new Set<string>()
      for (const entry of this.records) {
        if (this.reservesName(entry, cid))
          names.add(entry.name)
      }
      if (this.draining)
        this.reservedNames.set(cid, names)
    }
    return names
  }

  private async persist() {
    const targetVersion = ++this.saveVersion
    if (!this.flushing) {
      this.flushing = (async () => {
        while (this.savedVersion < this.saveVersion) {
          const version = this.saveVersion
          const payload = { version: 1, account: this.dependencies.account, tasks: this.persistedTasks() }
          this.saving = this.saving.catch(() => undefined).then(() => this.dependencies.storage.save(payload))
          await this.saving
          this.savedVersion = version
        }
      })().finally(() => {
        this.flushing = undefined
      })
    }
    while (this.savedVersion < targetVersion) {
      const active = this.flushing
      if (!active) {
        await this.persist()
        return
      }
      await active
    }
  }

  private async save() {
    this.notifyChanged()
    await this.persist()
    if (this.origins.size === 0)
      return
    const retained = new Set(this.records.filter(task => !['completed', 'cancelled'].includes(task.status)).map(task => task.id))
    for (const id of [...this.origins.keys()]) {
      if (retained.has(id))
        continue
      try {
        await this.dependencies.sources?.remove(id)
        this.origins.delete(id)
        this.invalidateTask(id)
      }
      catch { /* 清理失败保留引用，后续保存时重试，不影响已完成任务。 */ }
    }
  }

  private reservesName(entry: UploadTask, cid: string) {
    if (entry.cid !== cid)
      return false
    if (entry.status !== 'cancelled')
      return true
    return !!entry.uncertain
      || !!entry.remoteId
      || !!entry.pickcode
      || this.cancelling.has(entry.id)
      || this.active.has(entry.id)
      || this.checks.has(entry.id)
  }

  private async drain() {
    this.draining = true
    const directories = new Map<string, UploadTask>()
    for (const entry of this.records) {
      if (entry.directory)
        directories.set(`${entry.batch}\0${entry.root ?? ''}\0${entry.path}`, entry)
    }
    try {
      for (const task of this.records) {
        if (task.status !== 'queued' || this.intent.has(task.id))
          continue
        const parentPath = task.path.includes('/') ? task.path.slice(0, task.path.lastIndexOf('/')) : undefined
        let parent: UploadTask | undefined
        if (parentPath !== undefined) {
          const parentKey = `${task.batch}\0${task.root ?? ''}\0${parentPath}`
          parent = directories.get(parentKey)
          if (!parent) {
            parent = this.records.find(entry => entry.directory && entry.batch === task.batch && entry.root === task.root && entry.path === parentPath)
            if (parent)
              directories.set(parentKey, parent)
          }
        }
        if (parent && (!parent.remoteId || parent.status !== 'completed')) {
          task.error = '等待父目录准备完成'
          this.invalidateTask(task.id)
          await this.save()
          continue
        }
        try {
          const interrupted = () => this.intent.has(task.id) || task.hidden || task.status === 'queued'
          task.status = 'preparing'
          task.error = undefined
          this.invalidateTask(task.id)
          if ((!this.sources.has(task.id) || task.uncertain) && task.session && task.session.phase !== 'uploading') {
            task.status = 'registering'
            this.invalidateTask(task.id)
            this.notifyChanged()
            const controller = new AbortController()
            const promise = this.transport.confirm(task.session, controller.signal)
            this.checks.set(task.id, { controller, promise })
            const result = await promise
            this.checks.delete(task.id)
            if (result) {
              task.status = 'completed'
              task.pickcode = result.pickcode
              task.completed = task.size
              task.session.phase = 'completed'
              task.session.pickcode = result.pickcode
              task.uncertain = false
              this.invalidateTask(task.id)
              this.remoteNames.get(task.cid ?? task.target)?.add(task.name)
              await this.save()
              this.notifyCompleted(task)
              continue
            }
            const intent = this.intent.get(task.id)
            if (intent) {
              task.status = intent
              this.invalidateTask(task.id)
              await this.save()
              continue
            }
            if (task.uncertain)
              throw new Error('暂时无法确认文件是否已保存到网盘，可稍后核对结果。重新上传可能产生重复文件。')
          }
          const cid = parent?.remoteId ?? task.target
          if (!task.prepared) {
            const remote = await this.listRemoteNames(cid)
            const reserved = this.getReservedNames(cid)
            const index = task.directory ? -1 : task.name.lastIndexOf('.')
            const stem = index > 0 ? task.name.slice(0, index) : task.name
            const suffix = index > 0 ? task.name.slice(index) : ''
            let name = task.name
            for (let n = 1; remote.has(name) || reserved.has(name); n++)
              name = `${stem} (${n})${suffix}`
            task.name = name
            task.cid = cid
            task.prepared = true
            if (this.reservesName(task, cid))
              reserved.add(name)
            this.invalidateTask(task.id)
            await this.save()
          }
          if (task.directory) {
            let existing: RemoteEntry[] = []
            if (task.attempted) {
              const entries = await this.dependencies.directory.list(cid)
              this.remoteNames.set(cid, new Set(entries.map(entry => entry.name)))
              existing = entries.filter(entry => entry.directory && entry.name === task.name)
            }
            if (existing.length > 1)
              throw new Error('同名目录不唯一，无法确定恢复目标')
            if (!this.intent.has(task.id))
              await this.dependencies.client.account(this.dependencies.account)
            task.attempted = true
            this.invalidateTask(task.id)
            await this.save()
            const intent = this.intent.get(task.id)
            if (intent) {
              task.status = intent
              this.invalidateTask(task.id)
              await this.save()
              continue
            }
            task.remoteId = existing[0]?.id ?? await this.dependencies.directory.create(cid, task.name)
            this.remoteNames.get(cid)?.add(task.name)
            if (interrupted()) {
              this.invalidateTask(task.id)
              await this.save()
              continue
            }
            task.status = 'completed'
            this.invalidateTask(task.id)
            await this.save()
            this.notifyCompleted(task)
            continue
          }
          const intent = this.intent.get(task.id)
          if (intent) {
            task.status = intent
            this.invalidateTask(task.id)
            await this.save()
            continue
          }
          if (task.attempted && !task.session && task.sha1) {
            const entries = await this.dependencies.directory.list(cid)
            this.remoteNames.set(cid, new Set(entries.map(entry => entry.name)))
            const found = entries.filter(entry => !entry.directory && entry.name === task.name)
            if (interrupted())
              continue
            const registered = found.find(entry => entry.sha1?.toUpperCase() === task.sha1 && entry.size === task.size && entry.pickcode)
            if (registered) {
              task.status = 'completed'
              task.pickcode = registered.pickcode
              task.completed = task.size
              this.sources.delete(task.id)
              this.invalidateTask(task.id)
              await this.save()
              this.notifyCompleted(task)
              continue
            }
            if (found.length)
              throw new Error('目标同名文件内容不同，请重新添加任务以保留两份')
          }
          const file = this.sources.get(task.id) ?? await this.read(task)
          if (!file || interrupted()) {
            await this.save()
            continue
          }
          const source = this.source(file)
          let sample = { time: performance.now(), bytes: 0 }
          const callbacks = {
            expectedSha1: task.sha1,
            onFingerprint: async (hash: string) => {
              task.sha1 = hash
              task.attempted = true
              this.invalidateTask(task.id)
              await this.persist()
            },
            onCheckpoint: async (session: Api.UploadApi.UploadSession) => {
              task.session = session
              task.sha1 = session.sha1
              this.invalidateTask(task.id)
              await this.persist()
            },
            onState: (state: Api.UploadApi.UploadState) => {
              if (state === 'uploading') {
                sample = { time: performance.now(), bytes: task.session?.parts.reduce((sum, part) => sum + part.size, 0) ?? 0 }
                task.samples = 0
                task.speed = 0
              }
              if (state !== 'idle' && state !== 'aborted' && (!this.intent.has(task.id) || state === 'completed'))
                task.status = state
              this.invalidateTask(task.id)
              this.notifyChanged()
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
              this.invalidateTask(task.id)
              this.notifyProgressChanged()
            },
          }
          const upload = task.session
            ? await this.transport.open({ kind: 'resume', session: task.session, source, options: callbacks })
            : await this.transport.open({ kind: 'new', options: { source, filename: task.name, userid: this.dependencies.account, target: `U_1_${task.cid}`, ...callbacks } })
          if (interrupted())
            continue
          this.active.set(task.id, upload)
          const result = await upload.start()
          task.status = 'completed'
          task.instant = result.instant
          task.pickcode = result.pickcode
          task.sha1 = result.sha1
          task.completed = task.size
          this.sources.delete(task.id)
          this.remoteNames.get(cid)?.add(task.name)
          this.invalidateTask(task.id)
          this.notifyCompleted(task)
        }
        catch (error) {
          task.status = this.intent.get(task.id) ?? 'failed'
          task.error = task.status === 'failed' ? error instanceof Error ? error.message : String(error) : undefined
          const failure = Core.toDrive115Error(error)
          task.uncertain = (task.status === 'failed' && task.session?.phase === 'registering') || task.uncertain
          const unverifiedPart = failure.code === Core.Drive115ErrorCode.UnverifiedUploadPart
          if (unverifiedPart && task.session)
            task.completed = task.session.parts.reduce((sum, part) => sum + part.size, 0)
          task.remedy = failure.action === 'relogin' || failure.action === 'verify' ? failure.action : task.uncertain ? 'check' : (failure.statusCode === 404 || unverifiedPart) && task.session ? 'restart' : 'retry'
          if (task.uncertain && task.cid)
            this.remoteNames.delete(task.cid)
          this.invalidateTask(task.id)
        }
        finally {
          this.active.delete(task.id)
          this.checks.delete(task.id)
          task.speed = 0
          this.invalidateTask(task.id)
        }
        await this.save()
      }
    }
    finally {
      this.draining = false
      this.flushCompleted()
      this.lastCompletedNotify.clear()
      this.invalidateDirectoryCache()
      this.clearProgressNotify()
    }
  }
}
