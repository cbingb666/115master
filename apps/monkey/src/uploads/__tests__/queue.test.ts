import type { IRequest } from '@115master/shared'
import type { RemoteEntry } from '../queue'
import { Api } from '@115master/drive115'
import { expect, it, vi } from 'vitest'
import { UploadQueue } from '../queue'

function fixture() {
  const request = vi.fn<IRequest['request']>()
  const transport = { request, get: request, post: request }
  const client = new Api.UploadApiClient({ fetchRequest: transport, proApiRequest: transport, crypto115: null! })
  let saved: unknown = null
  const storage = { load: async () => structuredClone(saved), save: async (value: unknown) => {
    saved = structuredClone(value)
  } }
  const directory = { list: vi.fn<(_cid: string) => Promise<RemoteEntry[]>>(async (_cid: string) => [{ id: 'old', name: 'a.txt', directory: false }]), create: vi.fn(async (_cid: string, _name: string) => 'new-folder') }
  const queue = new UploadQueue({ account: '1', client, storage, directory })
  return { queue, request, directory, storage, client }
}

it('keeps both same-name files and freezes the destination at enqueue time', async () => {
  const { queue, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'uploaded' }))
  await queue.load()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  expect(queue.tasks).toMatchObject([{ name: 'a (1).txt', cid: '42', status: 'completed', pickcode: 'uploaded' }])
})

it('preserves nested and empty directories and keeps a colliding top-level folder separate', async () => {
  const { queue, request, directory } = fixture()
  directory.list.mockImplementation(async cid => cid === '42' ? [{ id: 'existing', name: 'folder', directory: true }] : [])
  directory.create.mockImplementation(async (_cid, name) => name === 'folder (1)' ? 'parent' : 'child')
  for (let i = 0; i < 3; i++)
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'uploaded' }))
  await queue.load()
  await queue.enqueue([{ path: 'folder/nested/a.txt', file: new File(['abc'], 'a.txt') }, { path: 'folder/empty' }], '42')
  await queue.run()
  expect(queue.tasks.find(task => task.path === 'folder/nested/a.txt')).toMatchObject({ cid: 'child', status: 'completed' })
  expect(queue.tasks.find(task => task.path === 'folder/empty')).toMatchObject({ directory: true, status: 'completed' })
  expect(directory.create.mock.calls).toContainEqual(['42', 'folder (1)'])
  expect(directory.create.mock.calls).toContainEqual(['parent', 'nested'])
})

it('persists unfinished sessions and rejects a same-size replacement with different content', async () => {
  const { queue, request, storage, client, directory } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 1, pickcode: 'pending', bucket: 'bucket', object: 'server-object', callback: { callback: '{}', callback_var: '{}' } }))
  request.mockResolvedValueOnce(Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }))
  request.mockResolvedValueOnce(new Response('<UploadId>saved-session</UploadId>'))
  request.mockResolvedValueOnce(new Response('', { status: 400 }))
  await queue.load()
  const batch = await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  expect(restored.tasks).toMatchObject([{ status: 'needs-file', session: { uploadId: 'saved-session' } }])
  await expect(restored.reselect(batch, [{ path: 'a.txt', file: new File(['xyz'], 'a.txt') }])).rejects.toThrow('不一致')
  expect(restored.tasks[0].status).toBe('needs-file')
  await restored.reselect(batch, [{ path: 'a.txt', file: new File(['abc'], 'a.txt') }])
  expect(restored.tasks[0].status).toBe('queued')
})

it('can pause all queued files, continue one, and cancel the other independently', async () => {
  const { queue, request } = fixture()
  await queue.load()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }, { path: 'b.txt', file: new File(['def'], 'b.txt') }], '42')
  await queue.pause()
  await queue.run()
  expect(queue.tasks.map(task => task.status)).toEqual(['paused', 'paused'])
  const [first, second] = queue.tasks
  await queue.cancel(second.id)
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'first' }))
  await queue.resume(first.id)
  await queue.run()
  expect(queue.tasks.map(task => task.status)).toEqual(['completed', 'cancelled'])
})

it('reconciles a folder created before a lost response instead of creating it again', async () => {
  const { queue, directory, request } = fixture()
  request.mockImplementation(async () => Response.json({ user_id: '1', userkey: 'key' }))
  let created = false
  directory.list.mockImplementation(async () => created ? [{ id: 'server-folder', name: 'folder', directory: true }] : [])
  directory.create.mockImplementation(async () => {
    created = true
    throw new Error('response lost')
  })
  await queue.load()
  await queue.enqueue([{ path: 'folder' }], '42')
  await queue.run()
  expect(queue.tasks[0].status).toBe('failed')
  await queue.resume(queue.tasks[0].id)
  await queue.run()
  expect(queue.tasks[0]).toMatchObject({ status: 'completed', remoteId: 'server-folder', name: 'folder' })
})

