import type { DemuxOptions, PushOptions } from './events.js'
import { DemuxEvents, Events } from './events.js'
import { ProgramTracks, TSPacket } from './tracks.js'
import { TransportStream } from './transport.js'
import { ComplexStage, ElementaryStage, PesStage } from './ts-stages.js'

export class TSDemux extends DemuxEvents {
  psi_: ProgramTracks
  pesStream_: PesStage
  elementaryStream_: ElementaryStage
  complexStream_: ComplexStage
  private readonly transport: TransportStream

  constructor(private readonly options: DemuxOptions = {}) {
    super()
    const ignoredPackets = new WeakSet<TSPacket>()
    this.transport = new TransportStream({
      deferBoundedPes: true,
      manualPes: true,
      preservePesOrder: true,
      onTrack: (pid, type) => this.psi_.add(pid, type),
      onRemoveTrack: pid => this.psi_.remove(pid),
      onPes: (pid, stream_type, PTS, DTS, data_byte) => {
        this.pesStream_.emit('data', { pid, stream_type, pes: { PTS, DTS, data_byte } })
      },
      onPacket: (bytes, offset, acceptPayload) => {
        const packet = new TSPacket(bytes, offset)
        if (!packet.valid())
          return
        if (acceptPayload) {
          this.emit('data', packet)
          return
        }
        ignoredPackets.add(packet)
        try {
          this.emit('data', packet)
        }
        finally {
          ignoredPackets.delete(packet)
        }
      },
      onError: (code) => {
        this.debug(`invalid TS packet or payload (${code})`)
        this.emit(Events.ERROR, code)
      },
    })
    this.psi_ = new ProgramTracks(this.transport)
    this.pesStream_ = new PesStage(this.transport, ignoredPackets)
    this.elementaryStream_ = new ElementaryStage(
      this.psi_,
      options.decodeCodec === true,
      () => this.options.config?.stubTime,
      message => this.debug(message),
    )
    this.complexStream_ = new ComplexStage(this.psi_)
    this.pipe(this.pesStream_).pipe(this.elementaryStream_).pipe(this.complexStream_)
    this.endStream.on('data', data => this.emit(Events.DEMUX_DATA, data))
    this.endStream.on('done', data => this.emit(Events.DONE, data))
  }

  get endStream(): ElementaryStage | ComplexStage {
    return this.options.decodeCodec ? this.complexStream_ : this.elementaryStream_
  }

  push(buffer: ArrayBuffer | Uint8Array, config: PushOptions = {}) {
    this.options.config = config
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
    if (this.options.debug)
      this.debug(`hls demux received ${bytes.length} bytes${config.done ? ', chunk done' : ''}`)
    this.transport.push(bytes)
    if (config.done && !this.transport.hasPendingPacket)
      this.emit('done')
  }

  reset() {
    this.transport.resetInput()
    super.reset()
  }

  destroy() {
    this.unpipe()
    this.endStream.unpipe()
  }

  private debug(message: string) {
    if (this.options.debug)
      console.debug('>>>', message)
  }
}
