import type { analyse as Analyse } from 'chardet'
import { createSubtitleDecoder } from '@115master/player-features'
import { npmCdnModule } from '@/constants/cdn'
import { createCdnModuleLoader } from './cdn'
import { loadESM } from './loadESM'

const loadDetector = createCdnModuleLoader<{ analyse: typeof Analyse }>({
  source: npmCdnModule('chardet', '+esm'),
  local: import.meta.env.PROD ? undefined : () => import('chardet'),
  remote: loadESM,
})

export const { convertToUtf8Blob, decodeSubtitleText } = createSubtitleDecoder({
  loadDetector: async () => (await loadDetector()).analyse,
})
