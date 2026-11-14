import type { FetchIO } from './FetchIO'

/**
 * 分块读取器
 */
export class ChunkReader {
  static readonly DEFAULT_LIMIT = 188 * 1024 * 2
  private offset: number = 0
  private limit: number = 0
  private io: FetchIO
  private url: string
  private count: number = 0
  private stoped: boolean = false
  private doned: boolean = false

  constructor(
    url: string,
    io: FetchIO,
    offset: number,
    limit: number = ChunkReader.DEFAULT_LIMIT,
    private signal?: AbortSignal,
  ) {
    this.url = url
    this.io = io
    this.offset = offset
    this.limit = limit
  }

  get isStoped() {
    return this.stoped
  }

  get isDoned() {
    return this.doned
  }

  from(offset: number) {
    this.offset = offset
    return this
  }

  take(limit: number) {
    this.limit = limit
    return this
  }

  stop() {
    this.stoped = true
  }

  async _read(start: number, end?: number) {
    const res = await this.io.fetchBufferRange(this.url, start, end, this.signal)
    return res
  }

  async next(): Promise<ArrayBuffer | undefined> {
    if (this.doned) {
      throw new Error('chunk reader is done')
    }

    this.count++
    const start = this.offset
    const end = this.limit === 0 ? undefined : this.offset + this.limit - 1
    const res = await this._read(start, end)

    if (res.status === 416) {
      this.doned = true
      await res.body?.cancel()
      return undefined
    }
    if (!res.ok || (res.status === 200 && start !== 0)) {
      await res.body?.cancel()
      throw new Error(`视频分片读取失败（HTTP ${res.status}）`)
    }
    const bytes = await res.arrayBuffer()
    this.offset += bytes.byteLength
    const range = res.headers.get('content-range')?.match(/^bytes\s+\d+-\d+\/(\d+)$/i)
    const total = range?.[1] === undefined ? undefined : Number(range[1])
    this.doned = res.status === 200 || this.limit === 0
      || (total === undefined ? bytes.byteLength < this.limit : this.offset >= total)
    return bytes
  }
}
