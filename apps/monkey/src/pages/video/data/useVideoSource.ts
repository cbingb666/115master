import type { VideoSource } from '@/components/XPlayer'
import { Api } from '@115master/drive115'

import { file } from '@115master/utils'
import { tryOnScopeDispose } from '@vueuse/core'
import { ref } from 'vue'
import { VIDEO_SOURCE_EXTENSION } from '@/components/XPlayer/index.const'
import { drive115 } from '@/utils/drive115Instance'
import { appLogger } from '@/utils/logger'
import { setVideoCookie } from '..'

/** 日志 */
const logger = appLogger.sub('useDataVideoSources')

/** 视频源 */
export function useDataVideoSources() {
  const list = ref<VideoSource[]>([])
  const errors = ref<string[]>([])
  const loading = ref(false)
  let controller: AbortController | undefined

  const clear = () => {
    controller?.abort()
    list.value = []
    errors.value = []
    loading.value = false
  }
  tryOnScopeDispose(clear)

  const fetch = async (pickCode: string) => {
    clear()
    const current = new AbortController()
    controller = current
    loading.value = true

    const [download, m3u8List] = await Promise.allSettled([
      drive115.video.getFileDownloadUrl(pickCode),
      drive115.video.getM3u8(pickCode),
    ])
    if (current.signal.aborted)
      return

    if (download.status === 'fulfilled') {
      try {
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
      catch (error) {
        if (current.signal.aborted)
          return
        logger.error('设置原画 Cookie 失败', error)
        errors.value.push('原画授权失败，请检查浏览器和油猴版本后重试')
      }
    }
    else {
      logger.error('获取下载地址失败:', download.reason)
      errors.value.push('获取原画下载地址失败')
    }

    if (m3u8List.status === 'fulfilled') {
      list.value.push(
        ...m3u8List.value.map(item => ({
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
      logger.error('m3u8 获取失败:', m3u8List.reason)
      errors.value.push('获取视频流失败')
    }
    if (!list.value.length && !errors.value.length)
      errors.value.push('没有可用的视频源')
    loading.value = false
  }

  return {
    list,
    errors,
    loading,
    fetch,
    clear,
  }
}
