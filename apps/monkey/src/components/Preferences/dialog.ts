import type { PreferenceSection } from './sections'
import { readonly, ref, shallowRef } from 'vue'

const visible = ref(false)
const preferPreviousRelease = ref(false)
const section = shallowRef<PreferenceSection | null>(null)

export function usePreferencesDialog() {
  return (target: PreferenceSection | null = null) => {
    selectPreferenceSection(target)
    visible.value = true
  }
}

export function openPreviousRelease() {
  usePreferencesDialog()(['releases'])
  preferPreviousRelease.value = true
}

export function usePreferencesDialogState() {
  return {
    visible: readonly(visible),
    section: readonly(section),
    preferPreviousRelease: readonly(preferPreviousRelease),
  }
}

export function selectPreferenceSection(target: PreferenceSection | null) {
  preferPreviousRelease.value = false
  section.value = target?.[0] === 'player' && target[1] === 'shortcuts' ? ['shortcuts', 'player'] : target
}

export function closePreferencesDialog() {
  visible.value = false
}

export function resetPreferencesDialog() {
  selectPreferenceSection(null)
}
