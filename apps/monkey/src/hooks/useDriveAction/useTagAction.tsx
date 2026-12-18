import type { Share } from '@115master/drive115'
import type { FileTagChange, FileTagInput } from '@/utils/fileTag'
import { Core } from '@115master/drive115'
import { Button, formatFileNameListSummary } from '@115master/ui'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { backgroundTasks } from '@/backgroundTasks'
import TagFilterOptions from '@/components/TagFilterSelector/TagFilterOptions'
import { useToast } from '@/components/Toast'
import { useTagManagement } from '@/hooks/useTagManagement'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useTagStore } from '@/store/tagList'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'
import { intersectTagIds, resolveFileTagChanges } from '@/utils/fileTag'

/** 单个失败项：文件 id + 归一化错误（保留 action 用于 UI 行为分派） */
interface TagApplyFailure {
  id: string
  error: Core.Drive115Error
}

export interface TagActionOptions {
  /** 非 Drive 页面在标签写入成功后同步自身数据。 */
  onApplied?: (successful: readonly FileTagChange[]) => Promise<void> | void
}

/**
 * 「打标签」文件操作。
 *
 * 在文件列表右键对选中文件（单 / 批、文件 / 文件夹）增量增删已有标签：
 * 弹窗初始勾选为选中文件标签交集，确认后客户端 diff 出每文件目标标签集，
 * 逐文件全量写回（`setFileLabels`），其余标签保留。批量用 `Promise.allSettled`
 * 聚合；成功后刷新调用方文件数据（Drive 默认局部更新列表），仅失败时 toast 提示，
 * Drive 中把失败项重新勾选便于重试。auth 类错误升级 dialog（US 14 行动指引）。
 */
