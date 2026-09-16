import type { UploadEntry } from './queue'

/** 一次 drop 必须同步取得 entries，随后才能异步遍历目录。 */
export async function dropped(data: DataTransfer, progress?: (value: { files: number, folders: number }) => void): Promise<UploadEntry[]> {
  const entries = Array.from(data.items).filter(item => item.kind === 'file').map(item => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }))
  const result: UploadEntry[] = []
  let files = 0
  let folders = 0
  async function visit(entry: FileSystemEntry, prefix: string) {
    const path = `${prefix}${entry.name}`
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      result.push({ path, file })
      progress?.({ files: ++files, folders })
      return
    }
    result.push({ path })
    progress?.({ files, folders: ++folders })
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    while (true) {
      const children = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!children.length)
        break
      for (const child of children)
        await visit(child, `${path}/`)
    }
  }
  for (const { entry, file } of entries) {
    if (entry) {
      await visit(entry, '')
    }
    else if (file) {
      result.push({ path: file.name, file })
      progress?.({ files: ++files, folders })
    }
  }
  return result
}

interface Handle {
  kind: 'file' | 'directory'
  name: string
  getFile: () => Promise<File>
  values: () => AsyncIterable<Handle>
}

/** 原生目录选择保留空目录；不支持时由调用方使用 webkitdirectory。 */
export async function folder(progress?: (value: { files: number, folders: number }) => void): Promise<UploadEntry[] | null> {
  const picker = (window as unknown as { showDirectoryPicker?: () => Promise<Handle> }).showDirectoryPicker
  if (!picker)
    return null
  const root = await picker.call(window)
  const result: UploadEntry[] = []
  let files = 0
  let folders = 0
  async function visit(handle: Handle, prefix: string) {
    const path = `${prefix}${handle.name}`
    if (handle.kind === 'file') {
      result.push({ path, file: await handle.getFile() })
      progress?.({ files: ++files, folders })
      return
    }
    result.push({ path })
    progress?.({ files, folders: ++folders })
    for await (const child of handle.values())
      await visit(child, `${path}/`)
  }
  await visit(root, '')
  return result
}
