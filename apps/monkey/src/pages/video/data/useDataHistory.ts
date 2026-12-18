import { onUnmounted, shallowRef } from 'vue'
import { useToastContainer } from '@/components/Toast/provide'
import { useToast } from '@/components/Toast/useToast'
import { createHistorySyncController } from './historySync'

export function useDataHistory() {
  const isinit = shallowRef(false)
  const lastTime = shallowRef(0)
  const freshTime = shallowRef<number>()
  const toast = useToastContainer() ? useToast() : undefined
  let storageWarningShown = false

  const controller = createHistorySyncController({
    onStorageUnavailable() {
      if (!storageWarningShown) {
        storageWarningShown = true
        toast?.warning('无法在本机保存播放进度，关闭页面后可能无法补传。')
      }
    },
    onStateChange(state) {
      isinit.value = state.kind === 'protected' || state.kind === 'active'
    },
    onFreshTimeChange(time) {
      freshTime.value = time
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
    freshTime,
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
