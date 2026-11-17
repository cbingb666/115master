import avPlayerSource from '@cbingb666/libmedia?raw'

export const AVPLAYER_VERSION = '1.3.3'

let moduleUrl: string | undefined

/** 主线程与解码 Worker 使用同一份内嵌内核。 */
export function getAvPlayerModuleUrl() {
  moduleUrl ??= URL.createObjectURL(new Blob([avPlayerSource], { type: 'text/javascript' }))
  return moduleUrl
}
