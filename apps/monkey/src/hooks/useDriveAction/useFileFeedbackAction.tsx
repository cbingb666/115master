import type { ModalHandle } from '@115master/ui'
import type { MaybeRefOrGetter } from 'vue'
import { onScopeDispose, toValue, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import FileFeedback from '@/components/FileFeedback/FileFeedback'

/** 反馈只保存名称快照，不读取文件身份、路径或下载信息。 */
export function useFileFeedbackAction(
  active: MaybeRefOrGetter<boolean> = true,
  { keepPreviousVisible = false } = {},
) {
  const modal = useAppModal()
  let current: ModalHandle | undefined

  function closeFeedback() {
    current?.close()
    current = undefined
  }

  function showFeedback(filename: string) {
    if (!toValue(active))
      return
    closeFeedback()
    const handle = modal.open({
      label: '反馈错误',
      keepPreviousVisible,
      size: 'md',
      history: true,
      immersive: false,
      inset: false,
      showConfirm: false,
      showCancel: false,
      confirmOnEnter: false,
      closeOnBackdrop: true,
      content: () => <FileFeedback filename={filename} onSelect={() => handle.close()} onClose={() => handle.close()} />,
    })
    current = handle
    void handle.closed.then(() => {
      if (current === handle)
        current = undefined
    })
  }

  watch(() => toValue(active), (value) => {
    if (!value)
      closeFeedback()
  }, { flush: 'sync' })
  onScopeDispose(closeFeedback)

  return { showFeedback }
}
