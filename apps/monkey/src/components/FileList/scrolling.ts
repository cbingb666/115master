import type { InjectionKey, Ref } from 'vue'

export type CoverMode = 'visible' | 'ahead' | 'cache' | 'off'
export const fileCoverModeKey: InjectionKey<Readonly<Ref<CoverMode>>> = Symbol('fileCoverMode')
export const fileListScrollingKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('fileListScrolling')
