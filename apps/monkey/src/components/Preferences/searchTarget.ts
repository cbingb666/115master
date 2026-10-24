import type { InjectionKey, Ref } from 'vue'

export const PreferencesSearchTargetKey: InjectionKey<Readonly<Ref<HTMLElement | null>>> = Symbol('preferences-search-target')
