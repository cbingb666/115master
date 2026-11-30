import { Api } from '@115master/drive115'
import Hls from 'hls.js'
import { drive115 } from '@/utils/drive115Instance'

const SOURCE_TTL_MS = 60_000
const SOURCE_CACHE_SIZE = 12
const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl'
const sources = new Map<string, { url: string, expiresAt: number }>()

export async function getVideoPreviewSource(pickCode: string, signal: AbortSignal) {
  const cached = sources.get(pickCode)
  if (cached && cached.expiresAt > Date.now())
    return cached.url

  const candidates = await drive115.video.getM3u8(pickCode, signal)
  signal.throwIfAborted()
  const source = candidates
    .filter(candidate => Number.isFinite(candidate.quality) && candidate.quality < Api.VideoApi.CONSTANT.QUALITY_CODE_MAP.YH)
    .sort((a, b) => a.quality - b.quality)[0]
  if (!source)
    return undefined

  sources.delete(pickCode)
  sources.set(pickCode, { url: source.url, expiresAt: Date.now() + SOURCE_TTL_MS })
  for (const key of sources.keys()) {
    if (sources.size <= SOURCE_CACHE_SIZE)
      break
    sources.delete(key)
  }
  return source.url
}

export function forgetVideoPreviewSource(pickCode: string) {
  sources.delete(pickCode)
}

export function supportsVideoPreview() {
  return Hls.isSupported() || Boolean(document.createElement('video').canPlayType(HLS_MIME_TYPE))
}

export function loadVideoPreview({ video, url, signal, onError }: {
  video: HTMLVideoElement
  url: string
  signal: AbortSignal
  onError: () => void
}) {
  let hls: Hls | undefined
  signal.addEventListener('abort', () => {
    video.pause()
    hls?.destroy()
    video.removeAttribute('src')
    video.load()
  }, { once: true })

  video.muted = true
  if (!Hls.isSupported()) {
    video.src = url
    return
  }

  hls = new Hls({
    maxBufferLength: 4,
    maxMaxBufferLength: 8,
    maxBufferSize: 2 * 1024 * 1024,
    backBufferLength: 0,
    lowLatencyMode: false,
  })
  hls.on(Hls.Events.ERROR, (_event, error) => {
    if (error.fatal)
      onError()
  })
  hls.loadSource(url)
  hls.attachMedia(video)
}
