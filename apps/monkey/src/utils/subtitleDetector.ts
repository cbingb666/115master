import type { analyse as Analyse } from 'chardet'
import { npmCdnModule } from '@/constants/cdn'
import { createCdnModuleLoader } from './cdn'
import { loadESM } from './loadESM'

const loadDetector = createCdnModuleLoader<{ analyse: typeof Analyse }>({
  source: npmCdnModule('chardet', '+esm'),
  local: import.meta.env.PROD ? undefined : () => import('chardet'),
  remote: loadESM,
})

export async function loadSubtitleDetector(): Promise<typeof Analyse> {
  return (await loadDetector()).analyse
}
