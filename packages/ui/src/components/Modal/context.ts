import type { ComputedRef, InjectionKey } from 'vue'
import { inject, onBeforeUnmount } from 'vue'

interface ModalLifecycle {
  id: symbol
  previous?: HTMLElement
  current: () => HTMLElement | undefined
  focus: () => void
  present: () => Promise<void>
  suspend: () => Promise<void>
  resume: () => Promise<void>
  close?: () => void
}

export type ModalEntry = ModalLifecycle & (
  | { kind: 'native', element: HTMLDialogElement, keepPreviousVisible: boolean }
  | { kind: 'external', element: HTMLElement }
)

export interface ModalContext {
  active: ComputedRef<boolean>
  activate: (entry: ModalEntry) => void
  cancel: (id: symbol) => void
  request: (id: symbol, close: () => void) => void
  settle: (id: symbol) => boolean
  element: ComputedRef<HTMLElement | undefined>
  top: (id: symbol) => boolean
  obscured: (id: symbol) => boolean
}

export interface ModalMonitor {
  active: ComputedRef<boolean>
  element: ComputedRef<HTMLElement | undefined>
}

export interface ModalAdapterEntry {
  close: () => void
  element: HTMLElement
  focus?: () => void
}

export const modalHostKey: InjectionKey<ModalContext> = Symbol('uiModalHost')

export function useModalHost(name: string) {
  const context = inject(modalHostKey, null)

  if (!context)
    throw new Error(`${name} requires an ancestor ModalHost.`)
  return context
}

export function useModalMonitor(): ModalMonitor {
  const context = useModalHost('useModalMonitor')

  return {
    active: context.active,
    element: context.element,
  }
}

/** Registers one externally rendered blocking surface in the shared Modal Stack. */
export function useModalAdapter() {
  const host = useModalHost('useModalAdapter')
  const id = Symbol('ui-modal-adapter')
  let entry: ModalAdapterEntry | undefined
  let focused: HTMLElement | undefined

  function remember(event: FocusEvent) {
    if (event.target instanceof HTMLElement)
      focused = event.target
  }

  function release() {
    entry?.element.removeEventListener('focusin', remember)
    focused = undefined
  }

  function open(value: ModalAdapterEntry) {
    release()
    entry = value
    const hidden = value.element.hidden
    const focus = value.focus ?? (() => value.element.focus({ preventScroll: true }))

    if (document.activeElement instanceof HTMLElement && value.element.contains(document.activeElement))
      focused = document.activeElement
    value.element.addEventListener('focusin', remember)
    value.element.hidden = true
    host.activate({
      kind: 'external',
      id,
      element: value.element,
      previous: document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined,
      current: () => focused,
      focus,
      present: async () => {
        value.element.hidden = hidden
        focus()
      },
      suspend: async () => {
        value.element.hidden = true
      },
      resume: async () => {
        value.element.hidden = hidden
      },
    })
  }

  function request() {
    if (entry)
      host.request(id, entry.close)
  }

  function settle() {
    release()
    entry = undefined
    return host.settle(id)
  }

  onBeforeUnmount(settle)

  return {
    open,
    request,
    settle,
    top: () => host.top(id),
  }
}
