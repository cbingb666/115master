import type { DriverEnvironment } from '@115master/player-session'
import type { AVPlayerOptions } from '@libmedia/avplayer'
import type { HlsConfig } from 'hls.js'

export interface PlayerDriverEnvironment extends DriverEnvironment {
  requestCredentials?: RequestCredentials
  hlsConfig?: Partial<HlsConfig>
  avPlayerConfig?: Partial<AVPlayerOptions>
  isDiagnosticsVisible?: () => boolean
  loadModule?: <T>(source: { pkgName: string, moduleUrl: string }) => Promise<T>
  libmediaBaseUrl?: string
  wasmBaseUrl?: string
}
