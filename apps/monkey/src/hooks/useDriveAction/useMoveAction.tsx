import type { Share } from '@115master/drive115'
import type { MoveScope } from './reviewMove'
import type { BackgroundTaskAction, BackgroundTaskHandle } from '@/backgroundTasks'
import { useToast } from '@115master/ui'
import { promise } from '@115master/utils'
import { hasInjectionContext, inject, ref } from 'vue'
import { routerKey } from 'vue-router'
import { driveMoveKey } from '@/app/driveMoves'
import { useAppModal } from '@/app/modal'
import { backgroundTasks } from '@/backgroundTasks'
import { useFileBrowserDialog } from '@/components'
import { useLockFn } from '@/hooks/useLockFn'
import { drive115 } from '@/utils/drive115Instance'
import { getFileIds } from './helpers'
import { confirmMove, moveDestination, reconcileMove } from './reviewMove'

function formatMoveTitle(prefix: string, items: Share.Entity.FilesItem[]): string {
  if (items.length === 1 && items[0]?.n)
    return `${prefix}「${items[0].n}」`
  return `${prefix} ${items.length} 项`
}

/** 移动操作 */
export function useMoveAction() {
  const modal = useAppModal()
  const toast = useToast()
  const fileBrowser = useFileBrowserDialog()
  const moved = hasInjectionContext() ? inject(driveMoveKey, undefined) : undefined
  const router = hasInjectionContext() ? inject(routerKey, undefined) : undefined

  function createDestinationAction(task: BackgroundTaskHandle, pid: string): BackgroundTaskAction | undefined {
    if (!router)
      return undefined
    return {
      label: '前往目标目录',
      tone: 'primary',
      onClick: () => {
        task.dismiss()
        void router.push({ name: 'drive', params: { cid: pid === '0' ? '' : pid } })
      },
    }
  }

  /** 移动对话框 */
  async function moveDialog(defaultpid: string, items: Share.Entity.FilesItem[] = [], signal?: AbortSignal): Promise<string | false> {
    const exclude = items.filter(item => item.fc === 0).map(item => item.cid)
    const result = await fileBrowser.pick({
      intent: 'move',
      signal,
      initialCid: defaultpid ?? '0',
      ...(exclude.length ? { exclude } : {}),
    })
    return result ? result.cid : false
  }

  /** 获取移动进度（最大 100 次 ≈ 5 分钟，超限判定失败） */
  async function moveGetProgress(
    move_proid: string,
    onProgress?: (progress: number) => void,
    retries = 100,
    signal?: AbortSignal,
  ): Promise<number> {
    if (retries <= 0 || signal?.aborted)
      throw new Error('移动进度查询超时')
    const res = await drive115.file.getFilesMoveProgress({
      move_proid,
    })
    onProgress?.(res.progress)
    if (res.progress === 100)
      return res.progress
    await promise.promiseDelay(3000)
    return moveGetProgress(move_proid, onProgress, retries - 1, signal)
  }

  async function submitMove(pid: string, items: Share.Entity.FilesItem[], onProgress: (progress: number) => void, signal?: AbortSignal) {
    const fileIds = getFileIds(items)
    const fids = Object.fromEntries(
      fileIds.map((val, index) => [`fid[${index}]`, val]),
    )
    const move_proid = Date.now().toString()
    const response = await drive115.file.moveFiles({ pid, ...fids, move_proid })
    if (!response.state)
      throw new Error(response.message || '移动失败')
    try {
      await moveGetProgress(move_proid, onProgress, 100, signal)
    }
    catch {
      throw new Error('移动超时，请稍后刷新确认')
    }
  }

  /** 执行移动请求与进度轮询 */
  async function executeMove(
    pid: string,
    items: Share.Entity.FilesItem[],
    task: BackgroundTaskHandle,
    onProgress: (progress: number) => void,
    retry?: () => void | Promise<void>,
  ): Promise<boolean> {
    try {
      await submitMove(pid, items, onProgress)
      await moved?.({ items, destination: pid })
      return true
    }
    catch (error) {
      task.fail(error, { retry })
      return false
    }
  }

  const reviewMove = useLockFn(async (scope: MoveScope, origin: string, source: Share.Entity.FilesItem[], destination?: string) => {
    const { signal } = scope
    const items = source.map(item => ({ ...item }))
    if (!items.length || signal.aborted || !scope.current())
      return
    const pid = destination ?? await moveDialog(origin, items, signal)
    if (!pid || signal.aborted || !scope.current())
      return
    const label = await moveDestination(pid, items, signal)
    if (signal.aborted || !scope.current())
      return
    if (!label) {
      toast.error('目标文件夹不可用')
      return
    }
    if (!await confirmMove(modal, label, items, signal) || !scope.current())
      return
    const verified = await moveDestination(pid, items, signal)
    if (signal.aborted || !scope.current())
      return
    if (verified !== label) {
      toast.error('移动目标已变更，请重新确认')
      return
    }

    const task = backgroundTasks.create({
      kind: 'move',
      title: formatMoveTitle('移动', items),
      initialProgress: { type: 'percent', percent: 0 },
    })
    signal.addEventListener('abort', task.dismiss, { once: true })
    let uncertain = false
    try {
      await submitMove(pid, items, percent => task.setProgress({ type: 'percent', percent }), signal)
    }
    catch {
      uncertain = true
    }
    task.setProgress({ type: 'percent', percent: 100 }, '核对移动结果')
    const result = await reconcileMove(pid, items, signal)
    if (signal.aborted)
      return
    const count = result.moved.length
    if (count)
      await moved?.({ items: result.moved, destination: pid })
    if (signal.aborted)
      return
    if (count === items.length)
      task.succeed('移动完成', { action: createDestinationAction(task, pid) })
    else if (uncertain || result.unknown)
      task.partial('移动结果待核对', { detail: `已确认移动 ${count} 项，请刷新源和目标目录核对其余文件` })
    else if (count)
      task.partial(`已移动 ${count} 项，${items.length - count} 项失败`)
    else
      task.fail('移动失败')
    return { pid, items: result.moved }
  })

  /** 移动核心 */
  async function moveCore(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
    const task = backgroundTasks.create({
      kind: 'move',
      title: formatMoveTitle('移动', items),
      initialProgress: { type: 'percent', percent: 0 },
    })
    const retry = async () => {
      task.dismiss()
      await moveCore(pid, items)
    }
    const success = await executeMove(pid, items, task, (percent) => {
      task.setProgress({ type: 'percent', percent })
    }, retry)
    if (success) {
      task.succeed('移动完成', {
        action: createDestinationAction(task, pid),
      })
    }
    return success
  }

  /** 移动批量 */
  async function moveBatch(
    defaultPid: string,
    items: Share.Entity.FilesItem[],
    onConfirm?: () => void,
  ): Promise<{ success: boolean, pid: string }> {
    const pid = await moveDialog(defaultPid, items)
    if (!pid) {
      return { success: false, pid: '' }
    }
    onConfirm?.()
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
            <div class="max-h-32 overflow-y-auto">
              <p>
                确定将“
                <bdi class="app-file-name-wrap">{originItems[0].n}</bdi>
                ”移动到目标文件夹吗？
              </p>
            </div>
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
    onConfirm?: () => void,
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
                {folder?.name && <span dir="auto" class="text-base-content/60 app-file-name-wrap block max-h-32 overflow-y-auto text-sm">{folder.name}</span>}
              </span>
            </label>
            {disabled
              ? <p class="text-base-content/50 col-start-2 text-xs leading-relaxed">{special ? '115 特殊文件夹不允许自动删除。' : '无法确认可删除的原文件夹，已禁用自动删除。'}</p>
              : <p class="text-warning col-start-2 text-xs leading-relaxed">勾选后，原文件夹及其中的剩余内容将一并移入回收站。</p>}
          </div>
        </div>
      ),
    })
    if (!confirmed)
      return { success: false, removed: false }

    onConfirm?.()
    const willRemove = !disabled && remove.value && !!folder
    return executeImprove(items, prevLevelId, folder, willRemove)
  }

  async function executeImprove(
    items: Share.Entity.FilesItem[],
    prevLevelId: string,
    folder: Pick<Share.Entity.PathItem, 'cid' | 'name'> | undefined,
    willRemove: boolean,
  ): Promise<{ success: boolean, removed: boolean }> {
    const improveSteps = ['移动文件到上级目录', '删除原文件夹'] as const
    const task = backgroundTasks.create({
      kind: 'improve',
      title: formatMoveTitle('提到上级', items),
      initialProgress: willRemove
        ? { type: 'steps', current: 0, steps: improveSteps, stepPercent: 0 }
        : { type: 'percent', percent: 0 },
      stage: willRemove ? improveSteps[0] : undefined,
    })
    const retry = async () => {
      task.dismiss()
      await executeImprove(items, prevLevelId, folder, willRemove)
    }

    const moveOk = await executeMove(prevLevelId, items, task, (percent) => {
      if (willRemove)
        task.setProgress({ type: 'steps', current: 0, steps: improveSteps, stepPercent: percent }, improveSteps[0])
      else
        task.setProgress({ type: 'percent', percent })
    }, retry)
    if (!moveOk)
      return { success: false, removed: false }

    if (!willRemove || !folder) {
      task.succeed('已提到上级目录', {
        action: createDestinationAction(task, prevLevelId),
      })
      return { success: true, removed: false }
    }

    task.setProgress({ type: 'steps', current: 1, steps: improveSteps }, improveSteps[1])
    const removed = await drive115.file.deleteFiles({ 'pid': prevLevelId, 'fid[0]': folder.cid })
      .then(result => result.state, () => false)
    if (!removed) {
      toast.error('文件已提到上级，但原文件夹删除失败，请刷新确认')
      task.partial('文件已提到上级，但原文件夹删除失败', {
        detail: '请刷新后确认原文件夹状态',
      })
    }
    if (removed) {
      await moved?.({ items: [], destination: prevLevelId, removed: folder.cid })
      task.succeed('已提到上级并删除原文件夹', {
        action: createDestinationAction(task, prevLevelId),
      })
    }
    return { success: true, removed }
  }

  return {
    reviewMove,
    moveDialog,
    moveBatch,
    dragMove,
    improve,
  }
}
