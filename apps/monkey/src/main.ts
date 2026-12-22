import { captureNatives } from './magnet/natives'
import { is115AppRoute, is115Site, isOffsiteMagnetDocument } from './magnet/origin'

export function bootstrapEntry(): void {
  if (is115Site(location)) {
    if (is115AppRoute(location))
      void import('./bootstrap115')
    return
  }

  if (!isOffsiteMagnetDocument(location))
    return

  captureNatives()
  void import('./magnet/entry').then(m => m.bootstrapOffsiteMagnet()).catch((error) => {
    console.warn('[115Master] 站外磁力入口启动失败，已静默降级', error)
  })
}

bootstrapEntry()
