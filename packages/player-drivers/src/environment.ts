import type { DriverEnvironment } from '@115master/player-session'
import type { CdnModuleLoaderFn } from '@115master/shared/cdn'
import type { AVPlayerLoadOptions, AVPlayerOptions } from '@libmedia/avplayer'
import type { HlsConfig } from 'hls.js'

export interface PlayerDriverEnvironment extends DriverEnvironment {
  requestCredentials?: RequestCredentials
  hlsConfig?: Partial<HlsConfig>
  avPlayerConfig?: Partial<AVPlayerOptions>
  avPlayerIoLoaderOptions?: AVPlayerLoadOptions['ioLoaderOptions']
  loadModule?: CdnModuleLoaderFn
  libmediaBaseUrl?: string
  wasmBaseUrl?: string
}
