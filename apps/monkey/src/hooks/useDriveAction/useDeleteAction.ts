import type { Share } from '@115master/drive115'
import { hasInjectionContext, inject } from 'vue'
import { routerKey } from 'vue-router'
import { useAppModal } from '@/app/modal'
import { backgroundTasks } from '@/backgroundTasks'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'

interface DeleteTarget {
  id: string
  name: string
}

/** 删除操作 */
export function useDeleteAction({ keepPreviousVisible = false } = {}) {
  const modal = useAppModal()
  const router = hasInjectionContext() ? inject(routerKey, undefined) : undefined

  /** 删除确认 */
  async function deleteConfirm(content: string) {
    return modal.confirm({
      title: '删除文件',
      keepPreviousVisible,
      content,
      confirmText: '删除',
      confirmColor: 'error',
    })
  }

  /** 执行删除请求并同步后台任务 */
  async function executeDelete(pid: string, items: readonly DeleteTarget[], allowRetry: boolean): Promise<boolean> {
    const fids = Object.fromEntries(
      items.map(({ id }, index) => [`fid[${index}]`, id]),
    )
    const title = items.length === 1 && items[0]?.name
      ? `删除「${items[0].name}」`
      : `删除 ${items.length} 项`
    const task = backgroundTasks.create({
      kind: 'delete',
      title,
      initialProgress: { type: 'indeterminate' },
      stage: '移入回收站',
    })
    const retry = allowRetry
      ? async () => {
        task.dismiss()
        await executeDelete(pid, items, true)
      }
      : undefined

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
    const targets = items.map(item => ({ id: getFilesItemId(item), name: item.n }))
    const confirm = await deleteConfirm(`确定删除所选的 ${targets.length} 项吗？`)
    if (!confirm) {
      return false
    }
    onConfirm?.()
    return executeDelete(pid, targets, true)
  }

  return {
    deleteBatch,
    deleteConfirm,
    /** 需要在确认后核验权限的来源须从原入口重试。 */
    deleteVerified: (pid: string, targets: readonly DeleteTarget[]) => executeDelete(pid, targets, false),
  }
}
