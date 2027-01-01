const buckets = 16384
const headerSize = (buckets + 1) * 4
const maxBlock = 512 * 1024

/** Hashes narrow the search. Only a complete key comparison can yield a match. */
export function hashKey(key: string) {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  return hash >>> 0
}

export interface Sink {
  write: (bytes: Uint8Array<ArrayBuffer>) => void
  close: () => void
}

export function snapshotWriter(data: Sink) {
  const pages: Uint32Array[] = []
  const counts = new Uint32Array(buckets + 1)
  const hashes = new Set<number>()
  let bytes = 0
  let entries = 0
  let records = 0
  let block = ''
  async function flush() {
    if (!block)
      return
    const stream = new Blob([block]).stream().pipeThrough(new CompressionStream('gzip'))
    const packed = new Uint8Array(await new Response(stream).arrayBuffer())
    if (bytes + packed.length >= 2 ** 32 || entries + hashes.size > 4000000)
      throw new Error('索引或快照过大')
    data.write(packed)
    for (const hash of hashes) {
      const offset = entries++ % 8192
      if (!offset)
        pages.push(new Uint32Array(8192 * 3))
      const page = pages[pages.length - 1]
      page[offset * 3] = hash
      page[offset * 3 + 1] = bytes
      page[offset * 3 + 2] = packed.length
      counts[(hash % buckets) + 1]++
    }
    bytes += packed.length
    block = ''
    hashes.clear()
  }
  async function add(key: string, value: unknown) {
    const line = JSON.stringify([key, value])
    if (!key || key.length > 256 || line.length > 65536)
      throw new Error('索引键或记录过长')
    if (block.length + line.length > 65536)
      await flush()
    block += `${line}\n`
    hashes.add(hashKey(key))
    records++
  }
  async function finish(index: Sink) {
    await flush()
    if (!entries)
      throw new Error('未找到可用记录')
    for (let i = 1; i <= buckets; i++)
      counts[i] += counts[i - 1]
    index.write(new Uint8Array(counts.buffer))
    const sorted = new Uint32Array(entries * 3)
    for (let i = 0; i < entries; i++) {
      const page = pages[Math.floor(i / 8192)]
      const pos = (i % 8192) * 3
      const dest = counts[page[pos] % buckets]++ * 3
      sorted[dest] = page[pos]
      sorted[dest + 1] = page[pos + 1]
      sorted[dest + 2] = page[pos + 2]
    }
    index.write(new Uint8Array(sorted.buffer))
    return { records, bytes: bytes + headerSize + sorted.byteLength }
  }
  return { add, finish }
}

async function unpack(file: Blob) {
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done)
      break
    size += value.length
    if (size > maxBlock) {
      await reader.cancel()
      throw new Error('异常数据块')
    }
    text += decoder.decode(value, { stream: true })
  }
  return (text + decoder.decode()).trimEnd().split('\n').map(line => JSON.parse(line) as [string, unknown])
}

export async function openSnapshot(index: Blob, data: Blob) {
  const counts = new Uint32Array(await index.slice(0, headerSize).arrayBuffer())
  if (counts.length !== buckets + 1 || counts[0] || headerSize + counts[buckets] * 12 !== index.size)
    throw new Error('无效的索引')
  const cache = new Map<number, ReturnType<typeof unpack>>()
  async function lookupMany(keys: readonly string[]) {
    const rows = new Map<string, unknown[]>()
    const groups = new Map<number, Set<number>>()
    for (const key of keys) {
      rows.set(key, [])
      const hash = hashKey(key)
      const bucket = hash % buckets
      if (!groups.has(bucket))
        groups.set(bucket, new Set())
      groups.get(bucket)!.add(hash)
    }
    const blocks = new Map<number, number>()
    for (const [bucket, hashes] of groups) {
      const start = counts[bucket]
      const end = counts[bucket + 1]
      if (start > end || end - start > 4096 || end > counts[buckets])
        throw new Error('索引页异常')
      const page = new Uint32Array(await index.slice(headerSize + start * 12, headerSize + end * 12).arrayBuffer())
      for (let i = 0; i < page.length; i += 3) {
        if (hashes.has(page[i]))
          blocks.set(page[i + 1], page[i + 2])
      }
    }
    for (const [offset, length] of blocks) {
      if (!length || length > maxBlock || offset + length > data.size)
        throw new Error('无效的记录地址')
      const pending = cache.get(offset) ?? unpack(data.slice(offset, offset + length))
      cache.delete(offset)
      cache.set(offset, pending)
      if (cache.size > 16)
        cache.delete(cache.keys().next().value!)
      for (const [key, value] of await pending)
        rows.get(key)?.push(value)
    }
    return keys.map(key => rows.get(key)!)
  }
  return { lookupMany }
}
