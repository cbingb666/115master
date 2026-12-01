import type { AvcConfig, AvcFrame } from './avc.js'
import { AvcStream } from './avc.js'
import { TransportStream } from './transport.js'

export type { AvcConfig, AvcFrame }

interface VideoCallbacks {
  onFrame: (frame: AvcFrame) => void
  onConfig: (config: AvcConfig) => void
  onDone: () => void
}

/** MPEG-TS 视频取帧入口，输出 WebCodecs 使用的 Annex B 数据。 */
export class TsVideoDemux {
  private transport?: TransportStream
  private readonly streams = new Map<number, AvcStream>()

  constructor(private readonly callbacks: VideoCallbacks) {
    this.transport = new TransportStream({
      videoOnly: true,
      deferBoundedPes: true,
      onRemoveTrack: pid => this.streams.delete(pid),
      onPes: (pid, _type, pts, dts, payload) => {
        let stream = this.streams.get(pid)
        if (!stream) {
          stream = new AvcStream(callbacks)
          this.streams.set(pid, stream)
        }
        stream.push(payload, pts, dts)
      },
    })
  }

  /** A transferred network block may be compacted in place and referenced by subsequent frames. */
  push(bytes: Uint8Array, done = false, takeOwnership = false) {
    const transport = this.transport
    if (!transport)
      throw new Error('TS video demuxer has been destroyed')
    transport.push(bytes, takeOwnership)
    if (done) {
      transport.flush()
      for (const stream of this.streams.values())
        stream.flush()
      this.callbacks.onDone()
    }
  }

  destroy() {
    this.transport = undefined
    this.streams.clear()
  }
}
