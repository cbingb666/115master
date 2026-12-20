import type { IRequest } from '@115master/shared'
import type { RemoteEntry } from '../queue'
import type { UploadSource } from '../sources'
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
  const handles = new Map<string, UploadSource>()
  const sources = {
    load: async (id: string) => handles.get(id),
    save: async (id: string, source: UploadSource) => { handles.set(id, source) },
    remove: async (id: string) => { handles.delete(id) },
  }
  const queue = new UploadQueue({ account: '1', client, storage, directory, sources })
  return { queue, request, directory, storage, client, sources }
}

it('preserves the batch creation time through pause and storage restoration', async () => {
  const { queue, client, storage, directory } = fixture()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1791693000000)
  try {
    await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42')
    expect(queue.tasks).toHaveLength(2)
    expect(queue.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'folder', createdAt: 1791693000000 }),
      expect.objectContaining({ path: 'folder/a.txt', createdAt: 1791693000000 }),
    ]))
    clock.mockReturnValue(1791696600000)
    await queue.pause()
    const restored = new UploadQueue({ account: '1', client, storage, directory })
    await restored.load()
    expect(restored.tasks.map(task => task.createdAt)).toEqual([1791693000000, 1791693000000])
  }
  finally {
    clock.mockRestore()
  }
})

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

it('keeps legacy tasks without a saved source unavailable and allows discarding them', async () => {
  const { queue, client, storage, directory } = fixture()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  expect(await restored.restart(restored.tasks[0].id)).toBe(false)
  expect(restored.tasks[0].status).toBe('needs-file')
  await restored.cancel(restored.tasks[0].id)
  await restored.clear()
  expect(restored.tasks).toEqual([])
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

it('clears finished records and keeps directory mappings for unfinished files', async () => {
  const { queue, directory, request } = fixture()
  directory.list.mockResolvedValue([])
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  const batch = await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  await queue.clear()
  expect(queue.tasks).toHaveLength(1)
  await queue.cancel(undefined, batch)
  await queue.clear()
  expect(queue.tasks).toEqual([])
})

it('clears failed, cancelled, and completed records independently', async () => {
  const { queue, request } = fixture()
  await queue.enqueue([{ path: 'failed.txt', file: new File(['failed'], 'failed.txt') }], '42')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  await queue.run()

  const cancelledBatch = await queue.enqueue([{ path: 'cancelled.txt', file: new File(['cancelled'], 'cancelled.txt') }], '42')
  await queue.cancel(undefined, cancelledBatch)

  await queue.enqueue([{ path: 'completed.txt', file: new File(['completed'], 'completed.txt') }], '42')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'completed' }))
  await queue.run()
  expect(queue.tasks.map(task => task.status)).toEqual(['failed', 'cancelled', 'completed'])

  await queue.clear('failed')
  expect(queue.tasks.map(task => task.status)).toEqual(['cancelled', 'completed'])
  await queue.clear('cancelled')
  expect(queue.tasks.map(task => task.status)).toEqual(['completed'])
  await queue.clear('completed')
  expect(queue.tasks).toEqual([])
})

it('restarts using the retained source and keeps the nested destination readable', async () => {
  const { queue, request, directory } = fixture()
  directory.create.mockResolvedValue('900')
  directory.list.mockImplementation(async cid => cid === '42' ? [{ id: 'old-folder', name: 'folder', directory: true }] : [])
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42', '根目录')
  await queue.run()
  const original = queue.tasks.find(task => !task.directory)!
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

it('automatically resumes a saved local source after reloading without selecting it again', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: vi.fn(async () => 'granted' as const), requestPermission: vi.fn(async () => 'granted' as const) }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: file.lastModified } }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'restored' }))
  await restored.run()
  expect(restored.tasks).toMatchObject([{ status: 'completed', pickcode: 'restored', target: '42' }])
  expect(handle.requestPermission).not.toHaveBeenCalled()
})

it('requests permission only on continue and resumes a whole directory after one authorization', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  directory.list.mockResolvedValue([])
  let permission: PermissionState = 'prompt'
  const files = ['a.txt', 'b.txt'].map(name => new File(['abc'], name, { lastModified: 100 }))
  const handle = {
    kind: 'directory' as const,
    name: 'folder',
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => permission),
    async* values() {},
    getDirectoryHandle: async () => { throw new Error('No nested directory') },
    getFileHandle: async (name: string) => ({ kind: 'file' as const, name, getFile: async () => files.find(file => file.name === name)!, queryPermission: async () => permission, requestPermission: async () => permission }),
  }
  const batch = await queue.enqueue(files.map(file => ({ path: file.name, file, source: { id: 'folder', handle, path: [file.name], modified: 100 } })), '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  await restored.run()
  expect(restored.tasks.map(task => task.status)).toEqual(['needs-permission', 'needs-permission'])
  expect(handle.requestPermission).not.toHaveBeenCalled()
  permission = 'denied'
  await restored.authorize(batch)
  expect(restored.tasks.map(task => task.status)).toEqual(['needs-permission', 'needs-permission'])
  handle.requestPermission.mockImplementationOnce(async () => permission = 'granted')
  const granting = restored.authorize(batch)
  expect(handle.requestPermission).toHaveBeenCalledTimes(2)
  await granting
  for (let i = 0; i < 2; i++) {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: `resumed-${i}` }))
  }
  await restored.run()
  expect(restored.tasks.map(task => task.status)).toEqual(['completed', 'completed'])
})

