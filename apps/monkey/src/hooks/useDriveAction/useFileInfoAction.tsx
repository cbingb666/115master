import type { Share } from '@115master/drive115'
import type { ModalHandle } from '@115master/ui'
import type { MaybeRefOrGetter } from 'vue'
import type { FileInfoState, FileInfoTarget } from '@/components/FileInfo/types'
import { onScopeDispose, reactive, toValue, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import FileInfo from '@/components/FileInfo/FileInfo.vue'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'

/** 各文件操作入口共用的只读属性窗口；状态只属于本次打开。 */
export function useFileInfoAction(active: MaybeRefOrGetter<boolean> = true) {
  const modal = useAppModal()
  let current: { handle: ModalHandle, controller: AbortController } | undefined

  function closeInfo() {
    const previous = current
    current = undefined
    previous?.controller.abort()
    previous?.handle.close()
  }

  function showInfo(target: FileInfoTarget) {
    if (!toValue(active) || !target.id || target.id === '0')
      return
    closeInfo()
    const item = { ...target }
    const controller = new AbortController()
    const state = reactive<FileInfoState>({ loading: true })
    let pending = false

    async function load() {
      if (pending || controller.signal.aborted)
        return
      pending = true
      state.loading = true
      state.error = undefined
      try {
        const result = await drive115.file.getFileInfo({ cid: item.id }, controller.signal)
        if (controller.signal.aborted)
          return
        if (!result.state || !result.data)
          throw new Error(result.message || '读取文件信息失败，请重试')
        state.data = result.data
      }
      catch (error) {
        if (!controller.signal.aborted)
          state.error = error instanceof Error ? error.message : '读取文件信息失败，请重试'
      }
      finally {
        pending = false
        if (!controller.signal.aborted)
          state.loading = false
      }
    }

    const handle = modal.open({
      title: item.fc === 0 ? '文件夹信息' : '文件信息',
      size: 'lg',
      inset: false,
      history: true,
      showConfirm: false,
      showCancel: false,
      onCancel: () => controller.abort(),
      content: () => <FileInfo item={item} state={state} closable onRetry={load} onClose={closeInfo} />,
    })
    current = { handle, controller }
    void handle.closed.then(() => {
      controller.abort()
      if (current?.handle === handle)
        current = undefined
    }, () => controller.abort())
    void load()
  }

  function showItemInfo(item: Share.Entity.FilesItem) {
    showInfo({ id: getFilesItemId(item), n: item.n, fc: item.fc, ico: item.ico })
  }

  watch(() => toValue(active), (active) => {
    if (!active)
      closeInfo()
  }, { flush: 'sync' })
  onScopeDispose(closeInfo)

  return { showInfo, showItemInfo, closeInfo }
}
