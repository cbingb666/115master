import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

const enabled = shallowRef(userSettings.value.defaultOpenMaster)
userSettings.watch('defaultOpenMaster', (_, value) => enabled.value = value)

const defaultOpenMaster = computed({
  get: () => enabled.value,
  set: (value: boolean) => userSettings.value.defaultOpenMaster = value,
})

export function useDefaultOpenMaster() {
  return defaultOpenMaster
}
