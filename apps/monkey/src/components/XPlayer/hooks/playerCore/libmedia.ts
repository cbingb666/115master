import manifest from '@/../package.json'
import { CDN_BASE_URL } from '@/constants'
import { loadESM } from '@/utils/loadESM'

const packageName = '@cbingb666/libmedia'
const version = manifest.dependencies[packageName]
const baseUrl = import.meta.env.VITE_LIBMEDIA_BASE_URL || `${CDN_BASE_URL}/npm/${packageName}@${version}`

export const AVPLAYER_WASM_BASE_URL = import.meta.env.VITE_MEDIA_WASM_BASE_URL || `${baseUrl}/wasm`

type AvPlayerModule = Pick<typeof import('@libmedia/avplayer'), 'default' | 'Events'>
let modulePromise: Promise<AvPlayerModule> | undefined

export function loadAvPlayerModule() {
  modulePromise ??= importAvPlayer().catch((error: unknown) => {
    modulePromise = undefined
    throw error
  })
  return modulePromise
}

async function importAvPlayer(): Promise<AvPlayerModule> {
  const response = await fetch(`${baseUrl}/avplayer.js`, { credentials: 'omit' })
  if (!response.ok)
    throw new Error(`加载 ${packageName} 模块失败（HTTP ${response.status}）`)

  /** 内核通过 import.meta.url 启动 Worker，成功导入后保留这个地址。 */
  const moduleUrl = URL.createObjectURL(new Blob([await response.text()], { type: 'text/javascript' }))
  try {
    return await loadESM<AvPlayerModule>({ pkgName: packageName, moduleUrl })
  }
  catch (error) {
    URL.revokeObjectURL(moduleUrl)
    throw error
  }
}
