import type { WritableComputedRef } from 'vue'
import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

let debugModeRef: WritableComputedRef<boolean> | undefined

export function useDebugMode() {
  if (!debugModeRef) {
    const enabled = shallowRef(userSettings.value.debugMode)
    userSettings.watch('debugMode', (_, value) => enabled.value = value)
    debugModeRef = computed({
      get: () => enabled.value,
      set: (value: boolean) => userSettings.value.debugMode = value,
    })
  }
  return debugModeRef
}
