import type { FetchSegment, Progress, Release } from '@115master/offline-catalog'
import { download } from '@115master/offline-catalog'
import { shallowRef } from 'vue'
import CatalogWorker from './catalog.worker?worker&inline'
import { createReader } from './reader'

interface Stats { records: number, bytes: number, sha256: string }
interface Installed extends Stats {
  generation: string
  version: string
  enabled: boolean
  format: number
}

export interface CatalogDefinition {
  id: string
  format: number
  release: Release
  fetch: FetchSegment
}

function state(name: string, update?: { value?: Installed }): Promise<Installed | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('115master-offline-catalog', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('active')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('active', update ? 'readwrite' : 'readonly')
      const store = tx.objectStore('active')
      if (update)
        update.value ? store.put(update.value, name) : store.delete(name)
      const request = store.get(name)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}

async function prune(root: FileSystemDirectoryHandle, keep?: string) {
  const entries = root as FileSystemDirectoryHandle & { keys: () => AsyncIterable<string> }
  for await (const key of entries.keys()) {
    if (key !== keep && key.startsWith('build-'))
      await root.removeEntry(key, { recursive: true })
  }
}

function build(source: string, file: File, dir: FileSystemDirectoryHandle, signal: AbortSignal, progress: Progress, expected?: string) {
  signal.throwIfAborted()
  const worker = new CatalogWorker()
  const abort = () => worker.terminate()
  signal.addEventListener('abort', abort, { once: true })
  return new Promise<Stats>((resolve, reject) => {
    signal.onabort = () => reject(signal.reason)
    worker.onerror = () => reject(new Error('无法启动后台安装，请检查浏览器是否支持 Worker'))
    worker.onmessage = ({ data }) => {
      if (data.error)
        reject(new Error(data.error))
      else if (data.result)
        resolve(data.result)
      else
        progress(data.step, data.current, data.total)
    }
    worker.postMessage({ source, file, dir, expected })
  }).finally(() => {
    signal.onabort = null
    signal.removeEventListener('abort', abort)
    worker.terminate()
  })
}

export function createCatalog(def: CatalogDefinition) {
  const prefix = `115master-catalog-${def.id}`
  const current = shallowRef<Installed>()
  const activity = shallowRef('')
  const error = shallowRef('')
  const available = typeof location !== 'undefined' && (location.origin === 'https://115.com' || (import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(location.hostname))) && typeof navigator !== 'undefined' && !!navigator.locks && !!navigator.storage?.getDirectory && typeof indexedDB !== 'undefined'
  let task: AbortController | undefined
  let cached: { generation: string, reader: ReturnType<typeof createReader> } | undefined
  const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(prefix, { create: true })
  const refresh = async () => {
    if (available)
      current.value = await state(def.id)
  }
  const ready = available
    ? refresh().catch(() => {
        error.value = '无法读取本地资料库'
      })
    : Promise.resolve()
  const channel = available && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(prefix) : undefined
  if (channel) {
    channel.onmessage = () => {
      cached?.reader.close()
      cached = undefined
      void refresh().catch(() => {
        current.value = undefined
      })
    }
  }

  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    if (task)
      return
    error.value = ''
    task = new AbortController()
    const { signal } = task
    activity.value = '准备中'
    try {
      await navigator.locks.request('115master-catalog-install', { ifAvailable: true }, async (lock) => {
        if (!lock)
          throw new Error('另一个标签页正在管理资料库')
        await refresh()
        await fn(signal)
      })
    }
    catch (cause) {
      error.value = signal.aborted ? '操作已停止' : cause instanceof Error ? cause.message : '操作失败'
    }
    finally {
      activity.value = ''
      task = undefined
    }
  }

  async function publish(value?: Installed) {
    await navigator.locks.request(prefix, async () => {
      current.value = await state(def.id, { value })
      cached?.reader.close()
      cached = undefined
      channel?.postMessage('changed')
    })
  }

  const progress: Progress = (step, current, total) => {
    activity.value = `${step} ${Math.floor(current * 100 / total)}%`
  }
  const install = (selected?: File) => run(async (signal) => {
    const { release } = def
    const directory = await root()
    const generation = `build-${crypto.randomUUID()}`
    const bytes = selected?.size ?? release.bytes
    if (!bytes || bytes > 512 * 1024 * 1024)
      throw new Error('请选择不超过 512 MiB 的压缩包')
    await prune(directory, current.value?.generation)
    const { usage, quota } = await navigator.storage.estimate()
    if (quota && quota - (usage ?? 0) < bytes * 7)
      throw new Error('浏览器存储空间不足，请先释放空间')
    const cache = `parts-${release.sha256}`
    const file = selected ?? await download(release, await directory.getDirectoryHandle(cache, { create: true }), def.fetch, signal, progress)
    signal.throwIfAborted()
    const dir = await directory.getDirectoryHandle(generation, { create: true })
    try {
      const stats = await build(def.id, file, dir, signal, progress, selected ? undefined : release.sha256)
      signal.throwIfAborted()
      const version = selected ? selected.name.match(/\d{4}-\d\d-\d\d/)?.[0] ?? stats.sha256.slice(0, 12) : release.version
      await publish({ ...stats, generation, version, enabled: current.value?.enabled ?? true, format: def.format })
    }
    catch (cause) {
      await directory.removeEntry(generation, { recursive: true }).catch(() => {})
      if (!selected && !signal.aborted)
        await directory.removeEntry(cache, { recursive: true }).catch(() => {})
      throw cause
    }
    await directory.removeEntry(cache, { recursive: true }).catch(() => {})
    await prune(directory, generation)
  })

  async function lookupMany(keys: string[], signal: AbortSignal) {
    await ready
    if (!current.value?.enabled || current.value.format !== def.format)
      return
    return navigator.locks.request(prefix, { mode: 'shared', signal }, async () => {
      const active = await state(def.id)
      if (!active?.enabled || active.format !== def.format)
        return
      if (!cached || cached.generation !== active.generation) {
        const dir = await (await root()).getDirectoryHandle(active.generation)
        const file = async (name: string) => (await dir.getFileHandle(name)).getFile()
        const index = await file('index')
        const data = await file('data')
        if (index.size + data.size !== active.bytes)
          throw new Error('资料库不完整')
        if (cached?.generation !== active.generation) {
          cached?.reader.close()
          cached = { generation: active.generation, reader: createReader(index, data) }
        }
      }
      const rows = await cached.reader.lookupMany(keys, signal)
      signal.throwIfAborted()
      return { rows, snapshot: active.sha256 }
    })
  }

  return {
    current,
    activity,
    error,
    available,
    ready,
    install,
    lookupMany,
    refresh,
    cancel: () => task?.abort(),
    toggle: () => run(async () => {
      if (current.value)
        await publish({ ...current.value, enabled: !current.value.enabled })
    }),
    remove: () => run(async () => {
      await root()
      await publish()
      await (await navigator.storage.getDirectory()).removeEntry(prefix, { recursive: true })
    }),
  }
}
