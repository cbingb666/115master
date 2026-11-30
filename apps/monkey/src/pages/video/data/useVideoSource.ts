import type { VideoSource } from '@115master/player-session'
import { Api } from '@115master/drive115'

import { VIDEO_SOURCE_EXTENSION } from '@115master/player-session'
import { formatError } from '@115master/ui'
import { file } from '@115master/utils'
import { tryOnScopeDispose } from '@vueuse/core'
import { ref, shallowRef } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { appLogger } from '@/utils/logger'
import { setVideoCookie } from '..'

/** 日志 */
const logger = appLogger.sub('useDataVideoSources')

export async function loadVideoSources(pickCode: string, signal: AbortSignal) {
  const [download, m3u8List] = await Promise.allSettled([
    drive115.video.getFileDownloadUrl(pickCode, signal),
    drive115.video.getM3u8(pickCode, signal),
  ])
  signal.throwIfAborted()

  const list: VideoSource[] = []
  const failures: unknown[] = []
  if (download.status === 'fulfilled') {
    try {
      if (!download.value.url.url)
        throw new Error('原画地址为空')
      if (download.value.url.auth_cookie) {
        await setVideoCookie({
          name: download.value.url.auth_cookie.name,
          value: download.value.url.auth_cookie.value,
          path: '/',
          domain: '.115cdn.net',
          secure: true,
          expirationDate: Number(download.value.url.auth_cookie.expire),
          sameSite: 'no_restriction',
        }, signal)
      }
      signal.throwIfAborted()

      const extension = file.getFileExtensionByUrl(download.value.url.url)
        ?? VIDEO_SOURCE_EXTENSION.unknown
      list.push({
        name: 'Ultra',
        url: download.value.url.url,
        type: 'auto',
        extension,
        quality: 99999,
        displayQuality: 'Ultra',
      })
    }
    catch (cause) {
      signal.throwIfAborted()
      failures.push(cause)
      logger.error('原画地址不可用')
    }
  }
  else {
    failures.push(download.reason)
    logger.error('获取下载地址失败')
  }

  if (m3u8List.status === 'fulfilled') {
    list.push(
      ...m3u8List.value.filter(item => item.url).map(item => ({
        name: `${item.quality}P`,
        url: item.url,
        type: 'hls' as const,
        extension: VIDEO_SOURCE_EXTENSION.m3u8,
        quality: item.quality,
        displayQuality:
          Api.VideoApi.CONSTANT.QUALITY_NUM_MAP[item.quality as keyof typeof Api.VideoApi.CONSTANT.QUALITY_NUM_MAP],
      })),
    )
  }
  else {
    failures.push(m3u8List.reason)
    logger.error('m3u8 获取失败')
  }
  const error = list.length ? undefined : new Error(['未能获取可用的视频地址', ...failures.map(formatError).filter(Boolean)].join('\n'))
  return { list, error }
}

/** 视频源 */
export function useDataVideoSources() {
  const list = ref<VideoSource[]>([])
  const error = shallowRef<Error>()
  let controller: AbortController | undefined

  const clear = () => {
    controller?.abort()
    error.value = undefined
    list.value = []
  }
  tryOnScopeDispose(clear)

  const fetch = async (pickCode: string) => {
    clear()
    const current = new AbortController()
    controller = current
    try {
      const catalog = await loadVideoSources(pickCode, current.signal)
      if (!current.signal.aborted) {
        list.value = catalog.list
        error.value = catalog.error
      }
    }
    catch (cause) {
      if (!current.signal.aborted)
        throw cause
    }
  }

  function useCatalog(sources: VideoSource[]) {
    clear()
    list.value = sources
  }

  return { list, error, fetch, clear, useCatalog }
}
