import { useAsyncState } from '@vueuse/core'
import { defineStore } from 'pinia'
import { drive115 } from '@/utils/drive115Instance'
import { appLogger } from '@/utils/logger'

/** 用户账户信息 Store */
export const useUserAqStore = defineStore('userAq', () => {
  return useAsyncState(async () => {
    const res = await drive115.user.getUserAq()
    if (!res.state) {
      throw new Error(res.message)
    }
    return res
  }, null, {
    immediate: true,
    onError: () => appLogger.warn('账户信息加载失败'),
  })
})
