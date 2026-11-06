import { createGlobalState } from '@vueuse/core'
import { onScopeDispose, ref, watch } from 'vue'
import { userSettings } from '@/utils/userSettings'

export type { PlayerPreferences } from '@/utils/playerPreferences'

const useState = createGlobalState(() => {
  const preferences = ref(userSettings.value.player)
  const stop = userSettings.watch('player', (_, value) => preferences.value = value)
  onScopeDispose(stop)
  // 播放器直接修改音量、字幕和快捷键等嵌套字段，整组交给统一偏好存储。
  watch(preferences, value => userSettings.value.player = value, { deep: true, flush: 'sync' })
  return preferences
})

/** 同一应用实例内共享的播放器偏好。 */
export function usePlayerPreferences() {
  return useState()
}
