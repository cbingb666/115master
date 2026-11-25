import type { Share } from '@115master/drive115'
import { useAppModal } from '@/app/modal'
import { drive115 } from '@/utils/drive115Instance'
import { getFileIds } from './helpers'

/** 删除操作 */
export function useDeleteAction({ keepPreviousVisible = false } = {}) {
  const modal = useAppModal()

  /** 删除确认 */
  async function deleteConfirm(count: number) {
    return modal.confirm({
      title: '删除文件',
      keepPreviousVisible,
      content: `确定删除所选的 ${count} 项吗？`,
      confirmText: '删除',
      confirmColor: 'error',
    })
  }

  /** 删除批量 */
  async function deleteBatch(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
    const confirm = await deleteConfirm(items.length)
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
        title: '删除失败',
        keepPreviousVisible,
        content: res.message,
      })
    }

    return Promise.resolve(false)
  }

  return {
    deleteBatch,
  }
}