it.each(['deleted', 'changed', 'changed-without-hash'] as const)('marks a %s source unavailable instead of retrying or accepting different content', async (reason) => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = {
    kind: 'file' as const,
    name: file.name,
    getFile: async () => {
      if (reason === 'deleted')
        throw new DOMException('File removed', 'NotFoundError')
      return new File(['xyz'], file.name, { lastModified: reason === 'changed' ? 100 : 200 })
    },
    queryPermission: async () => 'granted' as const,
    requestPermission: async () => 'granted' as const,
  }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  if (reason !== 'changed-without-hash') {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockRejectedValueOnce(new Error('response lost'))
    await queue.run()
  }
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  request.mockClear()
  await restored.run()
  expect(restored.tasks).toMatchObject([{ status: 'needs-file', error: expect.stringContaining(reason === 'deleted' ? '不可用' : '变化') }])
  expect(request).not.toHaveBeenCalled()
})

it('preserves an explicit pause across reload and releases the saved source after completion', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  await queue.pause()
  const id = queue.tasks[0].id
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  await restored.run()
  expect(restored.tasks[0].status).toBe('paused')
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'resumed' }))
  await restored.resume()
  await restored.run()
  expect(restored.tasks[0].status).toBe('completed')
  expect(await sources.load(id)).toBeUndefined()
})

it('checks a lost instant-upload response on reload even without a saved local source', async () => {
  const { queue, request, directory, storage, client } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockRejectedValueOnce(new Error('response lost'))
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  directory.list.mockResolvedValue([{ id: '900', name: 'a (1).txt', directory: false, sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', size: 3, pickcode: 'registered' }])
  const restored = new UploadQueue({ account: '1', client, storage, directory })
  await restored.load()
  await restored.run()
  expect(restored.tasks).toMatchObject([{ status: 'completed', pickcode: 'registered' }])
})

it('checks registration before asking permission when restoring an unfinished multipart upload', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: vi.fn(async () => file), queryPermission: vi.fn(async () => 'prompt' as const), requestPermission: vi.fn(async () => 'granted' as const) }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  const task = queue.tasks[0]
  await storage.save({ version: 1, account: '1', tasks: [{ ...task, status: 'registering', prepared: true, cid: '42', session: {
    version: 1,
    filename: file.name,
    filesize: 3,
    userid: '1',
    target: 'U_1_42',
    sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D',
    bucket: 'bucket',
    object: 'object',
    pickcode: 'pending',
    callback: { callback: '{}', callback_var: '{}' },
    uploadId: 'session',
    partSize: 8388608,
    parts: [{ partNumber: 1, size: 3, etag: 'part' }],
    phase: 'registering',
  } }] })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 0, data: [] }))
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  await restored.run()
  expect(restored.tasks).toMatchObject([{ status: 'needs-permission', session: { uploadId: 'session', parts: [{ partNumber: 1, size: 3, etag: 'part' }] } }])
  expect(handle.getFile).not.toHaveBeenCalled()
  expect(handle.requestPermission).not.toHaveBeenCalled()
})

it('keeps tasks manageable when the saved local-source storage is unavailable', async () => {
  const { queue, storage, client, directory, sources } = fixture()
  await queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources: { ...sources, load: async () => {
    throw new Error('Source database unavailable')
  } } })
  await restored.load()
  expect(restored.tasks).toMatchObject([{ status: 'needs-file', error: expect.stringContaining('本地来源') }])
  await restored.cancel(restored.tasks[0].id)
  await restored.clear()
  expect(restored.tasks).toEqual([])
})

it('resumes the saved multipart session automatically and reuses server-confirmed parts', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 1, pickcode: 'pending', bucket: 'bucket', object: 'server-object', callback: { callback: '{}', callback_var: '{}' } }))
  request.mockResolvedValueOnce(Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }))
  request.mockResolvedValueOnce(new Response('<UploadId>saved-session</UploadId>'))
  request.mockResolvedValueOnce(new Response('', { status: 400 }))
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  await queue.run()
  expect(queue.tasks[0]).toMatchObject({ status: 'failed', session: { uploadId: 'saved-session' } })
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  request.mockClear()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }))
  request.mockResolvedValueOnce(new Response('<ListPartsResult><Part><PartNumber>1</PartNumber><Size>3</Size><ETag>"900150983CD24FB0D6963F7D28E17F72"</ETag></Part><IsTruncated>false</IsTruncated></ListPartsResult>'))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'resumed', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  await restored.run()
  expect(restored.tasks[0]).toMatchObject({ status: 'completed', pickcode: 'resumed', session: { uploadId: 'saved-session' } })
  expect(request.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false)
})

