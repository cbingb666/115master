import type { Progress } from './streams.ts'

export interface Release {
  version: string
  bytes: number
  sha256: string
  url: string
}
export type FetchSegment = (url: string, start: number, end: number, signal: AbortSignal) => Promise<Response>

export async function download(release: Release, dir: FileSystemDirectoryHandle, fetchSegment: FetchSegment, signal: AbortSignal, progress: Progress) {
  const chunks: File[] = []
  const step = 8 * 1024 * 1024
  for (let start = 0; start < release.bytes; start += step) {
    signal.throwIfAborted()
    const end = Math.min(start + step, release.bytes) - 1
    const handle = await dir.getFileHandle(String(start), { create: true })
    let file = await handle.getFile()
    if (file.size !== end - start + 1) {
      const response = await fetchSegment(release.url, start, end, signal)
      if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${start}-${end}/${release.bytes}`
        || (response.headers.get('Content-Encoding') ?? 'identity') !== 'identity') {
        throw new Error(`分段下载失败（HTTP ${response.status}），可改用本地导入`)
      }
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength !== end - start + 1)
        throw new Error('下载分段不完整')
      signal.throwIfAborted()
      const writer = await handle.createWritable()
      try {
        await writer.write(bytes)
        await writer.close()
      }
      catch (error) {
        await writer.abort().catch(() => {})
        throw error
      }
      file = await handle.getFile()
    }
    chunks.push(file)
    progress('下载', end + 1, release.bytes)
  }
  // The caller verifies the full release digest, including any resumed chunks.
  return new File(chunks, release.version)
}
