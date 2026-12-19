import type { PreferenceSection } from './sections'
import type { GalleryPreferences } from '@/gallery/preferences'
import { readonly, ref } from 'vue'

export const galleryDraft = ref<{ revision: number, preferences: GalleryPreferences }>()
const visible = ref(false)
const preferPreviousRelease = ref(false)
const section = ref<PreferenceSection | null>(null)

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

export function selectPreferenceSection(value: PreferenceSection | null) {
  preferPreviousRelease.value = false
  section.value = value
}

export function closePreferencesDialog() {
  galleryDraft.value = undefined
  visible.value = false
}

export function resetPreferencesDialog() {
  selectPreferenceSection(null)
}