it('offers an explicit restart when a retry still cannot verify an opaque part', async () => {
  const { queue, request } = fixture()
  const account = { user_id: '1', userkey: 'key' }
  const token = { AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }
  const listing = '<ListPartsResult><UploadId>session</UploadId><Part><PartNumber>1</PartNumber><Size>3</Size><ETag>"opaque"</ETag></Part></ListPartsResult>'
  request.mockResolvedValueOnce(Response.json(account))
  request.mockResolvedValueOnce(Response.json({ status: 1, pickcode: 'pending', bucket: 'bucket', object: 'server-object', callback: { callback: '{}', callback_var: '{}' } }))
  request.mockResolvedValueOnce(Response.json(token))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValueOnce(new Response(''))
  request.mockResolvedValueOnce(new Response(listing))
  await queue.enqueue([{ path: 'b.txt', file: new File(['abc'], 'b.txt') }], '42')
  await queue.run()
  const { id } = queue.tasks[0]
  expect(queue.tasks[0]).toMatchObject({ status: 'failed', completed: 0, remedy: 'retry' })

  request.mockResolvedValueOnce(Response.json(account))
  request.mockResolvedValueOnce(Response.json(token))
  request.mockResolvedValueOnce(new Response(listing))
  await queue.resume(id, 'failed')
  await queue.run()
  expect(queue.tasks[0]).toMatchObject({ status: 'failed', completed: 0, remedy: 'restart', restartable: true })
  await queue.resume(undefined, 'failed')
  expect(queue.tasks[0].status).toBe('failed')
  expect(request.mock.calls.filter(([url]) => new URL(url).searchParams.has('uploadId')).map(([, options]) => options?.method)).toEqual(['PUT', 'GET', 'GET'])

  request.mockResolvedValueOnce(Response.json(account))
  request.mockResolvedValueOnce(Response.json(token))
  request.mockResolvedValueOnce(new Response(''))
  await expect(queue.restart(id)).resolves.toBe(true)
  expect(request.mock.lastCall?.[1]?.method).toBe('DELETE')
  expect(queue.tasks).toMatchObject([{ status: 'cancelled' }, { status: 'queued', target: '42', name: 'b.txt' }])
})

it('allows pausing while the remembered file is being opened and never uploads after the pause', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  let opened!: () => void
  const opening = new Promise<void>(resolve => opened = resolve)
  let release!: (file: File) => void
  const handle = { kind: 'file' as const, name: file.name, getFile: () => new Promise<File>((resolve) => {
    release = resolve
    opened()
  }), queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  const running = restored.run()
  await opening
  const pausing = restored.pause()
  release(file)
  await pausing
  await running
  expect(restored.tasks[0].status).toBe('paused')
  expect(request).not.toHaveBeenCalled()
})

it('does not leave a partial batch when saving a remembered source fails', async () => {
  const { storage, directory, client, sources } = fixture()
  const save = vi.fn(sources.save).mockImplementationOnce(sources.save).mockRejectedValueOnce(new Error('Source storage full'))
  const queue = new UploadQueue({ account: '1', client, storage, directory, sources: { ...sources, save } })
  await queue.enqueue([{ path: 'existing.txt', file: new File(['existing'], 'existing.txt') }], '42')
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  const entry = { path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }
  await expect(queue.enqueue([entry, entry], '42')).rejects.toThrow('Source storage full')
  expect(queue.tasks.map(task => task.path)).toEqual(['existing.txt'])
})

it('runs newly authorized tasks even while another file is still being restored', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  let permission: PermissionState = 'prompt'
  let opened!: () => void
  const opening = new Promise<void>(resolve => opened = resolve)
  let release!: (file: File) => void
  const first = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => permission, requestPermission: async (): Promise<PermissionState> => permission = 'granted' }
  const second = { ...first, queryPermission: async () => 'granted' as const, getFile: () => new Promise<File>((resolve) => {
    release = resolve
    opened()
  }) }
  const batch = await queue.enqueue([{ path: file.name, file, source: { id: 'first', handle: first, path: [], modified: 100 } }, { path: file.name, file, source: { id: 'second', handle: second, path: [], modified: 100 } }], '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  const running = restored.run()
  await opening
  await restored.authorize(batch)
  const continuing = restored.run()
  for (let i = 0; i < 2; i++) {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: `resumed-${i}` }))
  }
  release(file)
  await Promise.all([running, continuing])
  expect(restored.tasks.map(task => task.status)).toEqual(['completed', 'completed'])
})

