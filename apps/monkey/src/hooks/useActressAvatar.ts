import type { MaybeRefOrGetter } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { toValue, watch } from 'vue'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { appLogger } from '@/utils/logger'

/** 复用文件项的头像库；切换名称时清空旧头像，仅接收最新一次查询结果。 */
export function useActressAvatar(name: MaybeRefOrGetter<string | undefined>) {
  const avatar = useAsyncState(async (value: string | undefined) => {
    if (!value)
      return
    await actressFaceDB.init()
    return (await actressFaceDB.findActress(value))?.url
  }, undefined, {
    immediate: false,
    onError: error => appLogger.warn('演员头像加载失败', error),
  })

  watch(() => toValue(name)?.trim(), (value) => {
    void avatar.execute(0, value)
  }, { immediate: true, flush: 'sync' })

  return avatar.state
}
