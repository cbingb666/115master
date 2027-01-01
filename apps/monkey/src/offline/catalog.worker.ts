import type { Workspace } from '@115master/offline-catalog'
import { install } from '@115master/offline-catalog'
import { definitions } from './definitions'

interface SyncFile {
  write: (data: Uint8Array) => number
  close: () => void
}

function workspace(dir: FileSystemDirectoryHandle): Workspace {
  return {
    async create(name) {
      const handle = await dir.getFileHandle(name, { create: true })
      const file = await (handle as FileSystemFileHandle & { createSyncAccessHandle: () => Promise<SyncFile> }).createSyncAccessHandle()
      return {
        write(bytes) {
          if (file.write(bytes) !== bytes.length)
            throw new Error('磁盘空间不足')
        },
        close: () => file.close(),
      }
    },
    read: async name => (await dir.getFileHandle(name)).getFile(),
    remove: name => dir.removeEntry(name),
  }
}

globalThis.onmessage = async ({ data }: MessageEvent<{ source: string, dir: FileSystemDirectoryHandle, file: File, expected?: string }>) => {
  let last = -Infinity
  try {
    const def = definitions.find(item => item.id === data.source)
    if (!def)
      throw new Error('未知的资料库')
    const result = await install(data.file, workspace(data.dir), def.adapter, (step, current, total) => {
      if (performance.now() - last < 150)
        return
      last = performance.now()
      globalThis.postMessage({ step, current, total })
    }, data.expected)
    globalThis.postMessage({ result })
  }
  catch (error) {
    globalThis.postMessage({ error: error instanceof Error ? error.message : '安装失败' })
  }
}
