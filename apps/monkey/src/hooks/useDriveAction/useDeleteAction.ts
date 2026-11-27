import type { Share } from '@115master/drive115'
import { hasInjectionContext, inject } from 'vue'
import { routerKey } from 'vue-router'
import { useAppModal } from '@/app/modal'
import { backgroundTasks } from '@/backgroundTasks'
import { drive115 } from '@/utils/drive115Instance'
import { getFileIds } from './helpers'

/** 删除操作 */
export function useDeleteAction({ keepPreviousVisible = false } = {}) {
  const modal = useAppModal()
  const router = hasInjectionContext() ? inject(routerKey, undefined) : undefined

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

  /** 执行删除请求并同步后台任务 */
  async function executeDelete(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
    const fileIds = getFileIds(items)
    const fids = Object.fromEntries(
      fileIds.map((val, index) => [`fid[${index}]`, val]),
    )
    const title = items.length === 1 && items[0]?.n
      ? `删除「${items[0].n}」`
      : `删除 ${items.length} 项`
    const task = backgroundTasks.create({
      kind: 'delete',
      title,
      initialProgress: { type: 'indeterminate' },
      stage: '移入回收站',
      delayShowMs: 300,
    })
    const retry = async () => {
      task.dismiss()
      await executeDelete(pid, items)
    }

    let res: Awaited<ReturnType<typeof drive115.file.deleteFiles>>
    try {
      res = await drive115.file.deleteFiles({
        pid,
        ...fids,
      })
    }
    catch (error) {
      task.fail(error, { retry })
      return false
    }

    if (res.state) {
      task.succeed('已移入回收站', {
        action: router
          ? {
              label: '查看回收站',
              tone: 'default',
              onClick: () => {
                task.dismiss()
                void router.push({ name: 'trash' })
              },
            }
          : undefined,
      })
      return true
    }

    task.fail(res.message || '删除失败', { retry })
    return false
  }

  /** 删除批量 */
  async function deleteBatch(
    pid: string,
    items: Share.Entity.FilesItem[],
    onConfirm?: () => void,
  ): Promise<boolean> {
    const confirm = await deleteConfirm(items.length)
    if (!confirm) {
      return false
    }
    onConfirm?.()
    return executeDelete(pid, items)
  }

  return {
    deleteBatch,
  }
}
