import type { MaybeRefOrGetter } from 'vue'
import { shallowRef, toValue, watch } from 'vue'
import { useFileBrowserRuntime } from '@/components/FileBroswer/runtime'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { appLogger } from '@/utils/logger'

/** 复用文件项的头像库；关闭偏好或切换名称时清空旧头像，仅接收最新一次查询结果。 */
export function useActressAvatar(name: MaybeRefOrGetter<string | undefined>) {
  const state = shallowRef<string | undefined>(undefined)
  if (useFileBrowserRuntime()?.offsite)
    return state

  const { showDriveActressAvatar } = useBrowsingPreferences()

  watch(
    [() => showDriveActressAvatar.value, () => toValue(name)?.trim()],
    async ([enabled, value], _, onCleanup) => {
      let active = true
      onCleanup(() => {
        active = false
      })
      state.value = undefined
      if (!enabled || !value)
        return

      try {
        const { actressFaceDB } = await import('@/adapters/movieSource/actress')
        await actressFaceDB.init()
        if (!active)
          return
        const url = (await actressFaceDB.findActress(value))?.url
        if (active)
          state.value = url
      }
      catch (error) {
        if (active)
          appLogger.warn('演员头像加载失败', error)
      }
    },
    { immediate: true, flush: 'sync' },
  )

  return state
}

/** 列表按名称批量查询；关闭偏好时清空并跳过查询，启用时保留已有头像直至新结果返回。 */
export function useActressAvatars(names: MaybeRefOrGetter<readonly string[]>) {
  const state = shallowRef<Record<string, string | undefined>>(Object.create(null))
  if (useFileBrowserRuntime()?.offsite)
    return state

  const { showDriveActressAvatar } = useBrowsingPreferences()

  watch(
    [
      () => showDriveActressAvatar.value,
      () => [...new Set(toValue(names).map(name => name.trim()).filter(Boolean))],
    ],
    async ([enabled, values], _, onCleanup) => {
      if (!enabled || !values.length) {
        state.value = Object.create(null)
        return
      }

      let active = true
      onCleanup(() => {
        active = false
      })
      try {
        const { actressFaceDB } = await import('@/adapters/movieSource/actress')
        await actressFaceDB.init()
        if (!active)
          return
        const result: Record<string, string | undefined> = Object.create(null)
        await Promise.all(values.map(async (value) => {
          result[value] = (await actressFaceDB.findActress(value))?.url
        }))
        if (active)
          state.value = result
      }
      catch (error) {
        if (active)
          appLogger.warn('演员头像加载失败', error)
      }
    },
    { immediate: true, flush: 'sync' },
  )

  return state
}
