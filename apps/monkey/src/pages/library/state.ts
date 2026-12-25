import type { LibrarySort } from './model'
import { reactive } from 'vue'

export const libraryUi = reactive({
  immersive: false,
  query: '',
  category: 'all',
  genre: 'all',
  tag: 'all',
  sort: 'added' as LibrarySort,
  heroId: undefined as string | undefined,
  onboardingPreview: false,
})

export function toggleLibraryImmersive() {
  libraryUi.immersive = !libraryUi.immersive
}

export function clearLibraryFilters() {
  libraryUi.query = ''
  libraryUi.category = 'all'
  libraryUi.genre = 'all'
  libraryUi.tag = 'all'
}

export function openLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = true
}

export function closeLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = false
}
