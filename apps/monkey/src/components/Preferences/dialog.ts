import type { PreferenceSection } from './sections'
import { computed, readonly, ref, shallowRef } from 'vue'

const visible = ref(false)
const preferPreviousRelease = ref(false)
type PreferenceNavigation
  = | { section: PreferenceSection | null }
    | { section: readonly ['library', 'sources'], libraryScrollTop: number }

const navigation = shallowRef<PreferenceNavigation>({ section: null })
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
    section: computed(() => navigation.value.section),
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

function navigate(value: PreferenceNavigation) {
  preferPreviousRelease.value = false
  navigation.value = value
  libraryScopeSubpage.value = false
}

export function selectPreferenceSection(section: PreferenceSection | null) {
  navigate({ section: section?.[0] === 'player' && section[1] === 'shortcuts' ? ['shortcuts', 'player'] : section })
}

export function openLibrarySources(libraryScrollTop: number) {
  navigate({ section: ['library', 'sources'], libraryScrollTop })
}

export function backFromLibrarySources() {
  const current = navigation.value
  selectPreferenceSection(['library'])
  return 'libraryScrollTop' in current ? current.libraryScrollTop : undefined
}

export function closePreferencesDialog() {
  visible.value = false
  libraryScopeSubpage.value = false
}

export function resetPreferencesDialog() {
  selectPreferenceSection(null)
  libraryScopeSubpage.value = false
}
