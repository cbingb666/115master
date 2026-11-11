import avPlayerSource from 'libmedia/avplayer?raw'
import realAudioDecoder from 'libmedia/decode/ra-simd.wasm?url&inline'
import realVideoDecoder from 'libmedia/decode/rv-simd.wasm?url&inline'
import windowsAudioDecoder from 'libmedia/decode/wma-simd.wasm?url&inline'
import windowsVideoDecoder from 'libmedia/decode/wmv-simd.wasm?url&inline'

export const AVPLAYER_VERSION = '1.3.1'

let moduleUrl: string | undefined
const localDecoders = {
  ra: realAudioDecoder,
  rv: realVideoDecoder,
  wma: windowsAudioDecoder,
  wmv: windowsVideoDecoder,
}
const decoderBuffers: Partial<Record<keyof typeof localDecoders, ArrayBuffer>> = {}

/** 主线程与解码 Worker 使用同一份本地内核。 */
export function getAvPlayerModuleUrl() {
  moduleUrl ??= URL.createObjectURL(new Blob([avPlayerSource], { type: 'text/javascript' }))
  return moduleUrl
}

/** 直接提供 WASM 字节，避免依赖远程解码器或页面对 data: 请求的许可。 */
export function getLocalDecoder(type: keyof typeof localDecoders): ArrayBuffer {
  decoderBuffers[type] ??= Uint8Array.from(
    atob(localDecoders[type].split(',')[1]),
    char => char.charCodeAt(0),
  ).buffer
  return decoderBuffers[type]
}
