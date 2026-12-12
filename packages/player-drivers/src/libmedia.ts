import type { PlayerDriverEnvironment } from './environment.js'
import manifest from '../package.json' with { type: 'json' }

export const libmediaPackage = '@cbingb666/libmedia'
export const libmediaVersion = manifest.dependencies[libmediaPackage]

// Pin the same avplayer.js bytes for the CDN and local mirrors.
export const avPlayerIntegrity = 'sha256-8y8LkwwUHTAQXt4KGdwTXkYmkJdweUDAfQ+BhKfeYts='

const defaultBaseUrl = `https://fastly.jsdelivr.net/npm/${libmediaPackage}@${libmediaVersion}`

type AvPlayerModule = Pick<typeof import('@libmedia/avplayer'), 'default' | 'Events'>
type LoadModule = NonNullable<PlayerDriverEnvironment['loadModule']>

const modulesByLoader = new WeakMap<LoadModule, Map<string, Promise<AvPlayerModule>>>()

function importModule<T>({ moduleUrl }: { moduleUrl: string }): Promise<T> {
  return import(/* @vite-ignore */ moduleUrl)
}

function getLibmediaBaseUrl(environment: Pick<PlayerDriverEnvironment, 'libmediaBaseUrl'>): string {
  return (environment.libmediaBaseUrl || defaultBaseUrl).replace(/\/$/, '')
}

export function getAvPlayerWasmBaseUrl(environment: Pick<PlayerDriverEnvironment, 'libmediaBaseUrl' | 'wasmBaseUrl'>): string {
  return (environment.wasmBaseUrl || `${getLibmediaBaseUrl(environment)}/wasm`).replace(/\/$/, '')
}

export function loadAvPlayerModule(environment: Pick<PlayerDriverEnvironment, 'libmediaBaseUrl' | 'loadModule'>) {
  const loadModule = environment.loadModule ?? importModule
  const baseUrl = getLibmediaBaseUrl(environment)
  let modules = modulesByLoader.get(loadModule)
  if (!modules) {
    modules = new Map()
    modulesByLoader.set(loadModule, modules)
  }
  const cached = modules.get(baseUrl)
  if (cached)
    return cached

  const pending = importAvPlayer(baseUrl, loadModule)
  modules.set(baseUrl, pending)
  void pending.catch(() => modules.delete(baseUrl))
  return pending
}

async function importAvPlayer(baseUrl: string, loadModule: LoadModule): Promise<AvPlayerModule> {
  const response = await fetch(`${baseUrl}/avplayer.js`, { credentials: 'omit', integrity: avPlayerIntegrity })
  if (!response.ok)
    throw new Error(`加载 ${libmediaPackage} 模块失败（HTTP ${response.status}）`)

  /** 内核通过 import.meta.url 启动 Worker，成功导入后保留这个地址。 */
  const moduleUrl = URL.createObjectURL(new Blob([await response.text()], { type: 'text/javascript' }))
  try {
    return await loadModule<AvPlayerModule>({ pkgName: libmediaPackage, moduleUrl })
  }
  catch (error) {
    URL.revokeObjectURL(moduleUrl)
    throw error
  }
}
