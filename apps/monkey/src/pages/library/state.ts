import type { InjectionKey, Ref } from 'vue'
import { reactive } from 'vue'

// 详情和结果页会分别挂载搜索框。焦点意图只在当前 DriveLayout 中交接。
export const librarySearchFocusKey: InjectionKey<Ref<'input' | 'trigger' | undefined>> = Symbol('librarySearchFocus')

export const libraryUi = reactive({
  sidebarCollapsed: false,
  heroId: undefined as string | undefined,
  onboardingPreview: false,
})

export function openLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = true
}

export function closeLibraryOnboardingPreview() {
  libraryUi.onboardingPreview = false
}
