import { ScraperError } from '@115master/movie-source'
import { githubCdnUrl } from '@115master/shared/cdn'
import { GMRequest } from '@/utils/request/gmRequest'
import manifest from './animeIndexManifest.json'

let fetchIndex: GMRequest | undefined

export const animeIndexes = manifest.map(({ source, version, file, bytes, sha256 }) => {
  if (source !== 'bangumi-data' && source !== 'anime-offline-database')
    throw new Error('Unknown anime index source')
  const url = githubCdnUrl({ owner: 'cbingb666', repo: '115master', ref: 'main', path: `third-party/anime-index/${file}` })
  return {
    source: source as 'bangumi-data' | 'anime-offline-database',
    version,
    async load(signal: AbortSignal): Promise<unknown> {
      fetchIndex ??= new GMRequest({ credentials: 'omit' })
      const response = await fetchIndex.get(url, {
        redirect: 'error',
        responseType: 'arraybuffer',
        maxResponseBytes: bytes,
        timeout: 15_000,
        signal,
      })
      if (!response.ok) {
        const header = response.headers.get('retry-after')
        const retryAt = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header ?? '')
        throw new ScraperError('network', `Anime index HTTP ${response.status}`, {
          httpStatus: response.status,
          ...(Number.isFinite(retryAt) ? { retryAt } : {}),
        })
      }
      const compressed = await response.arrayBuffer()
      if (compressed.byteLength !== bytes)
        throw new Error('Anime index size mismatch')
      const digest = await crypto.subtle.digest('SHA-256', compressed)
      const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      if (actual !== sha256)
        throw new Error('Anime index digest mismatch')
      signal.throwIfAborted()
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'), { signal })
      return new Response(stream).json()
    },
  }
})
