import type { CdnUrl } from './url.ts'

export interface CdnModuleSource {
  readonly pkgName: string
  readonly moduleUrl: string
}

export type CdnModuleLoaderFn = <T>(source: CdnModuleSource) => Promise<T>

export interface CdnModuleLoaderOptions<T> {
  readonly pkgName: string
  readonly moduleUrl: CdnUrl | (() => CdnUrl)
  readonly local?: () => Promise<T>
  readonly load?: (source: CdnModuleSource) => Promise<T>
}

export interface CdnBlobModuleLoaderOptions {
  readonly pkgName: string
  readonly integrity?: string
  readonly credentials?: RequestCredentials
  readonly resolveUrl: (baseUrl?: string) => CdnUrl
}

export interface CdnBlobModuleLoadCallOptions {
  readonly baseUrl?: string
  readonly loadModule?: CdnModuleLoaderFn
}

function importCdnModule<T>({ moduleUrl }: CdnModuleSource): Promise<T> {
  return import(/* @vite-ignore */ moduleUrl)
}

function withRetryFragment(source: CdnModuleSource, retryCount: number): CdnModuleSource {
  if (retryCount === 0)
    return source

  const hashIndex = source.moduleUrl.indexOf('#')
  const suffix = hashIndex === -1
    ? `#115master-retry=${retryCount}`
    : hashIndex === source.moduleUrl.length - 1
      ? `115master-retry=${retryCount}`
      : `&115master-retry=${retryCount}`

  return {
    ...source,
    moduleUrl: `${source.moduleUrl}${suffix}`,
  }
}

export function createCdnModuleLoader<T>({
  pkgName,
  moduleUrl,
  local,
  load = importCdnModule,
}: CdnModuleLoaderOptions<T>): () => Promise<T> {
  let modulePromise: Promise<T> | undefined
  let retryCount = 0

  return function loadModule(): Promise<T> {
    if (modulePromise)
      return modulePromise

    let request: Promise<T>
    try {
      request = local
        ? local()
        : load(withRetryFragment({
            pkgName,
            moduleUrl: typeof moduleUrl === 'function' ? moduleUrl() : moduleUrl,
          }, retryCount))
    }
    catch (error) {
      retryCount++
      return Promise.reject(error)
    }

    modulePromise = Promise.resolve(request).catch((error: unknown) => {
      modulePromise = undefined
      retryCount++
      throw error
    })
    return modulePromise
  }
}

export function createCdnBlobModuleLoader<T>({
  pkgName,
  integrity,
  credentials = 'omit',
  resolveUrl,
}: CdnBlobModuleLoaderOptions): (options?: CdnBlobModuleLoadCallOptions) => Promise<T> {
  const modulesByLoader = new WeakMap<CdnModuleLoaderFn, Map<string, Promise<T>>>()

  return function loadBlobModule(options?: CdnBlobModuleLoadCallOptions): Promise<T> {
    const loadModule = options?.loadModule ?? importCdnModule
    const sourceUrl = resolveUrl(options?.baseUrl)

    let modules = modulesByLoader.get(loadModule)
    if (!modules) {
      modules = new Map()
      modulesByLoader.set(loadModule, modules)
    }

    const cached = modules.get(sourceUrl)
    if (cached)
      return cached

    const fetchInit: RequestInit = integrity !== undefined
      ? { credentials, integrity }
      : { credentials }

    const pending = (async (): Promise<T> => {
      const response = await fetch(sourceUrl, fetchInit)
      if (!response.ok)
        throw new Error(`加载 ${pkgName} 模块失败（HTTP ${response.status}）`)

      /** 内核可能通过 import.meta.url 启动 Worker，成功导入后保留这个地址。 */
      const moduleUrl = URL.createObjectURL(new Blob([await response.text()], { type: 'text/javascript' }))
      try {
        return await loadModule<T>({ pkgName, moduleUrl })
      }
      catch (error) {
        URL.revokeObjectURL(moduleUrl)
        throw error
      }
    })()

    modules.set(sourceUrl, pending)
    void pending.catch(() => {
      if (modules.get(sourceUrl) === pending)
        modules.delete(sourceUrl)
    })

    return pending
  }
}
