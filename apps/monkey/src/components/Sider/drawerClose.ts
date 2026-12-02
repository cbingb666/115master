import type { InjectionKey } from 'vue'

export const siderDrawerCloseKey: InjectionKey<() => Promise<void>> = Symbol('siderDrawerClose')
