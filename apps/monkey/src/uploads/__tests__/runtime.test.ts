// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { drive115 } from '@/utils/drive115Instance'
import { UploadQueue } from '../queue'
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
  uploads.dialogOpen.value = false
  await uploads.connect('')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('connects and becomes ready when dialogOpen is true even with no queued tasks and panel closed', async () => {
  read.mockResolvedValue({ version: 1, account: '2', tasks: [] })
  const request = vi.fn((_name: string, _options: object, acquire: (lock: object) => Promise<void>) => acquire({}))
  vi.stubGlobal('navigator', { locks: { request } })

  await uploads.connect('2')
  expect(request).not.toHaveBeenCalled()
  expect(uploads.ready.value).toBe(false)

  uploads.dialogOpen.value = true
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

it('旧账号入队失败的迟到结果不会写入新账号的错误状态', async () => {
  read.mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { locks: { request: (_name: string, _options: object, acquire: (lock: object) => Promise<void>) => acquire({}) } })
  uploads.dialogOpen.value = true
  await uploads.connect('1')
  let fail!: (error: Error) => void
  vi.spyOn(UploadQueue.prototype, 'enqueue').mockReturnValueOnce(new Promise((_, reject) => fail = reject))
  const pending = uploads.enqueue([], '42')
  await uploads.connect('2')
  fail(new Error('旧账号目录不可用'))
  await expect(pending).rejects.toThrow('旧账号目录不可用')
  expect(uploads.error.value).toBe('')
})

it('切换账号等待旧队列收尾时不启动刚写入的旧任务', async () => {
  read.mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { locks: { request: (_name: string, _options: object, acquire: (lock: object) => Promise<void>) => acquire({}) } })
  uploads.dialogOpen.value = true
  await uploads.connect('1')
  vi.mocked(drive115.file.getFiles).mockClear()
  const pending = uploads.enqueue([{ path: '旧任务.txt', file: new File(['test'], '旧任务.txt') }], '42')
  await uploads.connect('2')
  await pending
  expect(drive115.file.getFiles).not.toHaveBeenCalled()
  expect(uploads.tasks.value).toEqual([])
})
