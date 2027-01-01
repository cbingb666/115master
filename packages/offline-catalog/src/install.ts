import type { Sink } from './snapshot.ts'
import type { Progress } from './streams.ts'
import { hashKey, openSnapshot, snapshotWriter } from './snapshot.ts'
import { digest, readLines } from './streams.ts'

export interface ImportAdapter {
  codec: 'gzip' | 'none'
  maxExpandedBytes: number
  create: (emit: (joinKey: string, row: unknown) => void) => {
    consume: (line: string) => void
    finish: () => void
    join: (partition: Iterable<unknown>) => Iterable<[string, unknown]>
  }
}

export interface Workspace {
  create: (name: string) => Promise<Sink>
  read: (name: string) => Promise<Blob>
  remove: (name: string) => Promise<void>
}

/** A private, empty directory per build. Only publish after all handles close. */
export async function install(file: Blob, workspace: Workspace, adapter: ImportAdapter, progress: Progress, expected?: string) {
  const sha256 = await digest(file, progress)
  if (expected && expected !== sha256)
    throw new Error('文件校验失败，请重新下载')
  const parts = Math.min(128, Math.max(1, Math.ceil(file.size / 2097152)))
  const sinks = new Map<string, Sink>()
  async function create(name: string) {
    const sink = await workspace.create(name)
    sinks.set(name, sink)
    return sink
  }
  function close(name: string) {
    const sink = sinks.get(name)!
    sinks.delete(name)
    sink.close()
  }
  try {
    const buffers: { sink: Sink, bytes: Uint8Array<ArrayBuffer>, used: number }[] = []
    for (let i = 0; i < parts; i++)
      buffers.push({ sink: await create(String(i)), bytes: new Uint8Array(65536), used: 0 })

    const encoder = new TextEncoder()
    const parser = adapter.create((key, row) => {
      const target = buffers[hashKey(key) % parts]
      const text = `${JSON.stringify(row)}\n`
      if (text.length * 3 + target.used > target.bytes.length) {
        if (target.used)
          target.sink.write(target.bytes.subarray(0, target.used))
        target.used = 0
        if (text.length * 3 > target.bytes.length) {
          target.sink.write(encoder.encode(text))
          return
        }
      }
      target.used += encoder.encodeInto(text, target.bytes.subarray(target.used)).written
    })
    await readLines(file, adapter.codec, adapter.maxExpandedBytes, parser.consume, progress)
    parser.finish()
    for (const [i, buffer] of buffers.entries()) {
      if (buffer.used)
        buffer.sink.write(buffer.bytes.subarray(0, buffer.used))
      close(String(i))
    }
    buffers.length = 0
    const writer = snapshotWriter(await create('data'))
    let sample = ''
    for (let i = 0; i < parts; i++) {
      progress('建立索引', i, parts)
      const part = await workspace.read(String(i))
      if (part.size > 48 * 1024 * 1024)
        throw new Error('单个数据分区过大')
      const contents = await part.text()
      for (const [key, row] of parser.join(parseRows(contents))) {
        sample ||= key
        await writer.add(key, row)
      }
      await workspace.remove(String(i))
    }
    const stats = await writer.finish(await create('index'))
    close('data')
    close('index')
    const reader = await openSnapshot(await workspace.read('index'), await workspace.read('data'))
    if (!(await reader.lookupMany([sample]))[0].length)
      throw new Error('索引读回校验失败')
    return { ...stats, sha256 }
  }
  finally {
    for (const sink of sinks.values())
      sink.close()
  }
}

function* parseRows(contents: string) {
  for (const row of contents.split('\n')) {
    if (row)
      yield JSON.parse(row) as unknown
  }
}
