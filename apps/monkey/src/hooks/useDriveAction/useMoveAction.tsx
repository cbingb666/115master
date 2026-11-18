import type { Share } from '@115master/drive115'
import { promise } from '@115master/utils'
import { hasInjectionContext, inject, ref } from 'vue'
import { driveMoveKey } from '@/app/driveMoves'
import { useAppModal } from '@/app/modal'
import { useFileBrowserDialog, useToast } from '@/components'
import { drive115 } from '@/utils/drive115Instance'
import { getFileIds } from './helpers'

/** 移动操作 */
export function useMoveAction() {
  const modal = useAppModal()
  const toast = useToast()
  const fileBrowser = useFileBrowserDialog()
  const moved = hasInjectionContext() ? inject(driveMoveKey, undefined) : undefined

  /** 移动对话框 */
  async function moveDialog(defaultpid: string, items: Share.Entity.FilesItem[] = []): Promise<string | false> {
    const exclude = items.filter(item => item.fc === 0).map(item => item.cid)
    const result = await fileBrowser.pick({
      intent: 'move',
      initialCid: defaultpid ?? '0',
      ...(exclude.length ? { exclude } : {}),
    })
    return result ? result.cid : false
  }

  /** 获取移动进度（最大 100 次 ≈ 5 分钟，超限判定失败） */
  async function moveGetProgress(move_proid: string, retries = 100): Promise<number> {
    if (retries <= 0)
      throw new Error('移动进度查询超时')
    const res = await drive115.file.getFilesMoveProgress({
      move_proid,
    })
    if (res.progress === 100)
      return res.progress
    await promise.promiseDelay(3000)
    return moveGetProgress(move_proid, retries - 1)
  }

  /** 移动核心 */
  async function moveCore(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
    const fileIds = getFileIds(items)
    const fids = Object.fromEntries(
      fileIds.map((val, index) => [`fid[${index}]`, val]),
    )
    const move_proid = Date.now().toString()
    const res = await drive115.file.moveFiles({
      pid,
      ...fids,
      move_proid,
    })
    if (res.state) {
      try {
        const progress = await moveGetProgress(move_proid)
        if (progress === 100) {
          await moved?.({ items, destination: pid })
          return Promise.resolve(true)
        }
      }
      catch {
        toast.error('移动超时，请稍后刷新确认')
        return Promise.resolve(false)
      }
    }
    else {
      await modal.alert({
        title: '提示',
        content: res.message,
      })
    }

    return Promise.resolve(false)
  }

  /** 移动批量 */
  async function moveBatch(defaultPid: string, items: Share.Entity.FilesItem[]): Promise<{ success: boolean, pid: string }> {
    const pid = await moveDialog(defaultPid, items)
    if (!pid) {
      return { success: false, pid: '' }
    }
    const success = await moveCore(pid, items)
    return { success, pid }
  }

  /** 拖拽移动 */
  async function dragMove(
    cid: string,
    originItems: Share.Entity.FilesItem[],
    onConfirm?: () => void,
  ) {
    const confirmed = await modal.confirm({
      title: '确认移动',
      content: originItems.length === 1
        ? () => (
            <p>
              确定将“
              <bdi class="app-file-name-wrap">{originItems[0].n}</bdi>
              ”移动到目标文件夹吗？
            </p>
          )
        : `确定将选中的 ${originItems.length} 项移动到目标文件夹吗？`,
      confirmText: '移动',
    })
    if (!confirmed)
      return false

    onConfirm?.()
    return moveCore(cid, originItems)
  }

  /** 提到上级 */
  async function improve(
    items: Share.Entity.FilesItem[],
    prevLevelId: string,
    folder?: Pick<Share.Entity.PathItem, 'cid' | 'name'>,
  ): Promise<{ success: boolean, removed: boolean }> {
    if (!items.length)
      return { success: false, removed: false }

    /** 现有目录数据没有官方特殊目录标记，按名称保守保护。 */
    const special = folder && ['云下载', '最近接收'].includes(folder.name)
    const disabled = !folder?.name || folder.cid === '0' || folder.cid === prevLevelId || special
    const remove = ref(!disabled)
    const confirmed = await modal.confirm({
      title: '提到上级',
      content: () => (
        <div class="space-y-5">
          <p class="text-base-content/80">将所选文件提升到上级目录，确定提升吗？</p>
          <div class="border-base-content/10 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-t pt-4">
            <label class="contents">
              <input
                type="checkbox"
                class="checkbox checkbox-sm mt-0.5 rounded-sm"
                checked={remove.value}
                disabled={disabled}
                onChange={event => remove.value = (event.target as HTMLInputElement).checked}
              />
              <span class="min-w-0 space-y-1">
                <span class="block font-medium">提升成功后删除原文件夹</span>
                {folder?.name && <span dir="auto" class="text-base-content/60 app-file-name-wrap block text-sm">{folder.name}</span>}
              </span>
            </label>
            {disabled
              ? <p class="text-base-content/50 col-start-2 text-xs leading-relaxed">{special ? '115 特殊文件夹不允许自动删除。' : '无法确认可删除的原文件夹，已禁用自动删除。'}</p>
              : <p class="text-warning col-start-2 text-xs leading-relaxed">勾选后，原文件夹及其中的剩余内容将一并移入回收站。</p>}
          </div>
        </div>
      ),
    })
    if (!confirmed || !await moveCore(prevLevelId, items))
      return { success: false, removed: false }

    if (disabled || !remove.value || !folder)
      return { success: true, removed: false }

    const removed = await drive115.file.deleteFiles({ 'pid': prevLevelId, 'fid[0]': folder.cid })
      .then(result => result.state, () => false)
    if (!removed)
      toast.error('文件已提到上级，但原文件夹删除失败，请刷新确认')
    if (removed)
      await moved?.({ items: [], destination: prevLevelId, removed: folder.cid })
    return { success: true, removed }
  }

  return {
    moveDialog,
    moveBatch,
    dragMove,
    improve,
  }
}
