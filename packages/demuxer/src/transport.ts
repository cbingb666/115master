const PACKET_SIZE = 188
const HEADER_SIZE = 4
const PAYLOAD_SIZE = PACKET_SIZE - HEADER_SIZE
const SYNC_BYTE = 0x47
const NULL_PID = 0x1FFF
const AVC_STREAM_TYPE = 0x1B
const TS_ERROR = 2
const PES_PAGE_SIZE = 8192
const MAX_PES_BYTES = 32 * 1024 * 1024
const MIN_OWNED_INPUT_SIZE = 4096
const MAX_PSI_SECTION_SIZE = 1024
const MAX_PRE_PMT_PACKETS = 8192
const EMPTY = new Uint8Array(0)
const NO_TRACKS: ReadonlyMap<number, number> = new Map()

interface TransportOptions {
  onPes: (pid: number, streamType: number, pts: number, dts: number, data: Uint8Array) => void
  videoOnly?: boolean
  deferBoundedPes?: boolean
  preservePesOrder?: boolean
  manualPes?: true
  onError?: (code: number) => void
  onTrack?: (pid: number, streamType: number) => void
  onRemoveTrack?: (pid: number) => void
  onPacket?: (bytes: Uint8Array, offset: number, acceptPayload: boolean) => void
}

function readTimestamp(bytes: Uint8Array, offset: number, prefix: number): number {
  if ((bytes[offset] & 0xF1) !== prefix || (bytes[offset + 2] & bytes[offset + 4] & 1) === 0)
    return -1
  return (bytes[offset] & 0x0E) * 0x20000000
    + (bytes[offset + 1] << 22)
    + ((bytes[offset + 2] & 0xFE) << 14)
    + (bytes[offset + 3] << 7)
    + (bytes[offset + 4] >> 1)
}

type PesData = Parameters<TransportOptions['onPes']>

interface PesEntry {
  next?: PesEntry
  data?: PesData | null
}

class PesOrder {
  private head?: PesEntry
  private tail?: PesEntry

  constructor(private readonly emit: TransportOptions['onPes']) {}

  begin(): PesEntry {
    const entry: PesEntry = {}
    if (this.tail)
      this.tail.next = entry
    else
      this.head = entry
    this.tail = entry
    return entry
  }

  finish(entry: PesEntry, data: PesData | null): void {
    entry.data = data
    while (this.head && this.head.data !== undefined) {
      const { next, data } = this.head
      this.head = next
      if (!next)
        this.tail = undefined
      if (data)
        this.emit(...data)
    }
  }

  clear(): void {
    this.head = undefined
    this.tail = undefined
  }
}

class PesAssembler {
  continuity = -1
  private buffer: Uint8Array = EMPTY
  private offset = 0
  private size = 0
  private limit = 0
  private previousSize = 0
  private entry?: PesEntry

  constructor(
    private readonly pid: number,
    readonly streamType: number,
    private readonly emit: TransportOptions['onPes'],
    private readonly reportError: () => void,
    private readonly deferBoundedPes: boolean,
    private readonly order?: PesOrder,
  ) {}

  get acceptsRun(): boolean {
    return this.limit === Infinity && this.size !== 0
  }

  discard(): void {
    this.size = 0
    const entry = this.entry
    this.entry = undefined
    if (entry)
      this.order?.finish(entry, null)
  }

  interrupt(): void {
    if (this.size === this.limit)
      this.flush()
    else
      this.discard()
  }

  flushIfComplete(): void {
    if (this.size !== 0 && this.size === this.limit)
      this.flush()
  }

