import type { CdnUrl } from './url.ts'

export interface CdnModuleSource {
  readonly pkgName: string
  readonly moduleUrl: string
  readonly frame?: HTMLIFrameElement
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
  readonly frame?: HTMLIFrameElement
  readonly baseUrl?: string
  readonly loadModule?: CdnModuleLoaderFn
}

export function importCdnModuleInWindow<T>({ pkgName, moduleUrl }: CdnModuleSource, target: Window): Promise<T> {
  const importScript = `
    const modulePromise = import(${JSON.stringify(moduleUrl)});
    modulePromise.catch(() => {});
    window[import.meta.url] = modulePromise;
  `
  const scriptUrl = URL.createObjectURL(new Blob([importScript], { type: 'text/javascript' }))
  const script = target.document.createElement('script')
  script.type = 'module'
  script.src = scriptUrl

  const closed = new AbortController()
  const abort = () => closed.abort()
  target.addEventListener('pagehide', abort, { once: true })
  return new Promise<T>((resolve, reject) => {
    closed.signal.onabort = () => reject(closed.signal.reason)
    script.onload = () => {
      const modulePromise: Promise<T> | undefined = Reflect.get(target, scriptUrl)
      if (!modulePromise) {
        reject(new Error('页面未返回模块'))
        return
      }
      void modulePromise.then(resolve, reject)
    }
    script.onerror = reject
    target.document.head.appendChild(script)
  }).catch((cause: unknown) => {
    throw new Error(`加载 ${pkgName} 模块失败：${String(cause)}`)
  }).finally(() => {
    target.removeEventListener('pagehide', abort)
    Reflect.deleteProperty(target, scriptUrl)
    URL.revokeObjectURL(scriptUrl)
    script.remove()
  })
}

function importCdnModule<T>(source: CdnModuleSource): Promise<T> {
  if (source.frame)
    return importCdnModuleInWindow(source, source.frame.contentWindow!)
  return import(/* @vite-ignore */ source.moduleUrl)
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

  const frameSources = new Map<string, Promise<string>>()

  async function fetchModuleUrl(sourceUrl: string) {
    const response = await fetch(sourceUrl, integrity === undefined ? { credentials } : { credentials, integrity })
    if (!response.ok)
      throw new Error(`加载 ${pkgName} 模块失败（HTTP ${response.status}）`)
    // 内核可能通过 import.meta.url 启动 Worker，成功导入后保留这个地址。
    return URL.createObjectURL(new Blob([await response.text()], { type: 'text/javascript' }))
  }

  return function loadBlobModule(options?: CdnBlobModuleLoadCallOptions): Promise<T> {
    const loadModule = options?.loadModule ?? importCdnModule
    const sourceUrl = resolveUrl(options?.baseUrl)

    const frame = options?.frame
    if (frame) {
      /** 只共享校验过的脚本，模块本身随所属窗口一起释放。 */
      let source = frameSources.get(sourceUrl)
      if (!source) {
        source = fetchModuleUrl(sourceUrl)
        frameSources.set(sourceUrl, source)
        void source.catch(() => frameSources.delete(sourceUrl))
      }
      return source.then((moduleUrl) => {
        if (!frame.isConnected || !frame.contentWindow)
          throw new DOMException('Frame closed', 'AbortError')
        return loadModule<T>({ pkgName, moduleUrl, frame })
      })
    }

    let modules = modulesByLoader.get(loadModule)
    if (!modules) {
      modules = new Map()
      modulesByLoader.set(loadModule, modules)
    }

    const cached = modules.get(sourceUrl)
    if (cached)
      return cached

    const pending = (async (): Promise<T> => {
      const moduleUrl = await fetchModuleUrl(sourceUrl)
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
