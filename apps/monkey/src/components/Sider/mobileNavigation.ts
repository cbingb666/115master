import type { InjectionKey, Ref } from 'vue'

export const mobileNavigationKey: InjectionKey<Ref<boolean>> = Symbol('mobileNavigation')

export const SIDER_COLLAPSED_QUERY = '(width < 56rem), ((pointer: coarse) and (height <= 30rem))'
