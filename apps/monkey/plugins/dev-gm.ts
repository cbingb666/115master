import type { Plugin } from 'vite'
import type { MonkeyWindow } from 'vite-plugin-monkey/dist/client'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const client = 'vite-plugin-monkey/dist/client'
const clientId = `\0${client}`
const require = createRequire(import.meta.url)

function findInstalledMonkeyWindow(document: object, name: string, namespace: string) {
  let match: MonkeyWindow | undefined
  for (const key of Object.getOwnPropertyNames(document)) {
    if (!/^__monkeyWindow-[\w-]{16}$/.test(key))
      continue

    const candidate = Object.getOwnPropertyDescriptor(document, key)?.value as MonkeyWindow | undefined
    const script = candidate?.GM_info?.script
    if (script?.namespace !== namespace || script.name !== name || typeof candidate?.GM_xmlhttpRequest !== 'function')
      continue
    if (match)
      return undefined
    match = candidate
  }
  return match
}

export function devGmClient(name: string, namespace: string): Plugin {
  return {
    name: '115master:dev-gm-client',
    apply: 'serve',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: [client] } }),
    /** 客户端依赖服务端生成的元数据摘要，使用虚拟模块让 Vite 重新验证缓存。 */
    resolveId: id => id === client ? clientId : undefined,
    load: id => id === clientId ? readFileSync(require.resolve(client), 'utf8') : undefined,
    transform(code, id) {
      if (id !== clientId)
        return

      const lookup = 'document[__MONKEY_WINDOW_KEY__]'
      return code.replace(lookup, `${lookup} ?? (${findInstalledMonkeyWindow})(document, ${JSON.stringify(`server:${name}`)}, ${JSON.stringify(namespace)})`)
    },
  }
}