it('allows abandoning an unavailable legacy source even when the remote upload session has expired', async () => {
  const { queue, request, storage } = fixture()
  await storage.save({ version: 1, account: '1', tasks: [{
    id: 'legacy',
    batch: 'legacy',
    path: 'a.txt',
    name: 'a.txt',
    target: '42',
    size: 3,
    directory: false,
    status: 'needs-file',
    completed: 0,
    speed: 0,
    session: { version: 1, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'object', pickcode: 'pending', callback: { callback: '{}', callback_var: '{}' }, uploadId: 'expired-session', partSize: 8388608, parts: [], phase: 'uploading' },
  }] })
  await queue.load()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }))
  request.mockResolvedValueOnce(new Response('', { status: 404 }))
  await queue.cancel('legacy')
  expect(queue.tasks[0].status).toBe('cancelled')
  await queue.clear()
  expect(queue.tasks).toEqual([])
})

it('pauses and resumes a directory with its descendants without failing dependent files', async () => {
  const { queue, request, directory } = fixture()
  directory.list.mockResolvedValue([])
  await queue.enqueue([{ path: 'folder/nested/a.txt', file: new File(['abc'], 'a.txt') }], '42')
  const root = queue.tasks.find(task => task.path === 'folder')!
  await queue.pause(root.id)
  await queue.run()
  expect(queue.tasks.map(task => task.status)).toEqual(['paused', 'paused', 'paused'])
  for (let i = 0; i < 3; i++)
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'resumed' }))
  await queue.resume(root.id, 'paused')
  await queue.run()
  expect(queue.tasks.every(task => task.status === 'completed')).toBe(true)
})

it('rejecting queue persistence does not leave a new runnable task', async () => {
  const { client, directory, sources } = fixture()
  const queue = new UploadQueue({ account: '1', client, directory, sources, storage: {
    load: async () => null,
    save: async () => { throw new Error('disk full') },
  } })
  await expect(queue.enqueue([{ path: 'a.txt', file: new File(['abc'], 'a.txt') }], '42')).rejects.toThrow('disk full')
  expect(queue.tasks).toEqual([])
})

it('separate dropped roots with identical names remain separate folders', async () => {
  const { queue } = fixture()
  await queue.enqueue([
    { path: 'photos' },
    { path: 'photos/a.txt', file: new File(['a'], 'a.txt') },
    { path: 'photos' },
    { path: 'photos/b.txt', file: new File(['b'], 'b.txt') },
  ], '42')
  expect(queue.tasks.filter(task => task.directory)).toHaveLength(2)
})

