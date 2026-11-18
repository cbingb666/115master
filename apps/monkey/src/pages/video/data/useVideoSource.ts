import type { VideoSource } from '@/components/XPlayer'
import { Api } from '@115master/drive115'

import { file } from '@115master/utils'
import { tryOnScopeDispose } from '@vueuse/core'
import { ref, shallowRef } from 'vue'
import { VIDEO_SOURCE_EXTENSION } from '@/components/XPlayer/index.const'
import { drive115 } from '@/utils/drive115Instance'
import { formatError } from '@/utils/errorFeedback'
import { appLogger } from '@/utils/logger'
import { setVideoCookie } from '..'

/** 日志 */
const logger = appLogger.sub('useDataVideoSources')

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

    const [download, m3u8List] = await Promise.allSettled([
      drive115.video.getFileDownloadUrl(pickCode),
      drive115.video.getM3u8(pickCode),
    ])
    if (current.signal.aborted)
      return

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
          }, current.signal)
        }
        if (current.signal.aborted)
          return

        const extension = file.getFileExtensionByUrl(download.value.url.url)
          ?? VIDEO_SOURCE_EXTENSION.unknown
        list.value.unshift({
          name: 'Ultra',
          url: download.value.url.url,
          type: 'auto',
          extension,
          quality: 99999,
          displayQuality: 'Ultra',
        })
      }
      catch (cause) {
        if (current.signal.aborted)
          return
        failures.push(cause)
        logger.error('原画地址不可用')
      }
    }
    else {
      failures.push(download.reason)
      logger.error('获取下载地址失败')
    }

    if (m3u8List.status === 'fulfilled') {
      list.value.push(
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
    if (!list.value.length)
      error.value = new Error(['未能获取可用的视频地址', ...failures.map(formatError).filter(Boolean)].join('\n'))
  }

  return {
    list,
    error,
    fetch,
    clear,
  }
}