export function useTagAction(options: TagActionOptions = {}) {
  const modal = useAppModal()
  const toast = useToast()
  const tagStore = useTagStore()
  const commands = useTagManagement()
  const drive = options.onApplied ? undefined : useDriveStore()
  const applyingIds = new Set<string>()

  function fileSnapshots(items: Share.Entity.FilesItem[]): FileTagInput[] {
    return items.map(item => ({
      id: getFilesItemId(item),
      tagIds: (item.fl ?? []).map(tag => tag.id).filter(id => !tagStore.deletedIds.has(id)),
    }))
  }

  /** 单文件写回；失败抛 `Drive115Error`（经 `handle()` 边界归一，保留 action 分类） */
  async function applyOne(fileId: string, labelIds: string[]) {
    const res = await drive115.tag.setFileLabels(fileId, labelIds)
    if (!res.state)
      throw new Core.Drive115Error(res.message || '打标签失败', Core.Drive115ErrorCode.Unknown)
  }

  /** 并发写回所有变更；返回失败项（成功项已生效） */
  async function applyAll(
    changes: FileTagChange[],
    onProgress?: (completed: number, total: number) => void,
  ): Promise<TagApplyFailure[]> {
    let completed = 0
    const total = changes.length
    const results = await Promise.allSettled(
      changes.map(async (change) => {
        try {
          await applyOne(change.fileId, change.labelIds)
        }
        finally {
          completed += 1
          onProgress?.(completed, total)
        }
      }),
    )
    return results.flatMap((r, i) =>
      r.status === 'rejected'
        ? [{ id: changes[i]!.fileId, error: Core.toDrive115Error(r.reason) }]
        : [],
    )
  }

  /** UI 行为分派：relogin / verify 升级 dialog，其余 toast */
  async function reportError(e: unknown) {
    const err = Core.toDrive115Error(e)
    if (err.action === 'relogin' || err.action === 'verify') {
      await modal.alert({ title: '提示', content: err.message, keepPreviousVisible: true })
      return
    }
    toast.error(err.message)
  }

  /** 失败反馈：仅在有失败项时 toast（部分失败含名称 / 全失败），全成功靠 UI 徽章 */
  function reportBatch(failedIds: string[], nameById: Map<string, string>) {
    if (failedIds.length === 0)
      return
    const names = formatFileNameListSummary(failedIds.map(id => nameById.get(id) ?? id))
    toast.error(`${failedIds.length} 个文件打标签失败：${names}`)
  }

  /** 结果反馈：auth 类错误升级 dialog 给行动指引；否则仅失败时 toast */
  async function reportResult(failed: TagApplyFailure[], nameById: Map<string, string>) {
    const authError = failed.find(f => f.error.action === 'relogin' || f.error.action === 'verify')
    if (authError) {
      await modal.alert({ title: '提示', content: authError.error.message, keepPreviousVisible: true })
      return
    }
    reportBatch(failed.map(f => f.id), nameById)
  }

  /** 失败项按 id 重新勾选（按 id 在当前列表中匹配） */
  function reselectFailed(failedIds: string[]) {
    if (!drive)
      return
    const idSet = new Set(failedIds)
    drive.items
      .filter(item => idSet.has(getFilesItemId(item)))
      .forEach(item => drive.selection.toggle(item, true))
  }

  async function applyChanges(
    items: Share.Entity.FilesItem[],
    changes: FileTagChange[],
    commit = drive?.beginMutation(),
    onProgress?: (completed: number, total: number) => void,
  ): Promise<{ failed: TagApplyFailure[], successful: FileTagChange[] }> {
    // setFileLabels 全量替换标签；同一页面不能用旧快照覆盖尚未完成的写入。
    if (changes.some(change => applyingIds.has(change.fileId)))
      throw new Error('部分文件正在更新标签，请稍后重试')
    changes.forEach(change => applyingIds.add(change.fileId))
    try {
      const failed = await applyAll(changes, onProgress)
      const failedIds = new Set(failed.map(f => f.id))
      await reportResult(failed, new Map(items.map(item => [getFilesItemId(item), item.n])))

      const successful = changes.filter(change => !failedIds.has(change.fileId))
      if (successful.length === 0)
        return { failed, successful }
      if (options.onApplied) {
        await options.onApplied(successful)
        return { failed, successful }
      }
      const applied = await commit?.(successful.map(change => ({
        id: change.fileId,
        patch: {
          fl: change.labelIds.filter(id => !tagStore.deletedIds.has(id)).flatMap((id) => {
            const tag = tagStore.tags.find(tag => tag.id === id)
            const original = items.find(item => getFilesItemId(item) === change.fileId)?.fl?.find(tag => tag.id === id)
            return tag
              ? [{
                  id,
                  name: tag.name,
                  color: tag.color,
                  sort: String(tag.sort),
                  create_time: tag.createTime ?? 0,
                  update_time: tag.updateTime ?? 0,
                }]
              : original ? [original] : []
          }),
        },
      })))
      if (applied && failedIds.size > 0)
        reselectFailed([...failedIds])
      return { failed, successful }
    }
    finally {
      changes.forEach(change => applyingIds.delete(change.fileId))
    }
  }

  /** 投放到标签时仅追加该标签，保留每个文件或文件夹的其他标签。 */
  async function addTag(items: Share.Entity.FilesItem[], tagId: string): Promise<void> {
    if (!tagId || items.length === 0 || tagStore.deletedIds.has(tagId))
      return
    const files = fileSnapshots(items)
    const checked = intersectTagIds(files)
    checked.add(tagId)
    const changes = resolveFileTagChanges(files, checked)
    if (changes.length === 0)
      return

    const tagName = tagStore.tags.find(tag => tag.id === tagId)?.name
    const title = tagName
      ? `添加标签「${tagName}」`
      : `批量打标签（${changes.length} 项）`
    const task = backgroundTasks.create({
      kind: 'tag',
      title,
      initialProgress: { type: 'count', completed: 0, total: changes.length },
      stage: `0 / ${changes.length}`,
    })

    try {
      const { failed, successful } = await applyChanges(items, changes, undefined, (completed, total) => {
        task.setProgress({ type: 'count', completed, total }, `${completed} / ${total}`)
      })
      if (failed.length === 0) {
        task.succeed(`已为 ${successful.length} 项添加标签`)
        return
      }
      const failedIdSet = new Set(failed.map(f => f.id))
      const failedItems = items.filter(item => failedIdSet.has(getFilesItemId(item)))
      const retryFailed = failedItems.length > 0
        ? async () => {
          task.dismiss()
          await addTag(failedItems, tagId)
        }
        : undefined
      if (successful.length > 0) {
        task.partial(`${successful.length} 项成功，${failed.length} 项失败`, {
          action: retryFailed
            ? {
                label: '重试失败项',
                tone: 'primary',
                onClick: retryFailed,
              }
            : undefined,
        })
      }
      else {
        task.fail(failed[0]!.error, {
          retry: retryFailed,
        })
      }
    }
    catch (error) {
      task.fail(error)
      await reportError(error)
    }
  }

  async function tagBatch(items: Share.Entity.FilesItem[]): Promise<void> {
    const commit = drive?.beginMutation()
    let checked = intersectTagIds(fileSnapshots(items))
    const initialIds = [...checked]
    let submitting = false

    /** 应用回调：返回 false 阻止关闭（无变化 / 提交中 / 失败时保留 dialog） */
    async function onConfirm(): Promise<false | void> {
      if (submitting)
        return false
      const activeFiles = fileSnapshots(items)
      const activeChecked = new Set([...checked].filter(id => !tagStore.deletedIds.has(id)))
      const changes = resolveFileTagChanges(activeFiles, activeChecked)
      if (changes.length === 0)
        return false
      submitting = true
      try {
        await applyChanges(items, changes, commit)
      }
      catch (e) {
        await reportError(e)
        return false
      }
      finally {
        submitting = false
      }
    }

    modal.open({
      title: '打标签',
      closeOnBackdrop: true,
      history: true,
      confirmText: '应用',
      cancelText: '取消',
      content: () => (
        <TagFilterOptions
          class="tag-filter--picker"
          value={initialIds}
          actions={false}
          clearableSearch
          onUpdateValue={ids => checked = new Set(ids)}
          onManage={() => router.push('/tags')}
        >
          {{
            headerActions: () => (
              <Button
                class="shrink-0 sm:rounded-lg"
                variant="soft"
                size="sm"
                aria-label="新建标签"
                title="新建标签"
                onClick={() => commands.open()}
              >
                <Icon name={I.PLUS} size="sm" />
              </Button>
            ),
          }}
        </TagFilterOptions>
      ),
      onConfirm,
    })
  }

  return { tagBatch, addTag }
}