it.each(['restart', 'forget', 'confirmed'] as const)('handles an unconfirmed registration through %s without silently duplicating files', async (action) => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  await queue.enqueue([{ path: file.name, file, source: { id: 'origin', handle, path: [], modified: 100 } }], '42')
  const task = queue.tasks[0]
  await storage.save({ version: 1, account: '1', tasks: [{ ...task, prepared: true, cid: '42', attempted: true, session: { version: 1, filename: 'b.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'object', pickcode: 'pending', callback: { callback: '{}', callback_var: '{}' }, uploadId: 'expired', partSize: 8388608, parts: [], phase: 'registering' } }] })
  let registered = false
  request.mockImplementation(async (url, options) => {
    const value = String(url)
    if (value.includes('uploadinfo'))
      return Response.json({ user_id: '1', userkey: 'key' })
    if (value.includes('files/search'))
      return Response.json({ state: true, count: registered ? 1 : 0, data: registered ? [{ fid: '900', cid: '42', pc: 'pending', n: 'b.txt', sha: 'A9993E364706816ABA3E25717850C26C9CD0D89D', s: '3' }] : [] })
    if (value.includes('gettoken'))
      return Response.json({ AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' })
    if (value.includes('oss-cn-shenzhen') && ['GET', 'DELETE'].includes(options?.method ?? ''))
      return new Response('<Error><Code>NoSuchUpload</Code></Error>', { status: 404 })
    throw new Error(`unexpected request ${value}`)
  })
  const restored = new UploadQueue({ account: '1', client, directory, storage, sources })
  await restored.load()
  await restored.run()
  expect(restored.tasks[0]).toMatchObject({ status: 'failed', remedy: 'check', uncertain: true, restartable: true })
  await expect(restored.restart(task.id)).rejects.toThrow('确认')
  const transfers = request.mock.calls.filter(([url]) => String(url).includes('oss-cn-shenzhen')).length
  await restored.resume(task.id, 'failed')
  await restored.run()
  expect(restored.tasks[0]).toMatchObject({ status: 'failed', remedy: 'check' })
  expect(request.mock.calls.filter(([url]) => String(url).includes('oss-cn-shenzhen'))).toHaveLength(transfers)
  if (action === 'forget') {
    await restored.forget(task.id)
    expect(restored.tasks).toMatchObject([{ status: 'cancelled', uncertain: true }])
    expect(await sources.load(task.id)).toBeUndefined()
    return
  }
  registered = action === 'confirmed'
  await expect(restored.restart(task.id, true)).resolves.toBe(!registered)
  if (registered) {
    expect(restored.tasks).toHaveLength(1)
    expect(restored.tasks[0]).toMatchObject({ status: 'completed', uncertain: false, session: { phase: 'completed' } })
    return
  }
  expect(restored.tasks).toHaveLength(2)
})

it('clears completed history while preserving hidden directory mappings across reload', async () => {
  const { queue, request, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'a.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 0 }))
  await queue.enqueue([{ path: 'folder/a.txt', file, source: { id: 'file', handle, path: [], modified: 100 } }], '42')
  await queue.run()
  await queue.clear()
  expect(queue.tasks).toHaveLength(1)
  expect(queue.tasks[0].directory).toBe(false)
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'resumed' }))
  await restored.run()
  expect(restored.tasks).toMatchObject([{ status: 'completed', cid: 'new-folder' }])
})

it('authorizes a selected source without being blocked by a denied source in the same batch', async () => {
  const { queue, storage, directory, client, sources } = fixture()
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const first = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'prompt' as const, requestPermission: vi.fn(async () => 'denied' as const) }
  const second = { ...first, requestPermission: vi.fn(async () => 'granted' as const) }
  const batch = await queue.enqueue([first, second].map((handle, index) => ({ path: file.name, file, source: { id: String(index), handle, path: [], modified: 100 } })), '42')
  const restored = new UploadQueue({ account: '1', client, storage, directory, sources })
  await restored.load()
  await restored.run()
  await restored.authorize(batch, restored.tasks[1].id)
  expect(first.requestPermission).not.toHaveBeenCalled()
  expect(second.requestPermission).toHaveBeenCalledOnce()
  expect(restored.tasks.map(task => task.status)).toEqual(['needs-permission', 'queued'])
})

it('limits category actions to the supplied task selection', async () => {
  const { queue } = fixture()
  await queue.enqueue(['a.txt', 'b.txt'].map(name => ({ path: name, file: new File(['abc'], name) })), '42')
  const selected = [queue.tasks[0].id]
  await queue.pause(undefined, undefined, selected)
  expect(queue.tasks.map(task => task.status)).toEqual(['paused', 'queued'])
  await queue.resume(undefined, 'paused', undefined, selected)
  expect(queue.tasks.map(task => task.status)).toEqual(['queued', 'queued'])
  await queue.cancel(undefined, undefined, selected)
  expect(queue.tasks.map(task => task.status)).toEqual(['cancelled', 'queued'])
})

it('waits for a failed parent directory and starts descendants after retrying the parent', async () => {
  const { queue, request, directory } = fixture()
  directory.list.mockResolvedValue([])
  directory.create.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('100')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  await queue.enqueue([{ path: 'folder/a.txt', file: new File(['abc'], 'a.txt') }], '42')
  await queue.run()
  expect(queue.tasks.map(task => task.status)).toEqual(['failed', 'queued'])
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'resumed' }))
  await queue.resume(queue.tasks[0].id, 'failed')
  await queue.run()
  expect(queue.tasks.every(task => task.status === 'completed')).toBe(true)
})

it('retries source cleanup when clearing a completed task after an earlier cleanup failure', async () => {
  const { request, client, storage, directory, sources } = fixture()
  const remove = vi.fn(sources.remove).mockRejectedValueOnce(new Error('temporary storage failure'))
  const queue = new UploadQueue({ account: '1', client, storage, directory, sources: { ...sources, remove } })
  const file = new File(['abc'], 'b.txt', { lastModified: 100 })
  const handle = { kind: 'file' as const, name: file.name, getFile: async () => file, queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const }
  await queue.enqueue([{ path: file.name, file, source: { id: 'file', handle, path: [], modified: 100 } }], '42')
  const id = queue.tasks[0].id
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'done' }))
  await queue.run()
  expect(await sources.load(id)).toBeDefined()
  await queue.clear()
  expect(queue.tasks).toEqual([])
  expect(await sources.load(id)).toBeUndefined()
})

it.each(['pause', 'cancel'] as const)('honors %s while the upload handle is opening', async (action) => {
  const { storage, client, directory } = fixture()
  let release!: () => void
  const ready = new Promise<void>(resolve => release = resolve)
  const start = vi.fn()
  const open = vi.fn(async () => {
    await ready
    return { state: 'idle' as const, session: null, start, abort: vi.fn(), pause: vi.fn() }
  })
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() } })
  await queue.enqueue([{ path: 'a.txt', file: new File(['data'], 'a.txt') }], '42')
  const running = queue.run()
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
  await queue[action](queue.tasks[0].id)
  release()
  await running
  expect(start).not.toHaveBeenCalled()
  expect(queue.tasks[0].status).toBe(action === 'pause' ? 'paused' : 'cancelled')
})