  push(bytes: Uint8Array, offset: number, end: number, unitStart: boolean, owned = false): void {
    if (unitStart) {
      this.flush()
      this.limit = 0
      if (end - offset >= 6 && !this.readPrefix(bytes, offset))
        return
      this.entry = this.order?.begin()
      if (owned) {
        this.buffer = bytes
        this.offset = offset
      }
    }
    else if (this.size === 0 || this.size === this.limit) {
      return
    }

    const count = Math.min(end - offset, (this.limit || Infinity) - this.size)
    const size = this.size + count
    if (this.discardOversize(size))
      return
    if (this.offset + size > this.buffer.length)
      this.grow(size)
    const destination = this.offset + this.size
    if (this.buffer === bytes) {
      if (destination !== offset)
        bytes.copyWithin(destination, offset, offset + count)
    }
    else {
      this.buffer.set(new Uint8Array(bytes.buffer, bytes.byteOffset + offset, count), destination)
    }
    this.size = size
    if (this.limit === 0 && size >= 6) {
      if (!this.readPrefix(this.buffer, this.offset)) {
        this.discard()
        return
      }
      this.size = Math.min(size, this.limit)
    }
    if (this.size === this.limit && !this.deferBoundedPes)
      this.flush()
  }

  pushRun(bytes: Uint8Array, offset: number, end: number): void {
    const packets = (end - offset + HEADER_SIZE) / PACKET_SIZE
    if (this.discardOversize(this.size + packets * PAYLOAD_SIZE))
      return
    if (this.buffer === bytes) {
      let destination = this.offset + this.size
      for (; offset < end; offset += PACKET_SIZE) {
        bytes.copyWithin(destination, offset, offset + PAYLOAD_SIZE)
        destination += PAYLOAD_SIZE
      }
      this.size = destination - this.offset
      return
    }

    const spanSize = end - offset
    if (this.offset + this.size + spanSize > this.buffer.length)
      this.grow(this.size + spanSize)
    const buffer = this.buffer
    const start = this.offset + this.size
    const spanEnd = start + spanSize
    // Copy the contiguous TS span once, then remove each intervening 4-byte packet header in place.
    buffer.set(new Uint8Array(bytes.buffer, bytes.byteOffset + offset, spanSize), start)
    let writeOffset = start + PAYLOAD_SIZE
    for (let readOffset = start + PACKET_SIZE; readOffset < spanEnd; readOffset += PACKET_SIZE) {
      buffer.copyWithin(writeOffset, readOffset, readOffset + PAYLOAD_SIZE)
      writeOffset += PAYLOAD_SIZE
    }
    this.size = writeOffset - this.offset
  }

  flush(): void {
    const { buffer, offset, size, limit, entry } = this
    this.size = 0
    this.entry = undefined
    if (size === 0)
      return
    if (limit === 0 || (limit !== Infinity && size !== limit)) {
      this.reject(entry)
      return
    }
    if (limit === Infinity)
      this.previousSize = size

    const end = offset + size
    // Future PES writes begin after every published view, even when they reuse this buffer.
    this.offset = end
    switch (buffer[offset + 3]) {
      case 0xBE: // Padding stream
        if (entry)
          this.order?.finish(entry, null)
        return
      case 0xBC: // Program stream map
      case 0xBF: // Private stream 2
      case 0xF0: // ECM stream
      case 0xF1: // EMM stream
      case 0xF2: // DSM-CC stream
      case 0xF8: // ITU-T H.222.1 type E
      case 0xFF: // Program stream directory
        this.send(entry, 0, 0, buffer.subarray(offset + 6, end))
        return
    }

    if (size < 9 || (buffer[offset + 6] & 0xC0) !== 0x80) {
      this.reject(entry)
      return
    }

    const flags = buffer[offset + 7] >> 6
    const headerDataLength = buffer[offset + 8]
    const payloadOffset = offset + 9 + headerDataLength
    if (payloadOffset > end || flags === 1 || (flags === 2 && headerDataLength < 5) || (flags === 3 && headerDataLength < 10)) {
      this.reject(entry)
      return
    }
    const pts = flags === 0 ? 0 : readTimestamp(buffer, offset + 9, flags === 2 ? 0x21 : 0x31)
    const dts = flags === 3 ? readTimestamp(buffer, offset + 14, 0x11) : pts
    if (pts < 0 || dts < 0) {
      this.reject(entry)
      return
    }
    this.send(entry, pts, dts, buffer.subarray(payloadOffset, end))
  }

