/** Storybook 的 userscript 宿主：设置保存在内存，外部操作必须由场景提供明确 fixture。 */
const settings = new Map<string, unknown>()

export function GM_getValue<T>(name: string, fallback?: T): T | undefined {
  return settings.has(name) ? settings.get(name) as T : fallback
}

export function GM_setValue(name: string, value: unknown) {
  settings.set(name, value)
}

export const GM_info = {
  script: {
    name: '115Master Storybook',
    version: '0.0.0',
    author: 'Storybook',
    description: 'Isolated component fixtures',
    homepage: '',
    supportURL: '',
  },
  userAgentData: { platform: 'Storybook', brands: [] },
  scriptHandler: 'Storybook',
  version: '0.0.0',
}

export const unsafeWindow = globalThis

function unsupported(action: string): never {
  throw new Error(`Storybook userscript action requires an explicit fixture: ${action}`)
}

export function GM_xmlhttpRequest(details: { url: string }): never {
  return unsupported(`request ${details.url}`)
}

export function GM_openInTab(url: string): never {
  return unsupported(`open tab ${url}`)
}

export function GM_notification(): never {
  return unsupported('notification')
}

export const GM_cookie = {
  list: () => unsupported('list cookies'),
  set: () => unsupported('set cookie'),
  delete: () => unsupported('delete cookie'),
}
