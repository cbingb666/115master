import type { Share } from '@115master/drive115'
import type { ModalHandle } from '@115master/ui'
import { GM_openInTab } from '$'
import { onScopeDispose } from 'vue'
import { useAppModal } from '@/app/modal'
import FileDownload from '@/components/FileDownload/FileDownload.vue'
import { drive115 } from '@/utils/drive115Instance'

/** 获取原文件直链，将传输交给浏览器。 */
export function useDownloadAction() {
  const modal = useAppModal()
  let active: AbortController | undefined
  let handle: ModalHandle | undefined

  function downloadBatch(items: Share.Entity.FilesItem[]) {
    if (active)
      return
    const files = [...new Map(items.filter(item => item.fc === 1).map(item => [item.fid, item])).values()]
    if (files.length === 0)
      return
    const skipped = items.filter(item => item.fc === 0).length
    const controller = new AbortController()
    active = controller

    async function download(item: Share.Entity.FileItem, signal: AbortSignal) {
      if (!item.pc.trim())
        throw new Error('缺少文件提取码，请刷新文件列表后重试')
      const result = await drive115.video.getFileDownloadUrl(item.pc)
      if (signal.aborted || controller.signal.aborted)
        return
      if (!URL.canParse(result.url.url) || !['http:', 'https:'].includes(new URL(result.url.url).protocol))
        throw new Error('下载链接无效，请重试')
      GM_openInTab(result.url.url, { active: false, insert: true })
    }

    handle = modal.open({
      title: '下载文件',
      size: 'lg',
      showConfirm: false,
      cancelText: '关闭',
      history: true,
      onCancel: () => controller.abort(),
      content: () => <FileDownload items={files} skipped={skipped} signal={controller.signal} download={download} />,
    })
    void handle.closed.finally(() => {
      controller.abort()
      active = undefined
      handle = undefined
    }).catch(() => undefined)
  }

  onScopeDispose(() => {
    active?.abort()
    handle?.close()
  })

  return { downloadBatch }
}
