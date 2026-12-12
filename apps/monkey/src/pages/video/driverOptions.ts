import type { DriverOptions } from '@115master/player-ui'
import { GM_info } from '$'
import { loadESM } from '@/utils/loadESM'
import { is115Browser } from '@/utils/platform'

export const videoDriverOptions = {
  loadModule: loadESM,
  requestCredentials: 'include',
  // CDN 不允许跨域读取时，避免默认重试 20 次才轮到原生播放。
  avPlayerIoLoaderOptions: GM_info?.scriptHandler === 'ScriptCat' && is115Browser ? { retryCount: 2 } : undefined,
  libmediaBaseUrl: import.meta.env.VITE_LIBMEDIA_BASE_URL,
  wasmBaseUrl: import.meta.env.VITE_MEDIA_WASM_BASE_URL,
} satisfies DriverOptions