it('does not resume a cancelled folder when create replies late', async () => {
  const { queue, directory, request } = fixture()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  let release!: (id: string) => void
  directory.create.mockImplementationOnce(() => new Promise(resolve => release = resolve))
  await queue.enqueue([{ path: 'folder' }], '42')
  const running = queue.run()
  await vi.waitFor(() => expect(directory.create).toHaveBeenCalledOnce())
  await queue.cancel()
  release('42')
  await running
  expect(queue.tasks[0].status).toBe('cancelled')
})

it('coalesces restarts and persists batch cancellation once', async () => {
  const { queue, storage } = fixture()
  const save = vi.spyOn(storage, 'save')
  await queue.enqueue(['a', 'b', 'c'].map(path => ({ path, file: new File(['sample'], path) })), '42')
  await queue.pause()
  const { id } = queue.tasks[0]
  await Promise.all([queue.restart(id), queue.restart(id)])
  expect(queue.tasks.filter(task => task.status === 'queued')).toHaveLength(1)
  save.mockClear()
  await queue.cancel()
  expect(save).toHaveBeenCalledOnce()
  expect(queue.tasks.every(task => task.status === 'cancelled')).toBe(true)
})

it('reuses the original filename after a confirmed cancellation when the directory has no original file', async () => {
  const { storage, client, directory } = fixture()
  directory.list.mockResolvedValue([])
  let started!: () => void
  const uploading = new Promise<void>(resolve => started = resolve)
  let abortRun!: () => void
  const open = vi.fn()
    .mockImplementationOnce(async ({ options }) => {
      let state: 'idle' | 'uploading' | 'aborted' = 'idle'
      return {
        get state() { return state },
        session: null,
        start: () => new Promise((_resolve, reject) => {
          state = 'uploading'
          options.onState?.('uploading')
          abortRun = () => reject(new DOMException('cancelled', 'AbortError'))
          started()
        }),
        pause: vi.fn(),
        abort: vi.fn(async () => {
          abortRun()
          state = 'aborted'
        }),
      }
    })
    .mockImplementationOnce(async ({ options }) => ({
      state: 'completed' as const,
      session: null,
      start: async () => ({ pickcode: 'resubmitted', sha1: 'SHA1', instant: false }),
      pause: vi.fn(),
      abort: vi.fn(),
      filename: options.filename,
    }))
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() } })

  await queue.enqueue([{ path: '海边.jpg', file: new File(['img'], '海边.jpg') }], '42')
  const firstRun = queue.run()
  await uploading
  await queue.cancel(queue.tasks[0].id)
  await firstRun

  await queue.enqueue([{ path: '海边.jpg', file: new File(['img'], '海边.jpg') }], '42')
  await queue.run()

  expect(queue.tasks).toMatchObject([
    { name: '海边.jpg', status: 'cancelled' },
    { name: '海边.jpg', status: 'completed', pickcode: 'resubmitted' },
  ])
  expect(open).toHaveBeenNthCalledWith(2, expect.objectContaining({
    kind: 'new',
    options: expect.objectContaining({ filename: '海边.jpg' }),
  }))
})

it('keeps conflict numbering when the directory already has a same-name file or another task occupies the name', async () => {
  const { queue, request, directory } = fixture()
  directory.list.mockResolvedValue([{ id: 'existing', name: '海边.jpg', directory: false }])
  await queue.enqueue([{ path: '海边.jpg', file: new File(['img'], '海边.jpg') }], '42')
  await queue.pause()
  await queue.cancel(queue.tasks[0].id)

  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'dup-existing' }))
  await queue.enqueue([{ path: '海边.jpg', file: new File(['img'], '海边.jpg') }], '42')
  await queue.run()
  expect(queue.tasks[1]).toMatchObject({ name: '海边 (1).jpg', status: 'completed' })

  directory.list.mockResolvedValue([])
  const pausedBatch = await queue.enqueue([{ path: '风景.jpg', file: new File(['img'], '风景.jpg') }], '43')
  let pauseReady!: () => void
  const entered = new Promise<void>(resolve => pauseReady = resolve)
  let abortPaused!: () => void
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockImplementationOnce(() => new Promise((_resolve, reject) => {
    abortPaused = () => reject(new DOMException('paused', 'AbortError'))
    pauseReady()
  }))
  const pausedRun = queue.run()
  await entered
  const pausing = queue.pause(undefined, pausedBatch)
  abortPaused()
  await pausing
  await pausedRun

  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'dup-paused' }))
  await queue.enqueue([{ path: '风景.jpg', file: new File(['img'], '风景.jpg') }], '43')
  await queue.run()
  expect(queue.tasks.filter(task => task.cid === '43')).toMatchObject([
    { name: '风景.jpg', status: 'paused' },
    { name: '风景 (1).jpg', status: 'completed', pickcode: 'dup-paused' },
  ])
})

