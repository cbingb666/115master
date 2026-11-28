export interface CdnModuleSource {
  readonly pkgName: string
  readonly moduleUrl: string
}

interface CdnModuleOptions<T> {
  readonly source: CdnModuleSource
  readonly local?: () => Promise<T>
  readonly remote?: (source: CdnModuleSource) => Promise<T>
}

function importCdnModule<T>({ moduleUrl }: CdnModuleSource): Promise<T> {
  return import(/* @vite-ignore */ moduleUrl)
}

function withRetryFragment(source: CdnModuleSource, retryCount: number): CdnModuleSource {
  if (retryCount === 0)
    return source

  const url = new URL(source.moduleUrl)
  url.hash += `${url.hash ? '&' : ''}115master-retry=${retryCount}`
  return { ...source, moduleUrl: url.href }
}

export function createCdnModuleLoader<T>({
  source,
  local,
  remote = importCdnModule,
}: CdnModuleOptions<T>): () => Promise<T> {
  let modulePromise: Promise<T> | undefined
  let retryCount = 0

  return function loadModule(): Promise<T> {
    if (modulePromise)
      return modulePromise

    const request = local ? local() : remote(withRetryFragment(source, retryCount))
    modulePromise = request.catch((error: unknown) => {
      modulePromise = undefined
      retryCount++
      throw error
    })
    return modulePromise
  }
}