  private discardOversize(size: number): boolean {
    if (size <= MAX_PES_BYTES)
      return false
    this.discard()
    this.buffer = EMPTY
    this.offset = 0
    this.reportError()
    return true
  }

  private readPrefix(bytes: Uint8Array, offset: number): boolean {
    if (bytes[offset] !== 0 || bytes[offset + 1] !== 0 || bytes[offset + 2] !== 1 || bytes[offset + 3] < 0xBC) {
      this.reportError()
      return false
    }
    const length = (bytes[offset + 4] << 8) | bytes[offset + 5]
    this.limit = length === 0 ? Infinity : 6 + length
    return true
  }

  private grow(size: number): void {
    const capacity = this.limit && this.limit !== Infinity
      ? Math.max(PES_PAGE_SIZE, this.limit)
      : Math.max(PES_PAGE_SIZE, size, this.previousSize, Math.min(MAX_PES_BYTES, this.size * 2))
    const buffer = new Uint8Array(capacity)
    if (this.size !== 0)
      buffer.set(this.buffer.subarray(this.offset, this.offset + this.size))
    this.buffer = buffer
    this.offset = 0
  }

  private reject(entry?: PesEntry): void {
    if (entry)
      this.order?.finish(entry, null)
    this.reportError()
  }

  private send(entry: PesEntry | undefined, pts: number, dts: number, data: Uint8Array): void {
    if (entry)
      this.order?.finish(entry, [this.pid, this.streamType, pts, dts, data])
    else
      this.emit(this.pid, this.streamType, pts, dts, data)
  }
}

class PsiSection {
  continuity = -1
  private buffer?: Uint8Array
  private size = 0
  private limit = 0

  constructor(
    private readonly onSection: (bytes: Uint8Array, start: number, end: number) => void,
    private readonly reportError: () => void,
  ) {}

  discard(): void {
    this.size = 0
    this.limit = 0
  }

  interrupt(): void {
    this.discard()
  }

  push(bytes: Uint8Array, offset: number, end: number, unitStart: boolean): void {
    if (!unitStart) {
      if (this.size !== 0)
        this.readSection(bytes, offset, end)
      return
    }

    const sectionStart = offset + 1 + bytes[offset]
    if (sectionStart >= end) {
      this.discard()
      this.reportError()
      return
    }
    if (this.size !== 0) {
      this.readSection(bytes, offset + 1, sectionStart)
      if (this.size !== 0) {
        this.discard()
        this.reportError()
      }
    }
    offset = sectionStart
    while (offset < end && bytes[offset] !== 0xFF)
      offset = this.readSection(bytes, offset, end)
  }

  private readSection(bytes: Uint8Array, offset: number, end: number): number {
    if (this.size === 0 && offset + 3 <= end) {
      const length = ((bytes[offset + 1] & 0x0F) << 8) | bytes[offset + 2]
      const size = length + 3
      if (length < 9 || size > MAX_PSI_SECTION_SIZE) {
        this.reportError()
        return end
      }
      const sectionEnd = offset + size
      if (sectionEnd <= end) {
        this.onSection(bytes, offset, sectionEnd)
        return sectionEnd
      }
      this.limit = size
    }

    const buffer = this.buffer ??= new Uint8Array(MAX_PSI_SECTION_SIZE)
    if (this.limit === 0) {
      const headerEnd = Math.min(end, offset + 3 - this.size)
      buffer.set(bytes.subarray(offset, headerEnd), this.size)
      this.size += headerEnd - offset
      offset = headerEnd
      if (this.size < 3)
        return end
      const length = ((buffer[1] & 0x0F) << 8) | buffer[2]
      if (length < 9 || length + 3 > buffer.length) {
        this.discard()
        this.reportError()
        return end
      }
      this.limit = length + 3
    }

    const sectionEnd = Math.min(end, offset + this.limit - this.size)
    buffer.set(bytes.subarray(offset, sectionEnd), this.size)
    this.size += sectionEnd - offset
    if (this.size === this.limit) {
      const size = this.size
      this.discard()
      this.onSection(buffer, 0, size)
    }
    return sectionEnd
  }
}

