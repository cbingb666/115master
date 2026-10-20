import type { ComputedRef, InjectionKey, ShallowRef } from 'vue'
import { inject } from 'vue'

export interface PopupEntry {
  id: symbol
  previous?: HTMLElement
}

export interface PopupContext {
  active: ComputedRef<boolean>
  activate: (entry: PopupEntry) => void
  settle: (id: symbol) => boolean
  target: ShallowRef<HTMLDivElement | undefined>
  top: (id: symbol) => boolean
}

export const popupHostKey: InjectionKey<PopupContext> = Symbol('uiPopupHost')

export function usePopupHost(name: string) {
  const context = inject(popupHostKey, null)

  if (!context)
    throw new Error(`${name} requires an ancestor PopupHost.`)
  return context
}

export function usePopupMonitor() {
  return usePopupHost('usePopupMonitor').active
}
