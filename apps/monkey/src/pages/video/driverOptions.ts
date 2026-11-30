import type { DriverOptions } from '@115master/player-ui'
import { loadESM } from '@/utils/loadESM'

export const videoDriverOptions = {
  loadModule: loadESM,
  requestCredentials: 'include',
  libmediaBaseUrl: import.meta.env.VITE_LIBMEDIA_BASE_URL,
  wasmBaseUrl: import.meta.env.VITE_MEDIA_WASM_BASE_URL,
} satisfies DriverOptions
