// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { uploads } from '../runtime'

const read = vi.hoisted(() => vi.fn())
vi.mock('localforage', () => ({
  default: { createInstance: () => ({ getItem: read, setItem: vi.fn() }) },
}))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { upload: {}, file: { getFiles: vi.fn(async () => ({ state: false })) } },
}))

afterEach(async () => {
  uploads.open.value = false
  uploads.dialog.value = null
  await uploads.connect('')
  vi.unstubAllGlobals()
})

it('connects and becomes ready when the upload dialog is open even with no queued tasks and panel closed', async () => {
  read.mockResolvedValue({ version: 1, account: '2', tasks: [] })
  const request = vi.fn((_name: string, _options: object, acquire: (lock: object) => Promise<void>) => acquire({}))
  vi.stubGlobal('navigator', { locks: { request } })

  await uploads.connect('2')
  expect(request).not.toHaveBeenCalled()
  expect(uploads.ready.value).toBe(false)

  uploads.dialog.value = 'current'
  await uploads.connect('2')
  expect(request).toHaveBeenCalledOnce()
  expect(uploads.ready.value).toBe(true)
})

it('ignores a stale preflight when reconnecting the same upload queue', async () => {
  const snapshot = {
    version: 1,
    account: '1',
    tasks: [{ id: 'folder', batch: 'batch', path: 'folder', name: 'folder', target: '0', size: 0, directory: true, status: 'queued' }],
  }
  let resolve!: (value: unknown) => void
  read.mockResolvedValue(snapshot).mockImplementationOnce(() => new Promise(done => resolve = done))
  const request = vi.fn((_name: string, _options: object, acquire: (lock: object) => Promise<void>) => acquire({}))
  vi.stubGlobal('navigator', { locks: { request } })
  const first = uploads.connect('1')
  await uploads.connect('1')
  resolve(snapshot)
  await first
  expect(request).toHaveBeenCalledOnce()
  expect(uploads.ready.value).toBe(true)
  expect(uploads.error.value).toBe('')
  await uploads.connect('')
})
