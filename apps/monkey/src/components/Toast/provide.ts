import type { ToastContainerContext } from './types'
import { inject, onScopeDispose, provide } from 'vue'

export const TOAST_CONTAINER_KEY = Symbol('toastContainer')

/** 全局回退栈：不在 ToastContainer 子树中的命令式调用回退到最近挂载的容器 */
const containers: ToastContainerContext[] = []

export function useToastContainerProvide(provideValues: ToastContainerContext) {
  provide(TOAST_CONTAINER_KEY, provideValues)
  containers.push(provideValues)
  onScopeDispose(() => {
    const index = containers.lastIndexOf(provideValues)
    if (index !== -1)
      containers.splice(index, 1)
  }, true)
}

export function useToastContainer(): ToastContainerContext | undefined {
  return inject<ToastContainerContext | null>(TOAST_CONTAINER_KEY, null) ?? containers[containers.length - 1]
}
