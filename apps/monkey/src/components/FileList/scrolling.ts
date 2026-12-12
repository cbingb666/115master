import type { InjectionKey, Ref } from 'vue'

export const fileListScrollingKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('fileListScrolling')
