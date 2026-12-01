import type { AVCFrame } from '@115master/demuxer'
import type { AvcConfig, TsVideoDemux } from '@115master/demuxer/video'
import { appLogger } from '@/utils/logger'

export type TsDemuxerModule = Pick<typeof import('@115master/demuxer/video'), 'TsVideoDemux'>
export function loadTsDemuxer(): Promise<TsDemuxerModule> {
  return import('@115master/demuxer/video')
}

export interface AvcFrameData {
  avcFrame: Pick<AVCFrame, 'pts' | 'duration' | 'keyframe'>
  rawData: Uint8Array
}

interface DemuxerTsOptions {
  onAvcFrameData: (data: AvcFrameData) => void
  onConfig: (config: AvcConfig) => void
  onDone: () => void
}

let logger: ReturnType<typeof appLogger.sub> | undefined

function reportFrameError(message: string, error: unknown) {
  logger ??= appLogger.sub('DemuxerTsNew')
  logger.error(message, error)
}

export class DemuxerTsNew {
  private demux?: TsVideoDemux

  constructor(options: DemuxerTsOptions, { TsVideoDemux }: TsDemuxerModule) {
    let skipFrame = false
    this.demux = new TsVideoDemux({
      onFrame: (frame) => {
        if (skipFrame) {
          skipFrame = false
          return
        }
        try {
          options.onAvcFrameData({ avcFrame: frame, rawData: frame.rawData })
        }
        catch (error) {
          reportFrameError('发送视频帧时出错', error)
        }
      },
      onConfig: (config) => {
        if (skipFrame)
          return
        try {
          options.onConfig(config)
        }
        catch (error) {
          skipFrame = true
          reportFrameError('处理视频帧配置时出错', error)
        }
      },
      onDone: options.onDone,
    })
  }

  push(bytes: ArrayBuffer, options?: { done: boolean, takeOwnership?: boolean }) {
    if (!this.demux)
      throw new Error('解复用器未初始化')
    this.demux.push(new Uint8Array(bytes), options?.done, options?.takeOwnership)
  }

  destroy() {
    this.demux?.destroy()
    this.demux = undefined
  }
}
