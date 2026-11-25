import type { ToastContainerContext } from './types'
import { inject, onScopeDispose, provide } from 'vue'

export const TOAST_CONTAINER_KEY = Symbol('toastContainer')

const fallbackContainers: ToastContainerContext[] = []

export function useToastContainerProvide(provideValues: ToastContainerContext) {
  provide(TOAST_CONTAINER_KEY, provideValues)
  fallbackContainers.push(provideValues)
  onScopeDispose(() => {
    const index = fallbackContainers.lastIndexOf(provideValues)
    if (index !== -1)
      fallbackContainers.splice(index, 1)
  }, true)
}

export function useToastContainer(): ToastContainerContext | undefined {
  return inject<ToastContainerContext | null>(TOAST_CONTAINER_KEY, null) ?? fallbackContainers[fallbackContainers.length - 1]
}
