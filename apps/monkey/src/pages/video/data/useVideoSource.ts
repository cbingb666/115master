import type { VideoSource } from '@115master/player-session'
import { Api } from '@115master/drive115'
import { ORIGINAL_VIDEO_QUALITY, selectInitialVideoSource, VIDEO_SOURCE_EXTENSION } from '@115master/player-session'
import { formatError } from '@115master/ui'
import { file } from '@115master/utils'
import { tryOnScopeDispose } from '@vueuse/core'
import { ref, shallowRef, watch } from 'vue'
import { appLogger } from '@/utils/logger'
import { setVideoCookie } from '..'
import { hlsSourceRequests, originalSourceRequests } from './videoSourceRequests'

type SourceKind = 'original' | 'hls'
type SourceMode = 'playback' | 'preview'

interface SourceResult {
  list: VideoSource[]
  failure?: unknown
}

const logger = appLogger.sub('useDataVideoSources')

const originalHint: VideoSource = {
  name: '',
  url: '',
  type: 'auto',
  extension: VIDEO_SOURCE_EXTENSION.unknown,
  quality: ORIGINAL_VIDEO_QUALITY,
}
const sourceHints = [originalHint, ...Object.keys(Api.VideoApi.CONSTANT.QUALITY_NUM_MAP).map(quality => ({
  name: '',
  url: '',
  type: 'hls' as const,
  extension: VIDEO_SOURCE_EXTENSION.m3u8,
  quality: Number(quality),
}))]

export function preferredVideoSourceKind(quality: number): SourceKind {
  return selectInitialVideoSource(sourceHints, quality)?.type === 'hls' ? 'hls' : 'original'
}

export function prefetchVideoSource(pickCode: string, quality: number) {
  const sources = preferredVideoSourceKind(quality) === 'original' ? originalSourceRequests : hlsSourceRequests
  void sources.get(pickCode, 'prefetch').catch(() => {})
}

export function prepareVideoSourceOpen(pickCode: string, quality: number) {
  const sources = preferredVideoSourceKind(quality) === 'original' ? originalSourceRequests : hlsSourceRequests
  sources.prepareOpen(pickCode)
}

export function invalidateVideoSources(pickCode: string) {
  originalSourceRequests.invalidate(pickCode)
  hlsSourceRequests.invalidate(pickCode)
}

async function readSource(kind: SourceKind, pickCode: string, signal: AbortSignal, mode: SourceMode, options?: {
  takeOpen?: boolean
  expectedFileId?: string
}): Promise<SourceResult> {
  try {
    if (kind === 'hls') {
      const opening = options?.takeOpen ? hlsSourceRequests.takeOpen(pickCode) : undefined
      const list = await (opening ?? hlsSourceRequests.get(pickCode, mode, signal))
      signal.throwIfAborted()
      return { list: list.filter(item => item.url).map(item => ({
        name: item.quality ? `${item.quality}P` : item.name,
        url: item.url,
        type: 'hls',
        extension: VIDEO_SOURCE_EXTENSION.m3u8,
        quality: item.quality,
        displayQuality: Api.VideoApi.CONSTANT.QUALITY_NUM_MAP[item.quality as keyof typeof Api.VideoApi.CONSTANT.QUALITY_NUM_MAP] ?? item.name,
      })) }
    }

    const opening = options?.takeOpen ? originalSourceRequests.takeOpen(pickCode) : undefined
    const download = await (opening ?? originalSourceRequests.get(pickCode, mode, signal))
    signal.throwIfAborted()
    if (options?.expectedFileId && download.file_id !== undefined && download.file_id !== options.expectedFileId) {
      originalSourceRequests.invalidate(pickCode)
      throw new Error('原画文件与当前视频不符')
    }
    if (!download.url.url)
      throw new Error('原画地址为空')
    if (download.url.auth_cookie) {
      await setVideoCookie({
        name: download.url.auth_cookie.name,
        value: download.url.auth_cookie.value,
        expirationDate: Number(download.url.auth_cookie.expire),
      }, signal)
    }
    signal.throwIfAborted()
    return { list: [{
      name: 'Ultra',
      url: download.url.url,
      type: 'auto',
      extension: file.getFileExtensionByUrl(download.url.url) ?? VIDEO_SOURCE_EXTENSION.unknown,
      quality: ORIGINAL_VIDEO_QUALITY,
      displayQuality: 'Ultra',
    }] }
  }
  catch (cause) {
    if (!signal.aborted && mode === 'playback')
      logger.error(kind === 'original' ? '原画地址不可用' : 'm3u8 获取失败')
    return { list: [], failure: cause }
  }
}

