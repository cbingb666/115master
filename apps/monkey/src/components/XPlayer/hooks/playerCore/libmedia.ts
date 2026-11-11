import type AVPlayer from '@libmedia/avplayer'
import type { AVPlayerOptions } from '@libmedia/avplayer'
import avPlayerSource from 'libmedia/avplayer?raw'
import realAudioDecoder from 'libmedia/decode/ra-simd.wasm?url&inline'
import realVideoDecoder from 'libmedia/decode/rv-simd.wasm?url&inline'
import windowsAudioDecoder from 'libmedia/decode/wma-simd.wasm?url&inline'
import windowsVideoDecoder from 'libmedia/decode/wmv-simd.wasm?url&inline'

export const AVPLAYER_VERSION = '1.3.1'

/** 本地内核支持显式资源元数据；旧 npm 1.3.1 的类型尚未包含此扩展。 */
export interface WasmDecoderSource {
  source: ArrayBuffer
  metadata: { variant: 'simd' }
}

export type LocalAVPlayerOptions = Omit<AVPlayerOptions, 'getWasm'> & {
  getWasm?: (...args: Parameters<NonNullable<AVPlayerOptions['getWasm']>>) => ReturnType<NonNullable<AVPlayerOptions['getWasm']>> | WasmDecoderSource
}

export type LocalAVPlayerModule = Omit<typeof import('@libmedia/avplayer'), 'default'> & {
  default: new (options: LocalAVPlayerOptions) => AVPlayer
}

let moduleUrl: string | undefined
const localDecoders = {
  ra: realAudioDecoder,
  rv: realVideoDecoder,
  wma: windowsAudioDecoder,
  wmv: windowsVideoDecoder,
}
const decoderSources: Partial<Record<keyof typeof localDecoders, WasmDecoderSource>> = {}

/** 主线程与解码 Worker 使用同一份本地内核。 */
export function getAvPlayerModuleUrl() {
  moduleUrl ??= URL.createObjectURL(new Blob([avPlayerSource], { type: 'text/javascript' }))
  return moduleUrl
}

/** 直接提供 WASM 字节，避免依赖远程解码器或页面对 data: 请求的许可。 */
export function getLocalDecoder(type: keyof typeof localDecoders): WasmDecoderSource {
  decoderSources[type] ??= {
    source: Uint8Array.from(
      atob(localDecoders[type].split(',')[1]),
      char => char.charCodeAt(0),
    ).buffer,
    // 上述四个内嵌资源均为明确导入的 *-simd.wasm，不按运行环境推测变体。
    metadata: { variant: 'simd' },
  }
  return decoderSources[type]
}