class PrePmtPackets {
  private readonly pids = new Set<number>()
  private bytes = EMPTY
  private size = 0

  forget(pid: number): void {
    this.pids.delete(pid)
  }

  record(bytes: Uint8Array, offset: number, pid: number, unitStart: boolean): void {
    const end = offset + PACKET_SIZE
    if (unitStart) {
      this.pids.add(pid)
    }
    else if (!this.pids.has(pid)) {
      return
    }

    if (this.size === MAX_PRE_PMT_PACKETS * PACKET_SIZE) {
      this.take()
      if (!unitStart)
        return
      this.pids.add(pid)
    }
    if (this.size + PACKET_SIZE > this.bytes.length) {
      const next = new Uint8Array(Math.max(16 * PACKET_SIZE, this.bytes.length * 2))
      next.set(this.bytes)
      this.bytes = next
    }
    this.bytes.set(bytes.subarray(offset, end), this.size)
    this.size += PACKET_SIZE
  }

  take(): Uint8Array {
    const bytes = this.bytes.subarray(0, this.size)
    this.bytes = EMPTY
    this.size = 0
    this.pids.clear()
    return bytes
  }
}

export class TransportStream {
  private readonly reportError: () => void
  private readonly pat: PsiSection
  private readonly pmt: PsiSection
  private readonly order?: PesOrder
  private readonly streams: (PesAssembler | undefined)[] = []
  private tracks = NO_TRACKS
  private program = -1
  private pmtPid = -1
  private patEdition = -1
  private patSection = -1
  private tracksReady = false
  private prePmt?: PrePmtPackets
  private onlyVideoPid = -1
  private previousManualPes?: PesAssembler
  private tail = EMPTY
  private tailSize = 0
  private synchronized = true

  constructor(private readonly options: TransportOptions) {
    this.reportError = () => options.onError?.(TS_ERROR)
    this.pat = new PsiSection((bytes, start, end) => this.readPat(bytes, start, end), this.reportError)
    this.pmt = new PsiSection((bytes, start, end) => this.readPmt(bytes, start, end), this.reportError)
    if (options.preservePesOrder)
      this.order = new PesOrder(options.onPes)
  }

  get currentProgramPID(): number {
    return this.pmtPid
  }

  get hasPendingPacket(): boolean {
    return this.tailSize !== 0
  }

  /** A caller transferring ownership must stop using the input after this call. */
  push(input: Uint8Array, takeOwnership = false): void {
    const owned = takeOwnership && this.options.videoOnly === true && !this.options.onPacket
      && input.length >= MIN_OWNED_INPUT_SIZE && input.buffer instanceof ArrayBuffer
    let bytes = input
    let offset = 0
    if (this.tailSize !== 0) {
      offset = Math.min(bytes.length, PACKET_SIZE - this.tailSize)
      this.tail.set(bytes.subarray(0, offset), this.tailSize)
      this.tailSize += offset
      if (this.tailSize < PACKET_SIZE)
        return
      this.tailSize = 0
      if (this.synchronized && this.tail[0] === SYNC_BYTE) {
        this.readPacket(this.tail, 0)
      }
      else {
        // Rejoin only after a sync error, so the scanner also sees candidates across the chunk boundary.
        bytes = new Uint8Array(PACKET_SIZE + input.length - offset)
        bytes.set(this.tail)
        bytes.set(input.subarray(offset), PACKET_SIZE)
        offset = 0
      }
    }

    const last = bytes.length - PACKET_SIZE
    while (offset <= last) {
      if (bytes[offset] !== SYNC_BYTE || !this.synchronized) {
        if (this.synchronized) {
          this.synchronized = false
          this.clearFragments(true)
          this.reportError()
        }
        offset = this.findSync(bytes, offset)
        if (offset > last)
          break
        this.synchronized = true
      }
      offset = this.readPacket(bytes, offset, last, false, owned)
    }
    this.tailSize = bytes.length - offset
    if (this.tailSize !== 0) {
      if (this.tail.length === 0)
        this.tail = new Uint8Array(PACKET_SIZE)
      this.tail.set(bytes.subarray(offset))
    }
  }