it('keeps conflict numbering while cancellation is in-flight or uncertain, and releases it once settled', async () => {
  const { storage, client, directory } = fixture()
  directory.list.mockResolvedValue([])
  let started!: () => void
  const uploading = new Promise<void>(resolve => started = resolve)
  let abortRun!: () => void
  let settleAbort!: () => void
  const abortSettled = new Promise<void>(resolve => settleAbort = resolve)
  const open = vi.fn()
    .mockImplementationOnce(async ({ options }) => {
      let state: 'idle' | 'uploading' | 'aborted' = 'idle'
      return {
        get state() { return state },
        session: null,
        start: () => new Promise((_resolve, reject) => {
          state = 'uploading'
          options.onState?.('uploading')
          abortRun = () => reject(new DOMException('cancelled', 'AbortError'))
          started()
        }),
        pause: vi.fn(),
        abort: vi.fn(async () => {
          abortRun()
          await abortSettled
          state = 'aborted'
        }),
      }
    })
    .mockImplementation(async () => ({
      state: 'completed' as const,
      session: null,
      start: async () => ({ pickcode: 'done', sha1: 'SHA1', instant: false }),
      pause: vi.fn(),
      abort: vi.fn(),
    }))
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() } })

  await queue.enqueue([
    { path: '海边.jpg', file: new File(['img-1'], '海边.jpg') },
    { path: '海边.jpg', file: new File(['img-2'], '海边.jpg') },
  ], '42')
  const running = queue.run()
  await uploading

  const cancelling = queue.cancel(queue.tasks[0].id)
  await running
  expect(queue.tasks).toMatchObject([
    { name: '海边.jpg', status: 'cancelled' },
    { name: '海边 (1).jpg', status: 'completed' },
  ])

  settleAbort()
  await cancelling
  await queue.enqueue([{ path: '海边.jpg', file: new File(['img-3'], '海边.jpg') }], '42')
  await queue.run()
  expect(queue.tasks[2]).toMatchObject({ name: '海边.jpg', status: 'completed' })

  await storage.save({
    version: 1,
    account: '1',
    tasks: [{
      id: 'uncertain-cancelled',
      batch: 'uncertain-batch',
      path: '日落.jpg',
      name: '日落.jpg',
      target: '44',
      cid: '44',
      prepared: true,
      uncertain: true,
      size: 3,
      directory: false,
      status: 'cancelled',
      completed: 3,
      speed: 0,
    }],
  })
  const restored = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() } })
  await restored.load()
  await restored.enqueue([{ path: '日落.jpg', file: new File(['img'], '日落.jpg') }], '44')
  await restored.run()
  expect(restored.tasks[1]).toMatchObject({ name: '日落 (1).jpg', status: 'completed' })
})

it('lists a target directory only once per drain across many files while preserving conflict numbering', async () => {
  const { storage, client, directory } = fixture()
  directory.list.mockResolvedValue([{ id: 'existing', name: 'dup.txt', directory: false }])
  const completed = vi.fn()
  const open = vi.fn(async ({ options }) => ({
    state: 'completed' as const,
    session: null,
    start: async () => ({ pickcode: `pc-${options.filename}`, sha1: 'SHA1', instant: true }),
    pause: vi.fn(),
    abort: vi.fn(),
  }))
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() }, completed })

  await queue.enqueue([
    { path: 'dup.txt', file: new File(['1'], 'dup.txt') },
    { path: 'dup.txt', file: new File(['2'], 'dup.txt') },
    { path: 'dup.txt', file: new File(['3'], 'dup.txt') },
    { path: 'unique-1.txt', file: new File(['4'], 'unique-1.txt') },
    { path: 'unique-2.txt', file: new File(['5'], 'unique-2.txt') },
  ], '42')
  await queue.run()

  expect(directory.list).toHaveBeenCalledTimes(1)
  expect(directory.list).toHaveBeenCalledWith('42')
  expect(completed).toHaveBeenCalledTimes(1)
  expect(completed).toHaveBeenCalledWith('42')
  expect(queue.tasks.map(task => [task.name, task.status])).toEqual([
    ['dup (1).txt', 'completed'],
    ['dup (2).txt', 'completed'],
    ['dup (3).txt', 'completed'],
    ['unique-1.txt', 'completed'],
    ['unique-2.txt', 'completed'],
  ])
})

