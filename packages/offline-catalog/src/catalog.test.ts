import type { ImportAdapter, Workspace } from './install.ts'
import { expect, it, vi } from 'vitest'
import { download } from './download.ts'
import { install } from './install.ts'
import { openSnapshot } from './snapshot.ts'
import { copyReader, readLines } from './streams.ts'

function memory() {
  const files = new Map<string, Blob>()
  const workspace: Workspace = {
    async create(name) {
      const chunks: Blob[] = []
      return {
        write(bytes) {
          chunks.push(new Blob([bytes]))
        },
        close() {
          files.set(name, new Blob(chunks))
        },
      }
    },
    read: async name => files.get(name)!,
    async remove(name) {
      files.delete(name)
    },
  }
  return { files, workspace }
}

const example: ImportAdapter = {
  codec: 'none',
  maxExpandedBytes: 1e6,
  create: emit => ({
    consume(line) {
      const [id, title] = line.split('\t')
      emit(id, [id, title])
    },
    finish: vi.fn(),
    * join(rows) {
      for (const row of rows)
        yield row as [string, string]
    },
  }),
}

it('preserves duplicate keys across blocks, order and misses', async () => {
  const { workspace, files } = memory()
  const input = new Blob(['id\t一\nother\t', 'x'.repeat(65000), '\nid\t二\nmore\t', 'x'.repeat(32000)])
  const stats = await install(input, workspace, example, vi.fn())
  expect(stats.records).toBe(4)
  expect([...files.keys()].sort()).toEqual(['data', 'index'])
  const reader = await openSnapshot(files.get('index')!, files.get('data')!)
  expect(await reader.lookupMany(['id', 'missing', 'id'])).toEqual([['一', '二'], [], ['一', '二']])
  await expect(openSnapshot(new Blob(), files.get('data')!)).rejects.toThrow()
})

it('rejects digest mismatch before writing and bounds expansion', async () => {
  const { workspace, files } = memory()
  await expect(install(new Blob(['bad']), workspace, example, vi.fn(), 'wrong')).rejects.toThrow('校验失败')
  expect(files.size).toBe(0)
  const compressed = new Blob(['a'.repeat(512)]).stream().pipeThrough(new CompressionStream('gzip'))
  await expect(readLines(await new Response(compressed).blob(), 'gzip', 128, vi.fn(), vi.fn())).rejects.toThrow('超出限制')
})

it('projects reordered COPY columns, decodes escapes, ignores unrelated tables and rejects truncation', () => {
  const accept = vi.fn()
  const reader = copyReader({ x: { columns: ['name', 'id'], accept } })
  reader.consume('COPY public.ignored (id) FROM stdin;')
  reader.consume('123')
  reader.consume('\\.')
  reader.consume('COPY public.x (id, name) FROM stdin;')
  reader.consume('1\tA\\tB')
  reader.consume('2\t\\N')
  expect(accept.mock.calls).toEqual([[['A\tB', '1']], [['', '2']]])
  expect(reader.finish).toThrow()
  reader.consume('\\.')
  reader.finish()
  expect(() => reader.consume('COPY public.x (id) FROM stdin;')).toThrow()
})

it('resumes only complete segments and rejects invalid range responses', async () => {
  let file = new File([], 'part')
  const dir = {
    async getFileHandle() {
      return {
        getFile: async () => file,
        createWritable: async () => ({
          async write(data: ArrayBuffer) {
            file = new File([data], 'part')
          },
          close: vi.fn(),
        }),
      }
    },
  } as unknown as FileSystemDirectoryHandle
  const release = { version: 'test', bytes: 3, sha256: '', url: '' }
  const controller = new AbortController()
  const get = vi.fn(async () => new Response('abc', { status: 206, headers: { 'Content-Range': 'bytes 0-2/3' } }))
  const run = () => download(release, dir, get, controller.signal, vi.fn())
  get.mockResolvedValueOnce(new Response('abc'))
  await expect(run()).rejects.toThrow('HTTP 200')
  get.mockResolvedValueOnce(new Response('abc', { status: 206, headers: { 'Content-Range': 'bytes 1-3/4' } }))
  await expect(run()).rejects.toThrow()
  await run()
  expect(await (await run()).text()).toBe('abc')
  expect(get).toHaveBeenCalledTimes(3)
  controller.abort()
  await expect(run()).rejects.toThrow()
})
