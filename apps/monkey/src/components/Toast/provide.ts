import type { ToastContainerContext } from './types'
import { getCurrentInstance, hasInjectionContext, inject, onScopeDispose, provide } from 'vue'

export const TOAST_CONTAINER_KEY = Symbol('toastContainer')

const fallbackContainers: ToastContainerContext[] = []

export function useToastContainerProvide(provideValues: ToastContainerContext) {
  if (getCurrentInstance()) {
    provide(TOAST_CONTAINER_KEY, provideValues)
  }
  fallbackContainers.push(provideValues)
  onScopeDispose(() => {
    const index = fallbackContainers.lastIndexOf(provideValues)
    if (index !== -1)
      fallbackContainers.splice(index, 1)
  }, true)
}

export function useToastContainer(): ToastContainerContext | undefined {
  const injected = hasInjectionContext()
    ? inject<ToastContainerContext | null>(TOAST_CONTAINER_KEY, null)
    : null
  return injected ?? fallbackContainers[fallbackContainers.length - 1]
}
