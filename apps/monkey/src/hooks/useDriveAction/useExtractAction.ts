import type { Share } from '@115master/drive115'
import { useAppModal } from '@/app/modal'
import { openExtraction } from '@/components/Extract/openExtraction'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { useToast } from '@/components/Toast'
import { drive115 } from '@/utils/drive115Instance'
import { isExtractable } from '@/utils/filesItem'

export function useExtractAction() {
  const modal = useAppModal()
  const browser = useFileBrowserDialog()
  const toast = useToast()

  async function extract(file: Share.Entity.FilesItem) {
    if (!isExtractable(file))
      return false
    try {
      const saved = await openExtraction({
        file,
        api: drive115.extract,
        folders: drive115.file,
        modal,
        pick: cid => browser.pick({ intent: 'save', initialCid: cid }),
      })
      if (saved)
        toast.success('解压文件已保存到网盘')
      return saved
    }
    catch (cause) {
      toast.error(cause instanceof Error ? cause.message : '解压窗口打开失败')
      return false
    }
  }

  return { extract }
}
