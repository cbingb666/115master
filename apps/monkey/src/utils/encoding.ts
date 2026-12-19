import { createSubtitleDecoder } from '@115master/player-features'
import { loadESM } from './loadESM'

export const { convertToUtf8Blob, decodeSubtitleText } = createSubtitleDecoder({
  loadModule: loadESM,
})
