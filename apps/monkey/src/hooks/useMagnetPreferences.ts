import type { MagnetEnvironment, ProtocolActionResult } from '@/pages/magnet/protocol'
import type { MagnetProtocolMode } from '@/utils/userSettings'
import { computed, shallowRef } from 'vue'
import {
  detectMagnetEnvironment,
  registerMagnetProtocol,
  unregisterMagnetProtocol,
} from '@/pages/magnet/protocol'
import { userSettings } from '@/utils/userSettings'

const mode = shallowRef<MagnetProtocolMode>(userSettings.value.magnetProtocolMode)
userSettings.watch('magnetProtocolMode', (_, value) => {
  mode.value = value
})

export function useMagnetPreferences() {
  const environment = computed<MagnetEnvironment>(() => detectMagnetEnvironment())
  const enabled = computed(() => mode.value === 'enabled')

  function enable(): ProtocolActionResult {
    const result = registerMagnetProtocol()
    if (result.status === 'ok' || result.status === 'invalid-context')
      userSettings.value.magnetProtocolMode = 'enabled'
    return result
  }

  function disable(): ProtocolActionResult {
    userSettings.value.magnetProtocolMode = 'disabled'
    return unregisterMagnetProtocol()
  }

  function reregister(): ProtocolActionResult {
    const result = registerMagnetProtocol()
    if (result.status === 'ok')
      userSettings.value.magnetProtocolMode = 'enabled'
    return result
  }

  return {
    mode,
    enabled,
    environment,
    enable,
    disable,
    reregister,
  }
}
