import type { MaybeRefOrGetter } from 'vue'
import { getCurrentScope, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { appLogger } from '@/utils/logger'

/** 复用文件项的头像库；关闭偏好或切换名称时清空旧头像，仅接收最新一次查询结果。 */
export function useActressAvatar(name: MaybeRefOrGetter<string | undefined>) {
  const { showDriveActressAvatar } = useBrowsingPreferences()
  const state = shallowRef<string | undefined>(undefined)
  let requestId = 0

  watch(
    [() => showDriveActressAvatar.value, () => toValue(name)?.trim()],
    ([enabled, value]) => {
      const id = ++requestId
      state.value = undefined
      if (!enabled || !value)
        return

      void (async () => {
        try {
          await actressFaceDB.init()
          if (id !== requestId)
            return
          const url = (await actressFaceDB.findActress(value))?.url
          if (id !== requestId)
            return
          state.value = url
        }
        catch (error) {
          if (id === requestId)
            appLogger.warn('演员头像加载失败', error)
        }
      })()
    },
    { immediate: true, flush: 'sync' },
  )

  if (getCurrentScope()) {
    onScopeDispose(() => {
      requestId++
    })
  }

  return state
}

/** 列表按名称批量查询；关闭偏好时清空并跳过查询，启用时保留已有头像直至新结果返回。 */
export function useActressAvatars(names: MaybeRefOrGetter<readonly string[]>) {
  const { showDriveActressAvatar } = useBrowsingPreferences()
  const state = shallowRef<Record<string, string | undefined>>(Object.create(null))
  let requestId = 0

  watch(
    [
      () => showDriveActressAvatar.value,
      () => [...new Set(toValue(names).map(name => name.trim()).filter(Boolean))],
    ],
    ([enabled, values]) => {
      const id = ++requestId
      if (!enabled || !values.length) {
        state.value = Object.create(null)
        return
      }

      void (async () => {
        try {
          await actressFaceDB.init()
          if (id !== requestId)
            return
          const result: Record<string, string | undefined> = Object.create(null)
          await Promise.all(values.map(async (value) => {
            result[value] = (await actressFaceDB.findActress(value))?.url
          }))
          if (id !== requestId)
            return
          state.value = result
        }
        catch (error) {
          if (id === requestId)
            appLogger.warn('演员头像加载失败', error)
        }
      })()
    },
    { immediate: true, flush: 'sync' },
  )

  if (getCurrentScope()) {
    onScopeDispose(() => {
      requestId++
    })
  }

  return state
}
