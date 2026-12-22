import type { Ref } from 'vue'
import type { PlayerPreferences } from '@/utils/playerPreferences'
import { ref, watch } from 'vue'
import { userSettings } from '@/utils/userSettings'

export type { PlayerPreferences } from '@/utils/playerPreferences'

/** 在模块初始化时注册 watch（不触碰 userSettings），避免持有首个调用组件的实例，也不在模块导入时访问第三方 localStorage。 */
const preferences = ref<PlayerPreferences>()
let initialized = false

watch(preferences, (value) => {
  if (initialized && value)
    userSettings.value.player = value
}, { deep: true, flush: 'sync' })

/** 同一应用实例内共享的播放器偏好。 */
export function usePlayerPreferences(): Ref<PlayerPreferences> {
  if (!initialized) {
    preferences.value = userSettings.value.player
    initialized = true
    userSettings.watch('player', (_, value) => {
      preferences.value = value
    })
  }
  return preferences as Ref<PlayerPreferences>
}
