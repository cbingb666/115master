import type { UploadDestination } from './destination'
import type { ClearableTaskStatus, RemoteEntry, UploadEntry, UploadTask } from './queue'
import type { UploadSource } from './sources'
import localforage from 'localforage'
import { computed, ref, shallowRef } from 'vue'
import { createUploadTransport } from '@/uploads/transport'
import { drive115 } from '@/utils/drive115Instance'
import { UploadQueue } from './queue'

const database = localforage.createInstance({ name: '115master-uploads' })
const sources = localforage.createInstance({ name: '115master-upload-sources', driver: localforage.INDEXEDDB })
const tasks = shallowRef<readonly UploadTask[]>([])
const open = ref(false)
const dialogOpen = ref(false)
const ready = ref(false)
const error = ref('')
const location = {
  current: ref<UploadDestination | null>(null),
}
const target = computed(() => location.current.value?.cid ?? '0')
const label = computed(() => location.current.value?.label ?? '请选择上传目录')
const scanning = ref<{ files: number, folders: number } | null>(null)
let account = ''
let requestedAccount = ''
let queue: UploadQueue | undefined
let release: (() => void) | undefined
let generation = 0
let connecting: Promise<void> | undefined
const listeners = new Set<(cid: string) => void>()

async function list(cid: string): Promise<RemoteEntry[]> {
  const entries: RemoteEntry[] = []
  while (true) {
    const result = await drive115.file.getFiles({ aid: 1, cid, offset: entries.length, limit: 1150, show_dir: 1, o: 'file_name', asc: 1, custom_order: 1 })
    if (!result.state || !Array.isArray(result.data))
      throw new Error(result.message || '无法读取目标目录')
    entries.push(...result.data.map(item => ({ id: 'fid' in item ? item.fid : item.cid, name: item.n, directory: !('fid' in item), sha1: item.sha, size: Number(item.s), pickcode: item.pc })))
    if (entries.length >= result.count)
      return entries
    if (!result.data.length)
      throw new Error('目标目录列表不完整')
  }
}

async function create(cid: string, name: string) {
  const result = await drive115.file.addFolder({ pid: cid, cname: name })
  if (!result.state)
    throw new Error(result.message || '创建目录失败')
  if ('cid' in result && (typeof result.cid === 'string' || typeof result.cid === 'number'))
    return String(result.cid)
  throw new Error('目录创建结果缺少目录 ID，请重试以核对结果')
}

async function connect(userid: string) {
  const current = ++generation
  requestedAccount = userid
  if (account !== userid) {
    ready.value = false
    tasks.value = []
    error.value = ''
  }
  if (connecting)
    await connecting
  if (current !== generation)
    return
  if (account === userid && ready.value)
    return
  if (queue) {
    await queue.disconnect()
    if (current !== generation)
      return
  }
  release?.()
  release = undefined
  queue = undefined
  ready.value = false
  tasks.value = []
  account = userid
  if (!userid)
    return
  error.value = ''
  if (!navigator.locks) {
    error.value = '当前浏览器不支持安全的多页面上传管理，请使用支持 Web Locks 的浏览器'
    return
  }
  const local = new UploadQueue({
    account: userid,
    client: drive115.upload,
    transport: createUploadTransport(drive115.upload),
    directory: { list, create },
    storage: { load: () => database.getItem(`queue:${userid}`), save: async (value) => { await database.setItem(`queue:${userid}`, value) } },
    sources: {
      load: async id => (await sources.getItem<UploadSource>(`${userid}:${id}`)) ?? undefined,
      save: async (id, source) => { await sources.setItem(`${userid}:${id}`, source) },
      remove: id => sources.removeItem(`${userid}:${id}`),
    },
    changed: () => {
      if (requestedAccount === userid && account === userid && (current === generation || queue === local))
        tasks.value = local.tasks
    },
    completed: (cid) => {
      if (requestedAccount === userid && account === userid)
        listeners.forEach(listener => listener(cid))
    },
  })
  if (!open.value && !dialogOpen.value) {
    await local.load()
    if (open.value || dialogOpen.value || account !== userid || current !== generation)
      return
    tasks.value = local.tasks
    if (!local.tasks.some(task => task.status === 'queued'))
      return
  }
  connecting = new Promise<void>((resolve) => {
    void navigator.locks.request(`115master-uploads:${userid}`, { ifAvailable: true }, async (lock) => {
      if (requestedAccount !== userid) {
        resolve()
        return
      }
      if (!lock) {
        error.value = '另一页面正在管理上传。关闭该页面后，在这里重新打开上传面板。'
        resolve()
        return
      }
      await local.load()
      if (requestedAccount !== userid) {
        resolve()
        return
      }
      queue = local
      tasks.value = local.tasks
      ready.value = true
      run(local)
      const held = new Promise<void>(done => release = done)
      resolve()
      await held
    }).catch((cause) => {
      if (requestedAccount === userid)
        error.value = cause instanceof Error ? cause.message : String(cause)
      resolve()
    })
  })
  await connecting
  connecting = undefined
}

function run(local: UploadQueue) {
  if (local !== queue || account !== requestedAccount)
    return
  void local.run().catch((cause) => {
    if (local === queue && account === requestedAccount)
      error.value = cause instanceof Error ? cause.message : String(cause)
  })
}

async function act<T>(action: (queue: UploadQueue) => Promise<T>) {
  const owner = requestedAccount
  if (!ready.value)
    await connect(owner)
  const local = queue
  if (!local || !ready.value || owner !== account || owner !== requestedAccount)
    throw new Error(error.value || '上传任务尚未就绪')
  error.value = ''
  try {
    const result = await action(local)
    run(local)
    return result
  }
  catch (cause) {
    if (local === queue && owner === requestedAccount)
      error.value = cause instanceof Error ? cause.message : String(cause)
    throw cause
  }
}

export const uploads = {
  tasks,
  open,
  dialogOpen,
  ready,
  error,
  location,
  target,
  label,
  scanning,
  async scan(read: (progress: (value: { files: number, folders: number }) => void) => Promise<UploadEntry[] | null>) {
    if (scanning.value)
      throw new Error('正在读取上一批文件，请稍候')
    scanning.value = { files: 0, folders: 0 }
    try {
      return await read(value => scanning.value = value)
    }
    finally { scanning.value = null }
  },
  connect,
  enqueue: (entries: UploadEntry[], cid: string, destination = label.value) => act(queue => queue.enqueue(entries, cid, destination)),
  authorize: (batch: string, id?: string) => act(queue => queue.authorize(batch, id)),
  pause: (id?: string, batch?: string, ids?: string[]) => act(queue => queue.pause(id, batch, ids)),
  resume: (id?: string, batch?: string, ids?: string[]) => act(queue => queue.resume(id, 'paused', batch, ids)),
  reselect: (id: string, target: UploadDestination) => act(queue => queue.reselect(id, target)),
  retry: (id?: string, batch?: string, ids?: string[]) => act(queue => queue.resume(id, 'failed', batch, ids)),
  restart: (id: string, acknowledged?: boolean) => act(queue => queue.restart(id, acknowledged)),
  forget: (id: string) => act(queue => queue.forget(id)),
  clear: (status?: ClearableTaskStatus) => act(queue => queue.clear(status)),
  cancel: (id?: string, batch?: string, ids?: string[]) => act(queue => queue.cancel(id, batch, ids)),
  onCompleted(listener: (cid: string) => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}
