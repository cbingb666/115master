import type { PlayerDriverEnvironment } from './environment.js'
import { PlayerCoreType } from '@115master/player-session'
import Hls from 'hls.js'
import { effectScope } from 'vue'
import MP4Plugin from 'xgplayer-mp4'
import { useAvPlayerCore } from './useAvPlayerCore.js'
import { useHlsPlayerCore } from './useHlsPlayerCore.js'
import { useMp4PlayerCore } from './useMp4PlayerCore.js'
import { useNativePlayerCore } from './useNativePlayerCore.js'

export { getAvPlayerRuntimeItems } from './avPlayerRuntimeInfo.js'
export type { PlayerDriverEnvironment } from './environment.js'
export { loadAvPlayerModule } from './libmedia.js'

export function supportsHls(): boolean {
  return Hls.isSupported()
}

export function supportsMp4(): boolean {
  return MP4Plugin.MP4.isSupported()
}

export function supportsNativeHls(): boolean {
  if (typeof document === 'undefined')
    return false
  const video = document.createElement('video')
  return Boolean(video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL'))
}

type NativeBackedDriver = ReturnType<typeof useNativePlayerCore>
  | ReturnType<typeof useHlsPlayerCore>
  | ReturnType<typeof useMp4PlayerCore>

function exposeMediaDriver<T extends NativeBackedDriver>({
  renderElementRef: _renderElement,
  on: _on,
  off: _off,
  offListeners: _offListeners,
  stopMonitoring: _stopMonitoring,
  loadWithPromise: _loadWithPromise,
  startLoading: _startLoading,
  cancelPendingLoad: _cancelPendingLoad,
  ...adapter
}: T) {
  return adapter
}

export type PlayerDriver
  = ReturnType<typeof exposeMediaDriver<ReturnType<typeof useNativePlayerCore>>>
    | ReturnType<typeof exposeMediaDriver<ReturnType<typeof useHlsPlayerCore>>>
    | ReturnType<typeof exposeMediaDriver<ReturnType<typeof useMp4PlayerCore>>>
    | ReturnType<typeof useAvPlayerCore>

export function createPlayerDriver(
  type: PlayerCoreType,
  environment: PlayerDriverEnvironment,
  options?: { reducedMp4Buffer?: boolean, preview?: boolean },
): PlayerDriver {
  const scope = effectScope(true)
  function create(): PlayerDriver {
    switch (type) {
      case PlayerCoreType.Native:
        return exposeMediaDriver(useNativePlayerCore(environment))
      case PlayerCoreType.Hls:
        return exposeMediaDriver(useHlsPlayerCore(environment, options?.preview))
      case PlayerCoreType.Mp4:
        return exposeMediaDriver(useMp4PlayerCore(environment, options?.reducedMp4Buffer, options?.preview))
      case PlayerCoreType.AvPlayer:
        return useAvPlayerCore(options?.preview
          ? {
              ...environment,
              avPlayerConfig: { ...environment.avPlayerConfig, preLoadTime: 8 },
            }
          : environment)
    }
  }

  try {
    const driver = scope.run(create)!
    let destroyPromise: Promise<void> | undefined
    return {
      ...driver,
      destroy() {
        destroyPromise ??= (async () => {
          try {
            await driver.destroy()
          }
          finally {
            scope.stop()
          }
        })()
        return destroyPromise
      },
    }
  }
  catch (error) {
    scope.stop()
    throw error
  }
}
