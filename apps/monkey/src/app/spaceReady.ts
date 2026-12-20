import type { InjectionKey, Ref } from 'vue'
import { inject, watchPostEffect } from 'vue'

export const spaceReadyKey: InjectionKey<Ref<boolean>> = Symbol('spaceReady')

export function useSpaceReady(ready: () => boolean) {
  const firstScreen = inject(spaceReadyKey, null)
  if (!firstScreen || firstScreen.value)
    return
  const stop = watchPostEffect(() => {
    if (!firstScreen.value && ready())
      firstScreen.value = true
    // 等 Vue 恢复依赖链后再停止，避免首屏标志通过 activeLink 持有旧页面。
    if (firstScreen.value)
      queueMicrotask(stop)
  })
}