  pushPesPayload(pid: number, unitStart: boolean, payload: Uint8Array, packet?: Uint8Array): void {
    const stream = this.streams[pid]
    if (payload.length === 0)
      return
    if (!stream) {
      if (packet && !this.tracksReady && pid >= 0x10 && pid !== NULL_PID && pid !== this.pmtPid && (unitStart || this.prePmt))
        this.recordBeforePmt(packet, 0, packet.length - payload.length, pid, unitStart)
      return
    }
    if (unitStart && this.previousManualPes !== stream) {
      this.previousManualPes?.flushIfComplete()
      this.previousManualPes = stream
    }
    stream.push(payload, 0, payload.length, unitStart)
  }

  pushPsiPayload(pid: number, payload: Uint8Array, unitStart: boolean): void {
    const section = pid === 0 ? this.pat : pid === this.pmtPid ? this.pmt : undefined
    if (payload.length !== 0)
      section?.push(payload, 0, payload.length, unitStart)
  }

  flush(): void {
    if (this.tailSize !== 0) {
      this.tailSize = 0
      this.reportError()
    }
    this.flushPes()
    this.clearFragments()
    this.synchronized = true
  }

  flushPes(): void {
    this.prePmt = undefined
    this.previousManualPes = undefined
    for (const pid of this.tracks.keys())
      this.streams[pid]?.flush()
  }

  resetPes(): void {
    this.prePmt = undefined
    this.order?.clear()
    this.clearPesFragments()
  }

  resetInput(): void {
    this.clearPsiFragments()
    this.tailSize = 0
    this.synchronized = true
  }

  reset(keepTables = false): void {
    this.resetInput()
    this.resetPes()
    if (!keepTables) {
      this.replaceTracks(NO_TRACKS)
      this.program = -1
      this.pmtPid = -1
      this.patEdition = -1
      this.patSection = -1
      this.tracksReady = false
    }
  }

  private findSync(bytes: Uint8Array, offset: number): number {
    const last = bytes.length - PACKET_SIZE
    while (offset <= last) {
      const candidate = bytes.indexOf(SYNC_BYTE, offset)
      if (candidate < 0)
        return bytes.length
      if (candidate > last)
        return candidate
      if ((bytes[candidate + 3] & 0x30) !== 0 && (candidate === last || bytes[candidate + PACKET_SIZE] === SYNC_BYTE))
        return candidate
      offset = candidate + 1
    }
    return offset
  }

