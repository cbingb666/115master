/** 单元测试的 userscript 宿主：设置保存在内存，外部操作必须由场景提供明确 fixture。 */
export { GM_addValueChangeListener, GM_getValue, GM_removeValueChangeListener, GM_setValue } from './gmValues'

export const GM_info = {
  script: {
    name: '115Master Unit Test',
    version: '0.0.0',
    author: 'Unit Test',
    description: 'Isolated test fixtures',
    homepage: '',
    supportURL: '',
  },
  userAgentData: { platform: 'Unit Test', brands: [] },
  scriptHandler: 'Unit Test',
  version: '0.0.0',
}

export const unsafeWindow = globalThis

function unsupported(action: string): never {
  throw new Error(`Unit Test userscript action requires an explicit fixture: ${action}`)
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
