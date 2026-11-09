import { unsafeWindow } from '$'
import pkg from '@/../package.json'
import { CDN_BASE_URL } from '@/constants'

/**
 * 动态加载 ESM 模块
 * @param params 参数
 * @param params.pkgName 包名
 * @param params.version 版本
 * @param params.path 路径
 * @param params.varName 变量名
 * @param params.moduleUrl 可选的 ESM 资源地址
 * @returns 包含默认导出与具名导出的 ESM 模块命名空间
 */
export async function loadESM<T>({
  pkgName,
  version,
  path,
  varName,
  moduleUrl,
}: {
  pkgName: string
  version?: string
  path: string
  varName: string
  /** 已准备的 ESM 资源；省略时按包名从 CDN 加载。 */
  moduleUrl?: string
}): Promise<T> {
  if (!version) {
    if (pkgName in pkg.dependencies) {
      version = pkg.dependencies[pkgName as keyof typeof pkg.dependencies]
    }
    else {
      version = 'latest'
    }
  }
  /** 创建一个动态导入的脚本 */
  const importScript = `
      import * as ${varName} from ${JSON.stringify(moduleUrl ?? `${CDN_BASE_URL}/npm/${pkgName}@${version}/${path}`)};
      window.${varName} = ${varName};
  `

  /** 创建一个带有 type="module" 的脚本元素 */
  const blob = new Blob([importScript], { type: 'text/javascript' })
  const scriptURL = URL.createObjectURL(blob)

  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.type = 'module'
    script.src = scriptURL

    script.onload = () => {
      /** 等待模块加载完成 */
      const checkModule = () => {
        // @ts-expect-error 动态变量
        const unsafeWindowVar = unsafeWindow[varName]
        if (unsafeWindowVar) {
          resolve(unsafeWindowVar)
          URL.revokeObjectURL(scriptURL)
        }
        else {
          setTimeout(checkModule, 50)
        }
      }
      checkModule()
    }

    script.onerror = (err) => {
      URL.revokeObjectURL(scriptURL)
      reject(new Error(`加载 ${pkgName} 模块失败: ${err}`))
    }

    document.head.appendChild(script)
  })
}
