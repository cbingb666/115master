import { onUnmounted, shallowRef } from 'vue'
import { createHistorySyncController } from './historySync'

export function useDataHistory() {
  const isinit = shallowRef(false)
  const lastTime = shallowRef(0)

  const controller = createHistorySyncController({
    onStateChange(state) {
      isinit.value = state.kind === 'protected' || state.kind === 'active'
    },
    onLastTimeChange(time) {
      lastTime.value = time
    },
  })

  function handleVisibilityChange() {
    if (document.visibilityState === 'hidden')
      controller.flush('hidden')
  }

  function handlePageHide() {
    controller.flush('pagehide')
  }

  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', handleVisibilityChange)
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', handlePageHide)

  onUnmounted(() => {
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    if (typeof window !== 'undefined')
      window.removeEventListener('pagehide', handlePageHide)
    controller.clear()
  })

  return {
    isinit,
    lastTime,
    fetch: controller.fetch,
    clear: controller.clear,
    flush: controller.flush,
    handleTimeupdate: controller.handleTimeupdate,
    handleSeeking: controller.handleSeeking,
    handleSeek: controller.handleSeek,
    handlePause: controller.handlePause,
    handleEnded: controller.handleEnded,
    handleRestored: controller.handleRestored,
  }
}
