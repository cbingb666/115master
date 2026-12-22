import { isOffsiteMagnetDocument, readFrameDocumentContext } from './origin'
import { MagnetRuntime } from './runtime'

let activeRuntime: MagnetRuntime | undefined

export function bootstrapOffsiteMagnet(): MagnetRuntime | undefined {
  const frameContext = readFrameDocumentContext()
  if (!isOffsiteMagnetDocument(location, frameContext))
    return undefined

  if (activeRuntime)
    return activeRuntime

  try {
    const runtime = new MagnetRuntime({ frameContext })
    activeRuntime = runtime
    runtime.start()
    return runtime
  }
  catch (error) {
    console.warn('[115Master] 站外磁力检测初始化失败，已自动降级', error)
    return undefined
  }
}

export function resetOffsiteMagnetForTest(): void {
  activeRuntime?.destroy()
  activeRuntime = undefined
}