it('keeps two local files with the same path and isolates a failed file', async () => {
  const { queue, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'second' }))
  await queue.load()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }, { path: 'a.txt', file: new File(['xyz'], 'a.txt') }], '42')
  await queue.run()
  expect(queue.tasks.map(task => [task.name, task.status])).toEqual([['a (1).txt', 'failed'], ['a (2).txt', 'completed']])
})

it('checks the destination after a lost instant-upload response before retrying', async () => {
  const { queue, request, directory } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockRejectedValueOnce(new Error('response lost'))
  await queue.load()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  directory.list.mockResolvedValue([{ id: '900', name: 'a (1).txt', directory: false, sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', size: 3, pickcode: 'registered' }])
  await queue.resume(queue.tasks[0].id)
  await queue.run()
  expect(queue.tasks[0]).toMatchObject({ status: 'completed', pickcode: 'registered' })
})

it('matches duplicate names by content when files are reselected in a different order', async () => {
  const { queue, request, storage, directory, client } = fixture()
  for (let i = 0; i < 2; i++) {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockResolvedValueOnce(Response.json({ status: 0 }))
  }
  await queue.load()
  const batch = await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }, { path: 'a.txt', file: new File(['xyz'], 'a.txt') }], '42')
  await queue.run()
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  await restored.reselect(batch, [{ path: 'a.txt', file: new File(['xyz'], 'a.txt') }, { path: 'a.txt', file: new File(['abc'], 'a.txt') }])
  expect(restored.tasks.map(task => task.status)).toEqual(['queued', 'queued'])
})

it('does not create a directory cancelled while its destination is being read', async () => {
  const { queue, directory } = fixture()
  let release!: (value: RemoteEntry[]) => void
  directory.list.mockImplementationOnce(() => new Promise(resolve => release = resolve))
  await queue.enqueue([{ path: 'folder' }], '42')
  const running = queue.run()
  await queue.cancel(queue.tasks[0].id)
  release([])
  await running
  expect(directory.create).not.toHaveBeenCalled()
  expect(queue.tasks[0].status).toBe('cancelled')
})

it('does not create folders in another account after the login changes', async () => {
  const { queue, directory, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '2', userkey: 'key' }))
  await queue.enqueue([{ path: 'folder/empty' }], '42')
  await queue.run()
  expect(directory.create).not.toHaveBeenCalled()
  expect(queue.tasks[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('账号') })
})

it('requires a new task when a refreshed file has no saved content identity', async () => {
  const { queue, client, storage, directory } = fixture()
  const batch = await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  await expect(restored.reselect(batch, [{ path: 'a.txt', file: new File(['xyz'], 'a.txt') }])).rejects.toThrow('重新添加')
  expect(restored.tasks[0].status).toBe('needs-file')
})

it('settles the paused request before allowing an immediate continue', async () => {
  const { queue, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 1, pickcode: 'pending', bucket: 'bucket', object: 'object', callback: { callback: '{}', callback_var: '{}' } }))
  request.mockResolvedValueOnce(Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  let entered!: () => void
  const sending = new Promise<void>(resolve => entered = resolve)
  let finish!: () => void
  request.mockImplementationOnce(() => new Promise((_resolve, reject) => {
    finish = () => reject(new DOMException('paused', 'AbortError'))
    entered()
  }))
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  const running = queue.run()
  await sending
  let settled = false
  const paused = queue.pause().then(() => settled = true)
  await new Promise(resolve => setTimeout(resolve, 0))
  const early = settled
  finish()
  await paused
  await queue.resume()
  await running
  expect(early).toBe(false)
  expect(queue.tasks[0].status).toBe('queued')
})

it('preserves destinations per batch and resumes paused tasks without retrying failures', async () => {
  const { queue, request, storage, client, directory } = fixture()
  const first = await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42', '根目录 / 工作')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  await queue.run()
  const second = await queue.enqueue([{ path: 'b.txt', file: new File(['abc'], 'b.txt') }], '43', '根目录 / 生活')
  await queue.pause(undefined, second)
  await queue.resume(undefined, 'paused')
  expect(queue.tasks.map(task => task.status)).toEqual(['failed', 'queued'])
  expect(queue.tasks.map(task => task.destination)).toEqual(['根目录 / 工作', '根目录 / 生活'])
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  expect(restored.tasks.find(task => task.batch === first)?.destination).toBe('根目录 / 工作')
})

