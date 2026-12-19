import type { UploadEntry } from './queue'
import type { LocalDirectory, LocalFile } from './sources'
import { unsafeWindow } from '$'
import { randomUUID } from '../utils/randomUUID'

export interface UploadDraftItem {
  id: string
  name: string
  directory: boolean
  entries: readonly UploadEntry[]
}

/** 将一次选入或拖入的条目按顶层项目分组，保留同名文件与文件夹层级并赋予独立标识。 */
export function createUploadDraftItems(entries: readonly UploadEntry[]): UploadDraftItem[] {
  const items: UploadDraftItem[] = []
  const groups = new Map<string, { id: string, name: string, directory: boolean, entries: UploadEntry[] }>()

  for (const entry of entries) {
    const name = entry.path.split('/')[0]
    const directory = !entry.file || entry.path !== name

    if (entry.root) {
      const key = `root:${entry.root}`
      const existing = groups.get(key)
      if (existing) {
        existing.directory ||= directory
        existing.entries.push(entry)
      }
      else {
        const group = { id: randomUUID(), name, directory, entries: [entry] }
        groups.set(key, group)
        items.push(group)
      }
      continue
    }

    if (directory) {
      const key = `dir:${name}`
      const existing = groups.get(key)
      if (existing) {
        existing.entries.push({ ...entry, root: existing.id })
      }
      else {
        const id = randomUUID()
        const group = { id, name, directory: true, entries: [{ ...entry, root: id }] }
        groups.set(key, group)
        items.push(group)
      }
      continue
    }

    items.push({ id: randomUUID(), name, directory: false, entries: [entry] })
  }

  return items
}

/** 一次 drop 必须同步取得 entries，随后才能异步遍历目录。 */
export async function dropped(data: DataTransfer, progress?: (value: { files: number, folders: number }) => void): Promise<UploadEntry[]> {
  const entries = Array.from(data.items).filter(item => item.kind === 'file').map(item => ({
    entry: item.webkitGetAsEntry?.(),
    file: item.getAsFile(),
    handle: (item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<LocalFile | LocalDirectory | null> }).getAsFileSystemHandle?.().catch(() => null),
  }))
  const result: UploadEntry[] = []
  let files = 0
  let folders = 0
  async function visit(entry: FileSystemEntry, prefix: string, root: string) {
    const path = `${prefix}${entry.name}`
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      result.push({ path, file, root })
      progress?.({ files: ++files, folders })
      return
    }
    result.push({ path, root })
    progress?.({ files, folders: ++folders })
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    while (true) {
      const children = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!children.length)
        break
      for (const child of children)
        await visit(child, `${path}/`, root)
    }
  }
  async function visitHandle(handle: LocalFile | LocalDirectory, root: LocalFile | LocalDirectory, id: string, path: string[]) {
    const name = [root.name, ...path].join('/')
    if (handle.kind === 'file') {
      const file = await handle.getFile()
      result.push({ path: name, root: id, file, source: { id, handle: root, path, modified: file.lastModified } })
      progress?.({ files: ++files, folders })
      return
    }
    result.push({ path: name, root: id })
    progress?.({ files, folders: ++folders })
    for await (const child of handle.values())
      await visitHandle(child, root, id, [...path, child.name])
  }
  for (const { entry, file, handle } of entries) {
    const root = await handle
    if (root) {
      await visitHandle(root, root, randomUUID(), [])
      continue
    }
    if (entry) {
      await visit(entry, '', randomUUID())
    }
    else if (file) {
      result.push({ path: file.name, file })
      progress?.({ files: ++files, folders })
    }
  }
  return result
}

/** 保持选择器调用在用户点击内；旧浏览器使用普通 input 完成本次上传。 */
export async function picked(): Promise<UploadEntry[] | null> {
  const picker = (window as unknown as { showOpenFilePicker?: (options: { multiple: boolean }) => Promise<LocalFile[]> }).showOpenFilePicker
  if (!picker)
    return null
  const handles = await picker.call(unsafeWindow ?? window, { multiple: true })
  return Promise.all(handles.map(async (handle) => {
    const file = await handle.getFile()
    return { path: file.name, file, source: { id: randomUUID(), handle, path: [], modified: file.lastModified } }
  }))
}
