import type { InjectionKey, Ref } from 'vue'

export const mobileNavigationKey: InjectionKey<Ref<boolean>> = Symbol('mobileNavigation')
