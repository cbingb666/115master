import type { Share } from '@115master/drive115'
import { useAppModal } from '@/app/modal'
import { drive115 } from '@/utils/drive115Instance'
import { getFileIds } from './helpers'

/** 删除操作 */
export function useDeleteAction() {
  const modal = useAppModal()

  /** 删除确认 */
  async function deleteConfirm() {
    return modal.confirm({
      title: '提示',
      content: '确定删除吗？',
      confirmColor: 'error',
    })
  }

  /** 删除批量 */
  async function deleteBatch(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
    const confirm = await deleteConfirm()
    if (!confirm) {
      return Promise.resolve(false)
    }

    const fileIds = getFileIds(items)
    const fids = Object.fromEntries(
      fileIds.map((val, index) => [`fid[${index}]`, val]),
    )
    const res = await drive115.file.deleteFiles({
      pid,
      ...fids,
    })
    if (res.state) {
      return Promise.resolve(true)
    }
    else {
      await modal.alert({
        title: '提示',
        content: res.message,
      })
    }

    return Promise.resolve(false)
  }

  return {
    deleteBatch,
  }
}
