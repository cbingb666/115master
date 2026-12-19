import type { Api } from '@115master/drive115'
import type { UploadDestination } from './destination'
import type { UploadSource } from './sources'
import type { UploadHandle, UploadTransport } from './transport'
import { Core, Api as DriveApi } from '@115master/drive115'
import { writeDenied } from '@/transfers/writeDenied'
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
  remedy?: 'retry' | 'restart' | 'relogin' | 'verify' | 'check' | 'reselect'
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
  private retired = false
  private running?: Promise<void>
  private requested = false
  private saving: Promise<void> = Promise.resolve()

  constructor(private dependencies: Dependencies) {
    this.transport = dependencies.transport ?? createUploadTransport(dependencies.client)
  }

  get tasks(): readonly UploadTask[] {
    return structuredClone(this.records.filter(task => !task.hidden)).map((task) => {
      const source = this.origins.get(task.id)
      return { ...task, restartable: this.sources.has(task.id) || !!source, origin: source ? { id: source.id, name: source.handle.name } : undefined }
    })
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
    this.records = structuredClone(value.tasks as UploadTask[]).map(task => ({ ...task, speed: 0, samples: 0, preparedBytes: 0, completed: task.status === 'completed' ? task.size : task.session?.parts.reduce((sum, part) => sum + part.size, 0) ?? 0, status: ['completed', 'cancelled', 'paused'].includes(task.status) ? task.status : task.uncertain || task.remedy === 'reselect' ? 'failed' : task.directory ? 'queued' : (task.session && task.session.phase !== 'uploading') || (task.attempted && !task.session && task.sha1) ? 'queued' : 'needs-file' }))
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
        if (task.status !== 'paused' && !task.uncertain && task.remedy !== 'reselect')
          task.status = 'queued'
        if (task.uncertain && !['completed', 'cancelled', 'paused'].includes(task.status))
          task.status = 'failed'
      }
    }
    this.dependencies.changed?.()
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
    const discard = () => Promise.all(pending.filter(item => item.entry.source).map(item => this.dependencies.sources?.remove(item.id).catch(() => undefined)))
    try {
      for (const { id, entry } of pending) {
        if (entry.source)
          await this.dependencies.sources?.save(id, entry.source)
        if (this.retired) {
          await discard()
          return batch
        }
      }
      const records: UploadTask[] = pending.map(({ id, entry }) => ({ id, batch, createdAt, root: entry.root, path: entry.path, name: entry.path.slice(entry.path.lastIndexOf('/') + 1), target, destination, size: entry.file?.size ?? 0, directory: !entry.file, status: 'queued', completed: 0, speed: 0 }))
      this.saving = this.saving.catch(() => undefined).then(async () => {
        await this.dependencies.storage.save(structuredClone({ version: 1, account: this.dependencies.account, tasks: [...this.records, ...records] }))
        for (const { id, entry } of pending) {
          if (entry.file)
            this.sources.set(id, entry.file)
          if (entry.source)
            this.origins.set(id, entry.source)
        }
        this.records.push(...records)
        this.dependencies.changed?.()
      })
      await this.saving
    }
    catch (error) {
      await discard()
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
    }
    await Promise.all(pending)
    await this.save()
  }

  async reselect(id: string, target: UploadDestination) {
    const task = this.records.find(item => item.id === id)
    if (!task || task.status !== 'failed' || task.remedy !== 'reselect' || target.cid === (task.cid ?? task.target) || !/^\d+$/.test(target.cid))
      return
    const root = randomUUID()
    const name = task.path.slice(task.path.lastIndexOf('/') + 1)
    for (const item of this.records) {
      if (item === task || !task.directory || item.batch !== task.batch || item.root !== task.root || !item.path.startsWith(`${task.path}/`))
        continue
      item.root = root
      item.path = name + item.path.slice(task.path.length)
      item.target = target.cid
      item.destination = target.label
    }
    Object.assign(task, {
      root,
      path: name,
      name,
      target: target.cid,
      destination: target.label,
      cid: undefined,
      session: undefined,
      attempted: false,
      prepared: false,
      remedy: undefined,
      error: undefined,
      completed: 0,
      status: 'queued',
    })
    await this.save()
  }

  async resume(id?: string, status?: 'paused' | 'failed', batch?: string, ids?: readonly string[]) {
    const selected = this.records.find(task => task.id === id)
    for (const task of this.records) {
      if (ids && !ids.includes(task.id))
        continue
      if ((id && task.id !== id && !(selected?.directory && task.batch === selected.batch && task.root === selected.root && task.path.startsWith(`${selected.path}/`))) || (batch && task.batch !== batch) || (status && task.status !== status) || task.remedy === 'reselect' || (status === 'failed' && task.remedy === 'restart') || !['paused', 'failed'].includes(task.status))
        continue
      if (this.active.has(task.id) || this.checks.has(task.id))
        continue
      this.intent.delete(task.id)
      task.status = task.directory || this.sources.has(task.id) || this.origins.has(task.id) || (task.session && task.session.phase !== 'uploading') ? 'queued' : 'needs-file'
      task.error = undefined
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
        }
      }
    }
    finally {
      for (const taskId of [...cancelling])
        finishCancel(taskId)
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
      if (statuses.has(task.status as ClearableTaskStatus))
        task.hidden = true
    }
    this.records = this.records.filter((task) => {
      if (!task.hidden || (task.directory && this.records.some(entry => !entry.hidden && !['completed', 'cancelled'].includes(entry.status) && entry.batch === task.batch && entry.root === task.root && entry.path.startsWith(`${task.path}/`))))
        return true
      this.sources.delete(task.id)
      this.intent.delete(task.id)
      return false
    })
    await this.save()
  }

  async disconnect() {
    this.retired = true
    await this.pause()
    await this.running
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

  private notifyCompleted(task: UploadTask) {
    if (!this.notified.has(task)) {
      this.notified.add(task)
      this.dependencies.completed?.(task.cid ?? task.target)
    }
  }

  private async restartOnce(id: string, acknowledged: boolean) {
    const task = this.records.find(task => task.id === id)
    if (!task || task.remedy === 'reselect' || task.directory || this.active.has(id) || this.checks.has(id) || !['failed', 'needs-file', 'paused'].includes(task.status))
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
          return
        }
        if (hash) {
          task.status = 'hashing'
          this.dependencies.changed?.()
          const actual = await DriveApi.UploadApi.MultipartUpload.fingerprint(this.source(file), controller.signal, (progress) => {
            task.preparedBytes = progress.completed
            this.dependencies.changed?.()
          })
          controller.signal.throwIfAborted()
          if (actual !== hash) {
            task.status = 'needs-file'
            task.error = '本地文件内容已发生变化，无法继续此任务。'
            return
          }
        }
        task.error = undefined
        this.sources.set(task.id, file)
        return file
      }
      catch (error) {
        task.status = this.intent.get(task.id) ?? (error instanceof DOMException && error.name === 'NotAllowedError' ? 'needs-permission' : 'needs-file')
        task.error = task.status === 'needs-file' ? '本地来源不可用，文件可能已移动、删除或无法读取。' : undefined
      }
    })()
    this.checks.set(task.id, { controller, promise })
    try {
      return await promise
    }
    finally { this.checks.delete(task.id) }
  }

  private async save() {
    this.dependencies.changed?.()
    this.saving = this.saving.catch(() => undefined).then(() => this.dependencies.storage.save(structuredClone({ version: 1, account: this.dependencies.account, tasks: this.records })))
    await this.saving
    const retained = new Set(this.records.filter(task => !['completed', 'cancelled'].includes(task.status)).map(task => task.id))
    for (const id of [...this.origins.keys()]) {
      if (retained.has(id))
        continue
      try {
        await this.dependencies.sources?.remove(id)
        this.origins.delete(id)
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

  private parentDirectory(task: UploadTask) {
    return task.path.includes('/') ? this.records.find(entry => entry.directory && entry.batch === task.batch && entry.root === task.root && entry.path === task.path.slice(0, task.path.lastIndexOf('/'))) : undefined
  }

  private async drain() {
    for (const task of this.records) {
      if (this.retired)
        return
      if (task.status !== 'queued' || this.intent.has(task.id))
        continue
      const parent = this.parentDirectory(task)
      if (parent && (!parent.remoteId || parent.status !== 'completed')) {
        task.error = '等待父目录准备完成'
        await this.save()
        continue
      }
      const cid = parent?.remoteId ?? task.target
      try {
        const interrupted = () => this.intent.has(task.id) || task.hidden || task.status === 'queued'
        task.status = 'preparing'
        task.error = undefined
        if ((!this.sources.has(task.id) || task.uncertain) && task.session && task.session.phase !== 'uploading') {
          task.status = 'registering'
          this.dependencies.changed?.()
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
            await this.save()
            this.notifyCompleted(task)
            continue
          }
          const intent = this.intent.get(task.id)
          if (intent) {
            task.status = intent
            await this.save()
            continue
          }
          if (task.uncertain)
            throw new Error('暂时无法确认文件是否已保存到网盘，可稍后核对结果。重新上传可能产生重复文件。')
        }
        if (!task.prepared) {
          const names = new Set([
            ...(await this.dependencies.directory.list(cid)).map(entry => entry.name),
            ...this.records.filter(entry => entry.id !== task.id && this.reservesName(entry, cid)).map(entry => entry.name),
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
          if (interrupted()) {
            await this.save()
            continue
          }
          task.status = 'completed'
          await this.save()
          this.notifyCompleted(task)
          continue
        }
        const intent = this.intent.get(task.id)
        if (intent) {
          task.status = intent
          await this.save()
          continue
        }
        if (task.attempted && !task.session && task.sha1) {
          const found = (await this.dependencies.directory.list(cid)).filter(entry => !entry.directory && entry.name === task.name)
          if (interrupted())
            continue
          const registered = found.find(entry => entry.sha1?.toUpperCase() === task.sha1 && entry.size === task.size && entry.pickcode)
          if (registered) {
            task.status = 'completed'
            task.pickcode = registered.pickcode
            task.completed = task.size
            this.sources.delete(task.id)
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
        if (!task.uncertain && task.error && writeDenied(task.error, failure.code)) {
          task.cid = cid
          task.remedy = 'reselect'
          for (const sibling of this.records) {
            if (sibling.status !== 'queued' || sibling.batch !== task.batch)
              continue
            const parent = this.parentDirectory(sibling)
            if ((parent ? parent.remoteId : sibling.target) !== cid)
              continue
            sibling.cid = cid
            sibling.status = 'failed'
            sibling.error = task.error
            sibling.remedy = 'reselect'
          }
        }
        else {
          task.remedy = failure.action === 'relogin' || failure.action === 'verify' ? failure.action : task.uncertain ? 'check' : (failure.statusCode === 404 || unverifiedPart) && task.session ? 'restart' : 'retry'
        }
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
