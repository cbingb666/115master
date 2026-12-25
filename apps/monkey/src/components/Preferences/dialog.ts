import type { PreferenceSection } from './sections'
import { readonly, ref } from 'vue'

const visible = ref(false)
const preferPreviousRelease = ref(false)
const section = ref<PreferenceSection | null>(null)
const libraryScopeSubpage = ref(false)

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

export function useLibraryScopeSubpage() {
  return readonly(libraryScopeSubpage)
}

export function openLibraryScopeSubpage() {
  libraryScopeSubpage.value = true
}

export function closeLibraryScopeSubpage() {
  libraryScopeSubpage.value = false
}

export function selectPreferenceSection(value: PreferenceSection | null) {
  preferPreviousRelease.value = false
  section.value = value
  libraryScopeSubpage.value = false
}

export function closePreferencesDialog() {
  visible.value = false
  libraryScopeSubpage.value = false
}

export function resetPreferencesDialog() {
  selectPreferenceSection(null)
  libraryScopeSubpage.value = false
}
