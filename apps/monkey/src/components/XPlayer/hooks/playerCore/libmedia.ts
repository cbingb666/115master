import avPlayerSource from 'libmedia/avplayer?raw'

export const AVPLAYER_VERSION = '1.3.1'

let moduleUrl: string | undefined

/** 单文件内核包含修复后的 AVI demuxer，主线程与解码 Worker 使用同一份代码。 */
export function getAvPlayerModuleUrl() {
  moduleUrl ??= URL.createObjectURL(new Blob([avPlayerSource], { type: 'text/javascript' }))
  return moduleUrl
}
