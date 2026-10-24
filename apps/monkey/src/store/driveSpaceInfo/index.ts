import { useAsyncState } from '@vueuse/core'
import { defineStore } from 'pinia'
import { drive115 } from '@/utils/drive115Instance'
import { appLogger } from '@/utils/logger'

export const useDriveSpaceInfoStore = defineStore('driveSpaceInfo', () => {
  return useAsyncState(async () => {
    const res = await drive115.file.getFilesIndexInfo()
    return res
  }, null, {
    immediate: true,
    onError: error => appLogger.warn('网盘容量加载失败', error),
  })
})
