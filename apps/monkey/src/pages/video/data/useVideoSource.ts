import type { VideoSource } from '@/components/XPlayer'
import { Api } from '@115master/drive115'

import { file } from '@115master/utils'
import { onScopeDispose, ref } from 'vue'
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
  let revision = 0

  const fetch = async (pickCode: string) => {
    const request = ++revision
    errors.value = []

    const [download, m3u8List] = await Promise.allSettled([
      drive115.video.getFileDownloadUrl(pickCode),
      drive115.video.getM3u8(pickCode),
    ])

    if (request !== revision)
      return

    if (download.status === 'fulfilled') {
      if (download.value.url.auth_cookie) {
        logger.info('设置cookie', download.value.url.auth_cookie)
        try {
          await setVideoCookie({
            name: download.value.url.auth_cookie.name,
            value: download.value.url.auth_cookie.value,
            path: '/',
            domain: '.115cdn.net',
            secure: true,
            expirationDate: Number(download.value.url.auth_cookie.expire),
            sameSite: 'no_restriction',
          })
        }
        catch (error) {
          if (request !== revision)
            return
          logger.error('设置cookie失败，请升级浏览器和油猴版本', error)
          throw error
        }
        if (request !== revision)
          return
      }

      const extension
        = file.getFileExtensionByUrl(download.value.url.url)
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
    else {
      logger.error('获取下载地址失败:', download.reason)
      errors.value.push('获取下载地址失败')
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
  }

  const clear = () => {
    revision++
    list.value = []
  }

  onScopeDispose(clear)

  return {
    list,
    errors,
    fetch,
    clear,
  }
}