  private readPacket(bytes: Uint8Array, offset: number, last = offset, replay = false, owned = false): number {
    const end = offset + PACKET_SIZE
    const header = bytes[offset + 1]
    const pid = ((header & 0x1F) << 8) | bytes[offset + 2]
    const sink = pid === 0 ? this.pat : pid === this.pmtPid ? this.pmt : this.streams[pid]
    const onPacket = replay ? undefined : this.options.onPacket
    const mayPrecedePmt = !sink && !this.tracksReady && pid >= 0x10 && pid !== NULL_PID
    if (!sink && !onPacket && !mayPrecedePmt)
      return end

    const flags = bytes[offset + 3]
    const adaptationControl = flags & 0x30
    if ((header & 0x80) !== 0 || adaptationControl === 0 || (flags & 0xC0) !== 0) {
      if (sink) {
        sink.interrupt()
        sink.continuity = -1
      }
      this.reportError()
      return end
    }

    let start = offset + HEADER_SIZE
    if ((adaptationControl & 0x20) !== 0) {
      const adaptationLength = bytes[start]
      const adaptationEnd = start + 1 + adaptationLength
      if (adaptationEnd > end || (adaptationControl === 0x20 ? adaptationEnd !== end : adaptationEnd === end)) {
        if (sink) {
          sink.interrupt()
          sink.continuity = -1
        }
        this.reportError()
        return end
      }
      if (sink && adaptationLength !== 0 && (bytes[start + 1] & 0x80) !== 0) {
        const counter = flags & 0x0F
        const expected = (sink.continuity + (adaptationControl === 0x30 ? 1 : 0)) & 0x0F
        if (sink.continuity !== -1 && expected !== counter) {
          sink.interrupt()
          sink.continuity = -1
        }
      }
      start = adaptationEnd
    }
    const hasPayload = (adaptationControl & 0x10) !== 0
    const unitStart = hasPayload && (header & 0x40) !== 0
    if (!sink || !hasPayload) {
      if (!this.options.manualPes && mayPrecedePmt && hasPayload && (unitStart || this.prePmt))
        this.recordBeforePmt(bytes, offset, start, pid, unitStart)
      onPacket?.(bytes, offset, !!this.options.manualPes && mayPrecedePmt && hasPayload)
      return end
    }

    const counter = flags & 0x0F
    if (counter === sink.continuity) {
      onPacket?.(bytes, offset, false)
      return end
    }
    if (sink.continuity !== -1 && counter !== ((sink.continuity + 1) & 0x0F)) {
      sink.interrupt()
      this.reportError()
      if (!unitStart) {
        sink.continuity = counter
        onPacket?.(bytes, offset, false)
        return end
      }
    }
    sink.continuity = counter
    if (replay && this.options.manualPes && sink instanceof PesAssembler) {
      this.pushPesPayload(pid, unitStart, bytes.subarray(start, end))
      return end
    }
    const manualPes = !replay && this.options.manualPes
    if (onPacket || manualPes) {
      if (sink instanceof PsiSection) {
        sink.push(bytes, start, end, unitStart)
        onPacket?.(bytes, offset, false)
        return end
      }
      onPacket?.(bytes, offset, true)
      if (manualPes)
        return end
    }

    if (!unitStart && !onPacket && adaptationControl === 0x10 && end <= last && sink instanceof PesAssembler && sink.acceptsRun) {
      const pidLow = bytes[offset + 2]
      let runEnd = end
      let nextCounter = (counter + 1) & 0x0F
      while (
        runEnd <= last
        && bytes[runEnd] === SYNC_BYTE
        && bytes[runEnd + 1] === header
        && bytes[runEnd + 2] === pidLow
        && bytes[runEnd + 3] === (0x10 | nextCounter)
      ) {
        runEnd += PACKET_SIZE
        nextCounter = (nextCounter + 1) & 0x0F
      }
      if (runEnd > end) {
        sink.continuity = (nextCounter - 1) & 0x0F
        sink.pushRun(bytes, start, runEnd)
        return runEnd
      }
    }
    if (owned && unitStart && pid === this.onlyVideoPid && sink instanceof PesAssembler)
      sink.push(bytes, start, end, unitStart, true)
    else
      sink.push(bytes, start, end, unitStart)
    return end
  }

  private recordBeforePmt(bytes: Uint8Array, offset: number, payload: number, pid: number, unitStart: boolean): void {
    const end = offset + PACKET_SIZE
    if (unitStart && (
      bytes[payload] !== 0
      || (payload + 1 < end && bytes[payload + 1] !== 0)
      || (payload + 2 < end && bytes[payload + 2] !== 1)
      || (payload + 3 < end && bytes[payload + 3] < 0xBC)
    )) {
      this.prePmt?.forget(pid)
      return
    }
    this.prePmt ??= new PrePmtPackets()
    this.prePmt.record(bytes, offset, pid, unitStart)
  }

  private clearFragments(preserveComplete = false): void {
    this.clearPsiFragments()
    this.clearPesFragments(preserveComplete)
  }

  private clearPsiFragments(): void {
    this.pat.discard()
    this.pat.continuity = -1
    this.pmt.discard()
    this.pmt.continuity = -1
    this.prePmt = undefined
  }

  private clearPesFragments(preserveComplete = false): void {
    this.previousManualPes = undefined
    for (const pid of this.tracks.keys()) {
      const stream = this.streams[pid]
      if (stream) {
        if (preserveComplete)
          stream.interrupt()
        else
          stream.discard()
        stream.continuity = -1
      }
    }
  }

