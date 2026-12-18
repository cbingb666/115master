import type { CdnModuleSource } from '@115master/shared/cdn'
import { unsafeWindow } from '$'

export function loadESM<T>({ pkgName, moduleUrl }: CdnModuleSource): Promise<T> {
  const importScript = `
    const modulePromise = import(${JSON.stringify(moduleUrl)});
    modulePromise.catch(() => {});
    window[import.meta.url] = modulePromise;
  `
  const scriptUrl = URL.createObjectURL(new Blob([importScript], { type: 'text/javascript' }))
  const script = document.createElement('script')
  script.type = 'module'
  script.src = scriptUrl

  return new Promise<T>((resolve, reject) => {
    script.onload = () => {
      const modulePromise: Promise<T> | undefined = Reflect.get(unsafeWindow, scriptUrl)
      if (!modulePromise) {
        reject(new Error('页面未返回模块'))
        return
      }
      resolve(modulePromise)
    }
    script.onerror = reject
    document.head.appendChild(script)
  }).catch((cause: unknown) => {
    throw new Error(`加载 ${pkgName} 模块失败：${String(cause)}`)
  }).finally(() => {
    Reflect.deleteProperty(unsafeWindow, scriptUrl)
    URL.revokeObjectURL(scriptUrl)
    script.remove()
  })
}
