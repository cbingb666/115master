import { reactive } from 'vue'

export const libraryUi = reactive({
  immersive: false,
  heroId: undefined as string | undefined,
  onboardingPreview: false,
})

export function toggleLibraryImmersive() {
  libraryUi.immersive = !libraryUi.immersive
}

export function openLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = true
}

export function closeLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = false
}
