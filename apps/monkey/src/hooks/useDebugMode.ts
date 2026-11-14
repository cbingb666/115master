import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

const enabled = shallowRef(userSettings.value.debugMode)
userSettings.watch('debugMode', (_, value) => enabled.value = value)

const debugMode = computed({
  get: () => enabled.value,
  set: (value: boolean) => userSettings.value.debugMode = value,
})

export function useDebugMode() {
  return debugMode
}
