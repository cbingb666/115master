import { loadVideoSources } from '@/pages/video/data/useVideoSource'

const SOURCE_TTL_MS = 60_000
const SOURCE_CACHE_SIZE = 12

const catalogs = new Map<string, { sources: Awaited<ReturnType<typeof loadVideoSources>>, expiresAt: number }>()

export async function getVideoPreviewSources(pickCode: string, signal: AbortSignal) {
  const cached = catalogs.get(pickCode)
  if (cached && cached.expiresAt > Date.now())
    return cached.sources

  const sources = await loadVideoSources(pickCode, signal)
  if (!sources.list.length)
    return sources

  catalogs.delete(pickCode)
  catalogs.set(pickCode, { sources, expiresAt: Date.now() + SOURCE_TTL_MS })
  for (const key of catalogs.keys()) {
    if (catalogs.size <= SOURCE_CACHE_SIZE)
      break
    catalogs.delete(key)
  }
  return sources
}

export function forgetVideoPreviewSources(pickCode: string) {
  catalogs.delete(pickCode)
}
