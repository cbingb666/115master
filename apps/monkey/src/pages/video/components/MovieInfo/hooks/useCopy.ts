import { onScopeDispose, ref } from 'vue'
import { appLogger } from '@/utils/logger'

export function useCopy(duration = 300) {
  const isCopied = ref(false)
  const logger = appLogger.sub('useCopy')
  let resetTimer: ReturnType<typeof setTimeout> | undefined

  const copyText = async (text: string): Promise<void> => {
    if (!text)
      return

    try {
      await navigator.clipboard.writeText(text)
      isCopied.value = true
      clearTimeout(resetTimer)
      resetTimer = setTimeout(() => {
        resetTimer = undefined
        isCopied.value = false
      }, duration)
    }
    catch (err) {
      logger.error('复制失败:', err)
      throw err
    }
  }

  onScopeDispose(() => {
    clearTimeout(resetTimer)
    resetTimer = undefined
  })

  return {
    isCopied,
    copyText,
  }
}