it('reuses parent directory cache when creating multiple folders and uploading nested files', async () => {
  const { queue, request, directory } = fixture()
  directory.list.mockImplementation(async cid => cid === '42' ? [{ id: 'old-dir', name: '相册', directory: true }] : [])
  let nextId = 100
  directory.create.mockImplementation(async () => String(++nextId))
  request.mockImplementation(async (url) => {
    if (String(url).includes('uploadinfo'))
      return Response.json({ user_id: '1', userkey: 'key' })
    return Response.json({ status: 2, pickcode: 'done' })
  })

  await queue.enqueue([
    { path: '相册', root: 'r1' },
    { path: '相册/a.jpg', file: new File(['a'], 'a.jpg'), root: 'r1' },
    { path: '相册/b.jpg', file: new File(['b'], 'b.jpg'), root: 'r1' },
    { path: '相册', root: 'r2' },
    { path: '相册/c.jpg', file: new File(['c'], 'c.jpg'), root: 'r2' },
  ], '42')
  await queue.run()

  expect(directory.list.mock.calls.filter(([cid]) => cid === '42')).toHaveLength(1)
  expect(directory.list.mock.calls.filter(([cid]) => cid === '101')).toHaveLength(1)
  expect(directory.list.mock.calls.filter(([cid]) => cid === '102')).toHaveLength(1)
  expect(directory.create.mock.calls).toEqual([
    ['42', '相册 (1)'],
    ['42', '相册 (2)'],
  ])
  expect(queue.tasks.every(task => task.status === 'completed')).toBe(true)
})

it('invalidates the directory cache between drain cycles so external remote changes are observed', async () => {
  const { storage, client, directory } = fixture()
  const remoteEntries: RemoteEntry[] = []
  directory.list.mockImplementation(async () => [...remoteEntries])
  const open = vi.fn(async ({ options }) => ({
    state: 'completed' as const,
    session: null,
    start: async () => ({ pickcode: `pc-${options.filename}`, sha1: 'SHA1', instant: true }),
    pause: vi.fn(),
    abort: vi.fn(),
  }))
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() } })

  await queue.enqueue([{ path: 'first.txt', file: new File(['1'], 'first.txt') }], '42')
  await queue.run()
  expect(directory.list).toHaveBeenCalledTimes(1)

  remoteEntries.push({ id: 'ext-1', name: 'second.txt', directory: false })
  await queue.enqueue([{ path: 'second.txt', file: new File(['2'], 'second.txt') }], '42')
  await queue.run()

  expect(directory.list).toHaveBeenCalledTimes(2)
  expect(queue.tasks.map(task => task.name)).toEqual(['first.txt', 'second (1).txt'])
})

it('preserves immutable task snapshots, throttles rapid progress updates, and persists checkpoints reliably', async () => {
  const { storage, client, directory } = fixture()
  directory.list.mockResolvedValue([])
  const changed = vi.fn()
  const saveSpy = vi.spyOn(storage, 'save')
  const open = vi.fn(async ({ options }) => ({
    state: 'uploading' as const,
    session: null,
    start: async () => {
      options.onState?.('uploading')
      const session = {
        version: 1 as const,
        filename: options.filename,
        filesize: 100,
        userid: '1',
        target: options.target,
        sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D',
        bucket: 'bucket',
        object: 'object',
        pickcode: 'pending',
        callback: { callback: '{}', callback_var: '{}' },
        uploadId: 'cp-session',
        partSize: 50,
        parts: [{ partNumber: 1, size: 50, etag: 'etag-1' }],
        phase: 'uploading' as const,
      }
      await options.onCheckpoint?.(session)
      for (let bytes = 10; bytes <= 90; bytes += 10)
        options.onProgress?.({ completed: bytes, total: 100, percent: bytes })
      return { pickcode: 'done', sha1: session.sha1, instant: false }
    },
    pause: vi.fn(),
    abort: vi.fn(),
  }))
  const queue = new UploadQueue({ account: '1', storage, client, directory, transport: { open, confirm: vi.fn() }, changed })

  await queue.enqueue([
    { path: 'a.txt', file: new File(['a'.repeat(100)], 'a.txt') },
    { path: 'b.txt', file: new File(['b'.repeat(100)], 'b.txt') },
  ], '42')
  const before = queue.tasks
  expect(Object.isFrozen(before)).toBe(true)
  expect(Object.isFrozen(before[0])).toBe(true)
  expect(() => {
    ;(before[0] as { name: string }).name = 'tampered'
  }).toThrow(TypeError)

  await queue.pause(before[1].id)
  const afterPause = queue.tasks
  expect(afterPause[0]).toBe(before[0])
  expect(afterPause[1]).not.toBe(before[1])
  expect(afterPause[1].status).toBe('paused')

  changed.mockClear()
  saveSpy.mockClear()
  await queue.run()

  expect(queue.tasks[0]).toMatchObject({ status: 'completed', pickcode: 'done', session: { uploadId: 'cp-session' } })
  expect(changed.mock.calls.length).toBeLessThan(6)
  const restored = new UploadQueue({ account: '1', storage, client, directory })
  await restored.load()
  expect(restored.tasks[0]).toMatchObject({ status: 'completed', session: { uploadId: 'cp-session', parts: [{ partNumber: 1, size: 50, etag: 'etag-1' }] } })
  expect(saveSpy).toHaveBeenCalled()
})