function combineSources(original: SourceResult, hls: SourceResult) {
  const list = [...original.list, ...hls.list]
  const failures = [original.failure, hls.failure].filter(Boolean)
  const error = list.length ? undefined : new Error(['未能获取可用的视频地址', ...failures.map(formatError).filter(Boolean)].join('\n'))
  return { list, error }
}

export async function loadVideoSources(pickCode: string, signal: AbortSignal, mode: SourceMode, expectedFileId?: string) {
  const [original, hls] = await Promise.all([
    readSource('original', pickCode, signal, mode, { expectedFileId }),
    readSource('hls', pickCode, signal, mode),
  ])
  signal.throwIfAborted()
  return combineSources(original, hls)
}

export async function loadVideoThumbnailSources(pickCode: string, signal: AbortSignal) {
  return (await readSource('hls', pickCode, signal, 'preview')).list
}

function sourceDeadline(enabled: () => boolean, signal: AbortSignal) {
  const request = new AbortController()
  const expired = new Promise<SourceResult>((resolve) => {
    request.signal.addEventListener('abort', () => resolve({ list: [], failure: request.signal.reason }))
  })
  const stop = watch(enabled, (active, _, onCleanup) => {
    if (!active)
      return
    let ticks = 0
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden)
        ticks = 0
      else if (++ticks >= 15)
        request.abort(new Error('获取视频地址超时，请重试'))
    }, 1000)
    onCleanup(() => clearInterval(timer))
  }, { immediate: true, flush: 'sync' })
  function cancel() {
    request.abort()
    stop()
  }
  signal.addEventListener('abort', cancel, { once: true })
  return {
    signal: request.signal,
    expired,
    finish() {
      signal.removeEventListener('abort', cancel)
      stop()
    },
  }
}

export function useDataVideoSources(autoSwitch = () => false, onSwitch?: () => void) {
  const list = ref<VideoSource[]>([])
  const initialList = ref<VideoSource[]>([])
  const fallbackSources = shallowRef<Promise<VideoSource[]>>()
  const error = shallowRef<Error>()
  let controller: AbortController | undefined

  function clear() {
    controller?.abort()
    controller = undefined
    error.value = undefined
    list.value = []
    initialList.value = []
    fallbackSources.value = undefined
  }
  tryOnScopeDispose(clear)

  async function fetch(
    pickCode: string,
    quality = 0,
    onReady?: () => void,
    beforeOriginal?: (signal: AbortSignal) => Promise<void>,
    expectedFileId?: string,
  ) {
    clear()
    const current = new AbortController()
    controller = current
    const { signal } = current
    const deadline = sourceDeadline(autoSwitch, signal)

    async function publishInitial(sources: VideoSource[], fallback?: Promise<VideoSource[]>) {
      if (beforeOriginal && selectInitialVideoSource(sources, quality)?.type === 'auto') {
        try {
          await Promise.race([beforeOriginal(deadline.signal), deadline.expired])
        }
        catch {}
        if (signal.aborted)
          return
      }
      fallbackSources.value = fallback
      initialList.value = sources
      list.value = sources
      onReady?.()
    }

    try {
      const preferred = preferredVideoSourceKind(quality)
      const original = Promise.race([readSource('original', pickCode, deadline.signal, 'playback', { takeOpen: true, expectedFileId }), deadline.expired])
      const hls = Promise.race([readSource('hls', pickCode, deadline.signal, 'playback', { takeOpen: true }), deadline.expired])
      const first = await (preferred === 'original' ? original : hls)
      if (signal.aborted)
        return
      const firstCanStart = first.list.length > 0 && (preferred === 'original'
        || selectInitialVideoSource([originalHint, ...first.list], quality)?.type === 'hls')
      if (firstCanStart) {
        await publishInitial(first.list, (preferred === 'original' ? hls : original).then(result => result.list))
        if (signal.aborted)
          return
      }

      const [originalResult, hlsResult] = await Promise.all([original, hls])
      if (signal.aborted)
        return
      const catalog = combineSources(originalResult, hlsResult)
      if (!firstCanStart && catalog.list.length) {
        if (deadline.signal.aborted)
          onSwitch?.()
        await publishInitial(catalog.list)
        return
      }
      list.value = catalog.list
      error.value = catalog.error
    }
    finally {
      deadline.finish()
    }
  }

  function useCatalog(sources: VideoSource[]) {
    clear()
    initialList.value = sources
    list.value = sources
  }

  return { list, initialList, fallbackSources, error, fetch, clear, useCatalog }
}
