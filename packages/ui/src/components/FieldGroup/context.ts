import type { InjectionKey } from 'vue'
import { inject } from 'vue'

export type FieldGroupElement = 'div' | 'dl'

export interface FieldGroupContext {
  readonly as: FieldGroupElement
}

export const fieldGroupKey: InjectionKey<FieldGroupContext> = Symbol('uiFieldGroup')

export function useFieldGroup(): FieldGroupContext | null {
  return inject(fieldGroupKey, null)
}
