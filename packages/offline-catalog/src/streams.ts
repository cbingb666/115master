import { sha256 } from '@noble/hashes/sha256'

export type Progress = (step: string, current: number, total: number) => void

export async function digest(file: Blob, progress: Progress) {
  const hash = sha256.create()
  const reader = file.stream().getReader()
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done)
      break
    hash.update(value)
    bytes += value.length
    progress('校验', bytes, file.size)
  }
  return Array.from(hash.digest(), n => n.toString(16).padStart(2, '0')).join('')
}

/** The final tail belongs to the next chunk, including incomplete UTF-8 sequences. */
export async function readLines(file: Blob, codec: 'none' | 'gzip', limit: number, consume: (line: string) => void, progress: Progress) {
  let received = 0
  const input = file.stream().pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(bytes, controller) {
      received += bytes.length
      progress('解析', received, file.size)
      controller.enqueue(bytes)
    },
  }))
  const reader = (codec === 'gzip' ? input.pipeThrough(new DecompressionStream('gzip')) : input).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let tail = ''
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done)
        break
      size += value.length
      if (size > limit)
        throw new Error('解压数据超出限制')
      const lines = (tail + decoder.decode(value, { stream: true })).split('\n')
      tail = lines.pop()!
      if (tail.length > 1024 * 1024)
        throw new Error('数据行超出限制')
      for (const line of lines)
        consume(line.endsWith('\r') ? line.slice(0, -1) : line)
    }
    tail += decoder.decode()
    if (tail)
      consume(tail)
  }
  finally {
    await reader.cancel().catch(() => {})
  }
}

export type CopyTables = Record<string, {
  columns: string[]
  accept: (values: string[]) => void
}>

/** Only parse declared COPY columns. Never evaluate database statements. */
export function copyReader(tables: CopyTables) {
  const remaining = new Set(Object.keys(tables))
  let inside = false
  let current: CopyTables[string] | undefined
  let positions: number[] = []
  let width = 0
  const escapes: Record<string, string> = { 't': '\t', 'r': '\r', 'n': '\n', '\\': '\\', 'b': '\b', 'f': '\f', 'v': '\v' }
  function decode(value: string) {
    if (!value.includes('\\'))
      return value
    return value === '\\N' ? '' : value.replace(/\\(.)/g, (_, key: string) => escapes[key] ?? key)
  }
  function consume(line: string) {
    if (!inside) {
      const header = line.match(/^COPY (?:public\.)?(\w+) \(([^)]+)\) FROM stdin;$/)
      if (!header)
        return
      inside = true
      const name = header[1]
      if (!Object.hasOwn(tables, name))
        return
      current = tables[name]
      const fields = header[2].split(/,\s*/)
      positions = current.columns.map(key => fields.indexOf(key))
      width = fields.length
      if (!remaining.delete(name) || positions.includes(-1) || new Set(fields).size !== width)
        throw new Error(`不兼容的数据表 ${name}`)
      return
    }
    if (line === '\\.') {
      inside = false
      current = undefined
      return
    }
    if (!current)
      return
    const fields = line.split('\t')
    if (fields.length !== width)
      throw new Error('数据列数异常')
    current.accept(positions.map(i => decode(fields[i])))
  }
  function finish() {
    if (inside || remaining.size)
      throw new Error('数据表缺失或不完整')
  }
  return { consume, finish }
}