it('recovers matching files while reporting mismatched and missing files in the batch', async () => {
  const { queue, request, storage, client, directory } = fixture()
  for (let i = 0; i < 3; i++) {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockResolvedValueOnce(Response.json({ status: 0 }))
  }
  const batch = await queue.enqueue(['a.txt', 'b.txt', 'c.txt'].map(path => ({ path, file: new File(['abc'], path) })), '42')
  await queue.run()
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  const result = await restored.reselect(batch, [{ path: 'a.txt', file: new File(['abc'], 'a.txt') }, { path: 'b.txt', file: new File(['xyz'], 'b.txt') }])
  expect(result).toMatchObject({ matched: 1, remaining: 2, issues: [expect.stringContaining('b.txt')] })
  expect(restored.tasks.map(task => task.status)).toEqual(['queued', 'needs-file', 'needs-file'])
})

it('clears only settled batches and keeps directory mappings for unfinished files', async () => {
  const { queue, directory, request } = fixture()
  directory.list.mockResolvedValue([])
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  const batch = await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  await queue.clear()
  expect(queue.tasks).toHaveLength(2)
  await queue.cancel(undefined, batch)
  await queue.clear()
  expect(queue.tasks).toEqual([])
})

it('restarts an unidentifiable restored task as a new upload with its saved destination', async () => {
  const { queue, storage, client, directory } = fixture()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42', '工作')
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  const id = restored.tasks[0].id
  expect(await restored.restart(id)).toBe(false)
  expect(await restored.restart(id, new File(['abc'], 'a.txt'))).toBe(true)
  expect(restored.tasks).toMatchObject([{ id, status: 'cancelled' }, { target: '42', destination: '工作', status: 'queued' }])
  expect(restored.tasks[1].id).not.toBe(id)
})

it('validates restart files before cancellation and keeps the nested destination readable', async () => {
  const { queue, request, directory } = fixture()
  directory.create.mockResolvedValue('900')
  directory.list.mockImplementation(async cid => cid === '42' ? [{ id: 'old-folder', name: 'folder', directory: true }] : [])
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42', '根目录')
  await queue.run()
  const original = queue.tasks.find(task => !task.directory)!
  await expect(queue.restart(original.id, new File(['xyz'], 'a.txt'))).rejects.toThrow('内容')
  expect(queue.tasks.find(task => task.id === original.id)?.status).toBe('failed')
  await queue.restart(original.id)
  expect(queue.tasks[queue.tasks.length - 1]).toMatchObject({ status: 'queued', target: '900', destination: '根目录 / folder (1)', path: 'a.txt' })
})

it('restores a registered file without asking for its local source', async () => {
  const { queue, storage, request } = fixture()
  await storage.save({ version: 1, account: '1', tasks: [{
    id: 'saved',
    batch: 'batch',
    path: 'a.txt',
    name: 'a.txt',
    target: '42',
    cid: '42',
    prepared: true,
    size: 3,
    directory: false,
    status: 'registering',
    completed: 3,
    speed: 0,
    session: { version: 1, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'object', pickcode: 'pending', callback: { callback: '{}', callback_var: '{}' }, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: 'part' }], phase: 'registering' },
  }] })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: 'A9993E364706816ABA3E25717850C26C9CD0D89D', s: '3' }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [] }))
  await queue.load()
  await queue.run()
  expect(queue.tasks).toMatchObject([{ status: 'completed', pickcode: 'final', completed: 3 }])
})

it('reports recovery verification progress and cancels without accepting the selected file', async () => {
  const { queue, request, storage, directory, client } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  const batch = await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  const controller = new AbortController()
  const progress: number[] = []
  await expect(restored.reselect(batch, [{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], {
    signal: controller.signal,
    progress: (value) => {
      progress.push(value.completed)
      if (value.completed)
        controller.abort()
    },
  })).rejects.toThrow()
  expect(progress).toEqual([0, 3])
  expect(restored.tasks[0].status).toBe('needs-file')
})

it('pauses remote confirmation before continuing a restored task', async () => {
  const { queue, storage, request } = fixture()
  await storage.save({ version: 1, account: '1', tasks: [{
    id: 'saved',
    batch: 'batch',
    path: 'a.txt',
    name: 'a.txt',
    target: '42',
    cid: '42',
    prepared: true,
    size: 3,
    directory: false,
    status: 'registering',
    completed: 3,
    speed: 0,
    session: { version: 1, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'object', pickcode: 'pending', callback: { callback: '{}', callback_var: '{}' }, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: 'part' }], phase: 'registering' },
  }] })
  let entered!: () => void
  const checking = new Promise<void>(resolve => entered = resolve)
  let signal: AbortSignal | undefined
  request.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
    signal = options?.signal ?? undefined
    signal?.addEventListener('abort', () => reject(new DOMException('paused', 'AbortError')))
    entered()
  }))
  await queue.load()
  const running = queue.run()
  await checking
  await queue.pause()
  expect(signal?.aborted).toBe(true)
  await running
  expect(queue.tasks[0].status).toBe('paused')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 0, data: [] }))
  await queue.resume()
  await queue.run()
  expect(queue.tasks[0].status).toBe('needs-file')
})
