// @vitest-environment jsdom
import type { LocalDirectory, LocalFile } from '../sources'
import { afterEach, expect, it, vi } from 'vitest'
import { dropped, picked } from '../entries'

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
