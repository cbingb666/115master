import { createSubtitleDecoder } from '@115master/player-features'
import { loadSubtitleDetector } from './subtitleDetector'

export const { convertToUtf8Blob, decodeSubtitleText } = createSubtitleDecoder({
  loadDetector: loadSubtitleDetector,
})
