import { ref } from 'vue'

export type PreferenceSection = 'appearance' | 'files' | 'player' | 'account' | 'about'

export interface PreferenceTarget {
  section?: PreferenceSection
  path?: readonly string[]
}

const visible = ref(false)
const section = ref<PreferenceSection | null>(null)
const path = ref<readonly string[]>([])

export function usePreferencesDialog() {
  return (target: PreferenceTarget = {}) => {
    section.value = target.section ?? null
    path.value = target.path ?? []
    visible.value = true
  }
}

export function usePreferencesDialogState() {
  return { visible, section, path }
}

export function selectPreferenceSection(value: PreferenceSection | null) {
  section.value = value
  path.value = []
}

export function closePreferencesDialog() {
  visible.value = false
}

export function resetPreferencesDialog() {
  section.value = null
  path.value = []
}
