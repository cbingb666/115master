import type { Api } from '@115master/drive115'
import { Crypto115, Drive115 } from '@115master/drive115'
import { afterEach, expect, it, vi } from 'vitest'
import { UploadQueue } from '../../../src/uploads/queue'
import { createMockUploadTransport } from '../upload'
import { MockWorld } from '../world'

const source: Api.UploadApi.FileSource = {
  size: 12,
  read: async (offset, length) => new TextEncoder().encode('local upload').slice(offset, offset + length),
}
function fixture() {
  vi.useFakeTimers()
  const world = new MockWorld('empty')
  const transport = createMockUploadTransport(world)
  return { world, transport }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('pauses a transfer, resumes its checkpoint, and adds the uploaded file once', async () => {
  const { world, transport } = fixture()
  const upload = await transport.open({ kind: 'new', options: { source, filename: 'demo.txt', userid: '1', target: 'U_1_0' } })
  const pending = upload.start().catch(error => error)
  await vi.advanceTimersByTimeAsync(400)
  await upload.pause()
  await pending
  expect(upload.state).toBe('paused')
  expect(world.nodes.size).toBe(0)
  const session = upload.session
  if (!session)
    throw new Error('Missing upload checkpoint')
  expect(session.parts.length).toBeGreaterThan(0)
  const resumed = await transport.open({ kind: 'resume', session, source })
  const result = resumed.start()
  await vi.runAllTimersAsync()
  const registered = await result
  expect(resumed.state).toBe('completed')
  expect(world.nodes.size).toBe(1)
  expect(world.byPickcode(registered.pickcode)).toMatchObject({ name: 'demo.txt', parentId: '0', size: 12, sha1: registered.sha1 })
  const completed = resumed.session
  if (!completed)
    throw new Error('Missing completed checkpoint')
  expect(await transport.confirm(completed)).toEqual(registered)
  expect(world.nodes.size).toBe(1)
})
it('cancels a paused session without reading the unavailable local file or adding it', async () => {
  const { world, transport } = fixture()
  const upload = await transport.open({ kind: 'new', options: { source, filename: 'cancel.txt', userid: '1', target: 'U_1_0' } })
  const running = upload.start().catch(error => error)
  await vi.advanceTimersByTimeAsync(200)
  await upload.pause()
  await running
  const session = upload.session
  if (!session)
    throw new Error('Missing upload checkpoint')
  const cancelled = await transport.open({ kind: 'resume', session, source: { size: source.size, read: async () => {
    throw new Error('File is unavailable')
  } } })
  await cancelled.abort()
  expect(cancelled.state).toBe('aborted')
  expect(world.nodes.size).toBe(0)
  expect(await transport.confirm({ ...session, phase: 'registering' })).toBeNull()
})
it('rejects aborted registration without adding a file', async () => {
  const { world, transport } = fixture()
  const upload = await transport.open({ kind: 'new', options: { source, filename: 'cancel.txt', userid: '1', target: 'U_1_0' } })
  const running = upload.start().catch(error => error)
  await vi.advanceTimersByTimeAsync(200)
  await upload.pause()
  await running
  const session = upload.session
  if (!session)
    throw new Error('Missing upload checkpoint')
  const controller = new AbortController()
  controller.abort()
  await expect(transport.confirm({ ...session, phase: 'registering' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(world.nodes.size).toBe(0)
})
it.each([true, false])('runs the real queue through a simulated failure and retries without network requests (native UUID: %s)', async (nativeUUID) => {
  if (!nativeUUID)
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  const { world, transport } = fixture()
  const request = vi.fn(async (): Promise<Response> => {
    throw new Error('Unexpected network request')
  })
  const client = new Drive115({ fetchRequest: { request, get: request, post: request }, proApiRequest: { request, get: request, post: request }, crypto115: new Crypto115() }).upload
  let saved: unknown = null
  const queue = new UploadQueue({
    account: '1',
    client,
    transport,
    storage: { load: async () => saved, save: async (value) => {
      saved = structuredClone(value)
    } },
    directory: { list: async () => [], create: async () => {
      throw new Error('Unexpected directory creation')
    } },
  })
  const file = new File(['local upload'], '[fail]demo.txt')
  await queue.enqueue([{ path: file.name, file }], '0')
  const failed = queue.run()
  await vi.runAllTimersAsync()
  await failed
  expect(queue.tasks).toMatchObject([{ status: 'failed', remedy: 'retry' }])
  expect(world.nodes.size).toBe(0)
  await queue.resume(queue.tasks[0].id, 'failed')
  const retried = queue.run()
  await vi.runAllTimersAsync()
  await retried
  expect(queue.tasks).toMatchObject([{ status: 'completed', completed: file.size }])
  expect(world.nodes.size).toBe(1)
  expect(request).not.toHaveBeenCalled()
})
