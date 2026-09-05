import type { PreferenceSection } from './sections'
import { readonly, ref } from 'vue'

const visible = ref(false)
const section = ref<PreferenceSection | null>(null)

export function usePreferencesDialog() {
  return (target: PreferenceSection | null = null) => {
    section.value = target
    visible.value = true
  }
}

export function usePreferencesDialogState() {
  return {
    visible: readonly(visible),
    section: readonly(section),
  }
}

export function selectPreferenceSection(value: PreferenceSection | null) {
  section.value = value
}

export function closePreferencesDialog() {
  visible.value = false
}

export function resetPreferencesDialog() {
  section.value = null
}
