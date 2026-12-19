// @vitest-environment jsdom
import type { LocalDirectory, LocalFile } from '../sources'
import { afterEach, expect, it, vi } from 'vitest'
import { createUploadDraftItems, dropped, picked } from '../entries'

it.each([true, false])('captures mixed dropped handles and keeps one permission root for nested files (native UUID: %s)', async (nativeUUID) => {
  if (!nativeUUID)
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  const file = new File(['abc'], 'a.txt', { lastModified: 100 })
  const permissions = { queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  const leaf: LocalFile = { ...permissions, kind: 'file', name: file.name, getFile: async () => file }
  const directory = (name: string, children: (LocalFile | LocalDirectory)[]): LocalDirectory => ({
    ...permissions,
    kind: 'directory',
    name,
    async* values() { yield* children },
    getDirectoryHandle: async () => { throw new Error('Unused') },
    getFileHandle: async () => leaf,
  })
  const root = directory('旅行', [directory('相册', [leaf]), directory('空目录', [])])
  const handles = [leaf, root].map(handle => vi.fn(async () => handle))
  const pending = dropped({ items: handles.map(getAsFileSystemHandle => ({ kind: 'file', getAsFileSystemHandle, getAsFile: () => null })) } as unknown as DataTransfer)
  handles.forEach(handle => expect(handle).toHaveBeenCalledOnce())
  const entries = await pending
  expect(entries.map(entry => entry.path)).toEqual(['a.txt', '旅行', '旅行/相册', '旅行/相册/a.txt', '旅行/空目录'])
  expect(entries[0].source).toMatchObject({ handle: leaf, path: [], modified: 100 })
  expect(entries[3].source).toMatchObject({ handle: root, path: ['相册', 'a.txt'], modified: 100 })
  expect(entries[3].source?.id).not.toBe(entries[0].source?.id)
})

afterEach(() => vi.unstubAllGlobals())

it('opens the picker with the page window, keeps handles and falls back only when unavailable', async () => {
  const file = new File(['abc'], 'a.txt', { lastModified: 100 })
  const handle: LocalFile = { kind: 'file', name: file.name, getFile: async () => file, queryPermission: async () => 'granted', requestPermission: async () => 'granted' }
  const pageWindow = window
  const picker = vi.fn(async function (this: Window) {
    if (this !== pageWindow)
      throw new TypeError('Illegal invocation')
    return [handle]
  })
  vi.stubGlobal('showOpenFilePicker', picker)
  vi.stubGlobal('window', new Proxy(pageWindow, {}))
  const pending = picked()
  expect(picker).toHaveBeenCalledExactlyOnceWith({ multiple: true })
  expect(await pending).toMatchObject([{ path: 'a.txt', file, source: { handle, path: [], modified: 100 } }])
  picker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
  await expect(picked()).rejects.toThrow('Cancelled')
  vi.stubGlobal('showOpenFilePicker', undefined)
  expect(await picked()).toBeNull()
})

it('groups rooted and unrooted entries into distinct draft items while preserving same-name files and folders', () => {
  const first = new File(['one'], '海边.jpg')
  const second = new File(['two'], '海边.jpg')
  const nestedA = new File(['a'], 'a.jpg')
  const nestedB = new File(['b'], 'b.jpg')

  const sameNameFiles = createUploadDraftItems([
    { path: '海边.jpg', file: first },
    { path: '海边.jpg', file: second },
  ])
  expect(sameNameFiles).toHaveLength(2)
  expect(sameNameFiles[0].id).not.toBe(sameNameFiles[1].id)
  expect(sameNameFiles.map(item => ({ name: item.name, directory: item.directory, entries: item.entries }))).toEqual([
    { name: '海边.jpg', directory: false, entries: [{ path: '海边.jpg', file: first }] },
    { name: '海边.jpg', directory: false, entries: [{ path: '海边.jpg', file: second }] },
  ])

  const rootedFolders = createUploadDraftItems([
    { path: '旅行', root: 'r1' },
    { path: '旅行/相册', root: 'r1' },
    { path: '旅行/相册/a.jpg', file: nestedA, root: 'r1' },
    { path: '旅行', root: 'r2' },
    { path: '旅行/b.jpg', file: nestedB, root: 'r2' },
  ])
  expect(rootedFolders).toHaveLength(2)
  expect(rootedFolders[0].id).not.toBe(rootedFolders[1].id)
  expect(rootedFolders[0]).toMatchObject({ name: '旅行', directory: true })
  expect(rootedFolders[0].entries).toHaveLength(3)
  expect(rootedFolders[1]).toMatchObject({ name: '旅行', directory: true })
  expect(rootedFolders[1].entries).toHaveLength(2)

  const sameNameFileAndFolder = createUploadDraftItems([
    { path: '笔记', file: first },
    { path: '笔记/a.jpg', file: nestedA },
    { path: '笔记/b.jpg', file: nestedB },
  ])
  expect(sameNameFileAndFolder).toHaveLength(2)
  expect(sameNameFileAndFolder[0]).toMatchObject({ name: '笔记', directory: false, entries: [{ path: '笔记', file: first }] })
  expect(sameNameFileAndFolder[1]).toMatchObject({ name: '笔记', directory: true })
  expect(sameNameFileAndFolder[1].entries).toHaveLength(2)
  expect(sameNameFileAndFolder[1].entries[0].root).toBe(sameNameFileAndFolder[1].id)
  expect(sameNameFileAndFolder[1].entries[1].root).toBe(sameNameFileAndFolder[1].id)

  const secondUnrootedFolder = createUploadDraftItems([{ path: '笔记/c.jpg', file: second }])
  expect(secondUnrootedFolder).toHaveLength(1)
  expect(secondUnrootedFolder[0].entries[0].root).not.toBe(sameNameFileAndFolder[1].entries[0].root)
})
