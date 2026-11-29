import type { Share } from '@115master/drive115'
import type { DriveRating } from '@/app/driveRatings'
import type { RenameFormHandle } from '@/components/RenameForm/RenameForm'
import { Api } from '@115master/drive115'
import { hasInjectionContext, inject, ref, shallowRef } from 'vue'
import { driveRatingKey } from '@/app/driveRatings'
import { useAppModal } from '@/app/modal'
import FileRating from '@/components/FileRating/FileRating'
import RenameForm from '@/components/RenameForm/RenameForm'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'
import { composeRenamedName, getFileIds, splitRenameName } from './helpers'

export function useFileAction({ keepPreviousVisible = false } = {}) {
  const modal = useAppModal()
  const publishRating = hasInjectionContext() ? inject(driveRatingKey, undefined) : undefined

  /** 置顶批量 */
  async function topBatch(items: Share.Entity.FilesItem[]): Promise<boolean> {
    const hasTop = items.some(item => item.is_top === 1)
    const top = hasTop ? 0 : 1
    const fileIds = getFileIds(items)
    const res = await drive115.file.topFiles({
      file_id: fileIds.join(','),
      top,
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

  async function starBatch(items: Share.Entity.FilesItem[]): Promise<boolean> {
    const hasStar = items.some(item => item.m === 1 || item.m === '1')
    const star = hasStar ? Api.FileApi.Req.MarkStatus.Unmark : Api.FileApi.Req.MarkStatus.Mark
    const fileIds = getFileIds(items)
    const res = await drive115.file.starFiles({
      file_id: fileIds,
      star,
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

  async function saveRating(rating: DriveRating): Promise<{ success: true } | { success: false, message: string }> {
    const fallbackMessage = '保存评分失败，请重试。'
    try {
      const res = await drive115.file.scoreFiles({ file_id: rating.id, score: rating.score })
      if (!res.state)
        return { success: false, message: res.message || fallbackMessage }
    }
    catch {
      return { success: false, message: fallbackMessage }
    }

    void publishRating?.(rating)
    return { success: true }
  }

  async function rateFile({ id, name, score }: DriveRating & { name: string }, onSaved?: (rating: DriveRating) => void): Promise<void> {
    const draft = ref(score)
    const error = ref('')
    const busy = ref(false)

    function edit(value: DriveRating['score']) {
      draft.value = value
      error.value = ''
    }

    const dialog = modal.open({
      title: '评分',
      size: 'sm',
      keepPreviousVisible,
      immersive: false,
      confirmText: '保存',
      confirmOnEnter: false,
      initialFocus: `[data-file-rating] input[value="${score || 1}"]`,
      content: () => (
        <div class="flex min-w-0 flex-col items-center gap-2">
          <p class="ui-text-muted max-w-full truncate text-sm" title={name}>{name}</p>
          <FileRating editable score={draft.value} size="lg" disabled={busy.value} onChange={edit} />
          {error.value && <p class="text-error text-sm" role="alert">{error.value}</p>}
        </div>
      ),
      onConfirm: async () => {
        if (draft.value === score)
          return
        const rating = { id, score: draft.value }
        busy.value = true
        error.value = ''
        try {
          const result = await saveRating(rating)
          if (!result.success) {
            error.value = result.message
            return false
          }
          onSaved?.(rating)
        }
        finally {
          busy.value = false
        }
      },
    })
    await dialog.closed
  }

  /** 重命名；成功返回新文件名，失败/取消返回 false */
  async function renameItem(item: Share.Entity.FilesItem): Promise<string | false> {
    const original = { fc: item.fc, n: item.n }
    const { name, extension } = splitRenameName(original)
    const input = ref(name)
    const error = ref('')
    const invalid = ref(false)
    const busy = ref(false)
    const editor = shallowRef<RenameFormHandle>()
    let renamed: string | false = false
    const fid = getFilesItemId(item)

    async function submit() {
      if (busy.value)
        return false
      error.value = ''
      invalid.value = false
      if (!input.value.trim() || /[\r\n]/.test(input.value)) {
        invalid.value = true
        error.value = !input.value.trim()
          ? (item.fc === 0 ? '文件夹名称不能为空' : '文件名不能为空')
          : '名称不能包含换行。'
        editor.value?.element?.focus()
        return false
      }
      if (input.value === name)
        return

      busy.value = true
      try {
        const fullName = composeRenamedName(original, input.value)
        const res = await drive115.file.batchRenameFiles({
          [`files_new_name[${fid}]`]: fullName,
        })
        if (!res.state) {
          error.value = res.message || '保存失败，请重试。'
          return false
        }
        const actualName = 'data' in res && res.data && typeof res.data === 'object' && fid in res.data
          ? Reflect.get(res.data, fid)
          : undefined
        renamed = typeof actualName === 'string' && actualName ? actualName : fullName
      }
      catch {
        error.value = '保存失败，请重试。'
        return false
      }
      finally {
        busy.value = false
      }
    }

    const instance = modal.open({
      label: item.fc === 0 ? '重命名文件夹' : '重命名',
      keepPreviousVisible,
      immersive: false,
      initialFocus: () => editor.value?.element,
      showConfirm: false,
      showCancel: false,
      confirmOnEnter: false,
      content: () => (
        <RenameForm
          ref={editor}
          name={input.value}
          extension={extension}
          folder={item.fc === 0}
          busy={busy.value}
          error={error.value}
          invalid={invalid.value}
          retry={!!error.value && !invalid.value}
          onCancel={() => instance.close()}
          onInput={(value) => {
            input.value = value
            error.value = ''
            invalid.value = false
          }}
          onSubmit={async () => {
            if (busy.value)
              return
            // 键盘提交走同一保存流程，成功后才关闭。
            if (await submit() !== false)
              instance.close()
          }}
        />
      ),
      get closeOnEscape() { return !busy.value },
      get closeOnBackdrop() { return !busy.value },
      get closeOnSwipe() { return !busy.value },
    })
    await instance.closed
    return renamed
  }

  /** 新建文件夹 */
  async function newFolder(pid: string = '0', defaultValue: string = ''): Promise<boolean> {
    const dialogRes = await modal.prompt({
      title: '新建文件夹',
      size: 'sm',
      keepPreviousVisible,
      inputLabel: '文件夹名称',
      inputClass: 'app-field-soft',
      defaultValue,
      placeholder: '请输入文件夹名称',
      inputType: 'text',
      required: true,
      maxLength: 256,
    })

    if (dialogRes) {
      const res = await drive115.file.addFolder({
        pid,
        cname: dialogRes,
      })
      if (res.state) {
        return Promise.resolve(true)
      }
      else {
        await modal.alert({
          title: '提示',
          content: res.message,
          keepPreviousVisible,
        })

        return newFolder(pid, dialogRes)
      }
    }

    return Promise.resolve(false)
  }

  return {
    topBatch,
    starBatch,
    rateFile,
    saveRating,
    renameItem,
    newFolder,
  }
}