  private readPat(bytes: Uint8Array, start: number, sectionEnd: number): void {
    if (bytes[start] !== 0 || (bytes[start + 1] & 0x80) === 0 || (bytes[start + 5] & 1) === 0)
      return
    const end = sectionEnd - 4
    if ((end - start - 8) % 4 !== 0) {
      this.reportError()
      return
    }
    const edition = (bytes[start + 3] << 13) | (bytes[start + 4] << 5) | ((bytes[start + 5] >> 1) & 0x1F)
    const section = bytes[start + 6]
    if (edition === this.patEdition && section > this.patSection)
      return

    // HLS has a single program. Select the first non-network entry when a PAT has more.
    for (let i = start + 8; i < end; i += 4) {
      const program = (bytes[i] << 8) | bytes[i + 1]
      if (program === 0)
        continue
      const pid = ((bytes[i + 2] & 0x1F) << 8) | bytes[i + 3]
      if (pid === 0 || pid === NULL_PID) {
        this.reportError()
        return
      }
      this.patEdition = edition
      this.patSection = section
      if (program !== this.program || pid !== this.pmtPid) {
        this.program = program
        this.pmtPid = pid
        this.pmt.discard()
        this.pmt.continuity = -1
        this.tracksReady = false
        this.replaceTracks(NO_TRACKS)
      }
      return
    }
  }

  private readPmt(bytes: Uint8Array, start: number, sectionEnd: number): void {
    if (bytes[start] !== 2 || (bytes[start + 1] & 0x80) === 0 || (bytes[start + 5] & 1) === 0 || ((bytes[start + 3] << 8) | bytes[start + 4]) !== this.program)
      return
    if (sectionEnd - start < 16) {
      this.reportError()
      return
    }
    const tracks = new Map<number, number>()
    let offset = start + 12 + (((bytes[start + 10] & 0x0F) << 8) | bytes[start + 11])
    const end = sectionEnd - 4
    while (offset + 5 <= end) {
      const pid = ((bytes[offset + 1] & 0x1F) << 8) | bytes[offset + 2]
      if (pid !== 0 && pid !== this.pmtPid && pid !== NULL_PID)
        tracks.set(pid, bytes[offset])
      offset += 5 + (((bytes[offset + 3] & 0x0F) << 8) | bytes[offset + 4])
    }
    if (offset !== end) {
      this.reportError()
      return
    }
    this.replaceTracks(tracks)
    this.tracksReady = true
    if (this.prePmt) {
      const pending = this.prePmt.take()
      this.prePmt = undefined
      const last = pending.length - PACKET_SIZE
      for (let offset = 0; offset <= last;) {
        const pid = ((pending[offset + 1] & 0x1F) << 8) | pending[offset + 2]
        offset = this.streams[pid] ? this.readPacket(pending, offset, last, true) : offset + PACKET_SIZE
      }
    }
  }

  private replaceTracks(tracks: ReadonlyMap<number, number>): void {
    const previous = this.tracks
    this.tracks = tracks
    for (const [pid, streamType] of previous) {
      if (tracks.get(pid) !== streamType) {
        this.streams[pid]?.interrupt()
        this.streams[pid] = undefined
        this.options.onRemoveTrack?.(pid)
      }
    }
    for (const [pid, streamType] of tracks) {
      if (previous.get(pid) === streamType)
        continue
      this.streams[pid] = !this.options.videoOnly || streamType === AVC_STREAM_TYPE
        ? new PesAssembler(pid, streamType, this.options.onPes, this.reportError, this.options.deferBoundedPes ?? false, this.order)
        : undefined
      this.options.onTrack?.(pid, streamType)
    }
    if (this.options.videoOnly) {
      let onlyVideoPid = -1
      for (const pid of tracks.keys()) {
        if (this.streams[pid]) {
          if (onlyVideoPid !== -1) {
            onlyVideoPid = -1
            break
          }
          onlyVideoPid = pid
        }
      }
      this.onlyVideoPid = onlyVideoPid
    }
  }
}
