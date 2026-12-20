import { ref, watch } from 'vue'
import { userSettings } from '@/utils/userSettings'

export type { PlayerPreferences } from '@/utils/playerPreferences'

/** 在模块初始化时注册，避免全局 watch 持有首个调用组件的实例。 */
const preferences = ref(userSettings.value.player)
userSettings.watch('player', (_, value) => preferences.value = value)
watch(preferences, value => userSettings.value.player = value, { deep: true, flush: 'sync' })

/** 同一应用实例内共享的播放器偏好。 */
export function usePlayerPreferences() {
  return preferences
}
