import type { DriverEnvironment } from '@115master/player-session'
import type { AVPlayerLoadOptions, AVPlayerOptions } from '@libmedia/avplayer'
import type { HlsConfig } from 'hls.js'

export interface PlayerDriverEnvironment extends DriverEnvironment {
  requestCredentials?: RequestCredentials
  hlsConfig?: Partial<HlsConfig>
  avPlayerConfig?: Partial<AVPlayerOptions>
  avPlayerIoLoaderOptions?: AVPlayerLoadOptions['ioLoaderOptions']
  loadModule?: <T>(source: { pkgName: string, moduleUrl: string }) => Promise<T>
  libmediaBaseUrl?: string
  wasmBaseUrl?: string
}
