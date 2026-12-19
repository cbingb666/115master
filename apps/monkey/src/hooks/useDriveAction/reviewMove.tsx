import type { Share } from '@115master/drive115'
import type { AppModalService } from '@/app/modal'
import { ALL_FILES_LABEL } from '@/constants'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'

export interface MoveScope {
  current: () => boolean
  signal: AbortSignal
}

export async function moveDestination(cid: string, items: Share.Entity.FilesItem[], signal: AbortSignal) {
  if (!/^\d+$/.test(cid) || items.some(item => getFilesItemId(item) === cid || getFilesItemParent(item) === cid))
    return
  if (cid === '0')
    return ALL_FILES_LABEL
  const response = await drive115.file.getFileInfo({ cid }, signal).catch(() => undefined)
  const info = response?.data
  if (!response?.state || !info || info.file_id !== cid || info.file_category !== 0 || info.availability_state || !info.file_name)
    return
  const folders = new Set(items.filter(item => item.fc === 0).map(getFilesItemId))
  if (folders.size && (!info.paths || info.paths.some(path => folders.has(path.file_id))))
    return
  const path = [...(info.paths ?? []).map(item => item.file_name), info.file_name].join(' / ')
  return `${path}（ID ${cid}）`
}

export async function confirmMove(modal: AppModalService, label: string, items: Share.Entity.FilesItem[], signal: AbortSignal) {
  const dialog = modal.open({
    title: '确认移动',
    content: () => (
      <div class="space-y-3">
        <p class="app-file-name-wrap">
          {`将以下 ${items.length} 项移动到 `}
          <bdi>{label}</bdi>
        </p>
        <ul class="max-h-[40dvh] space-y-1 overflow-y-auto text-sm">
          {items.map(item => <li key={getFilesItemId(item)} class="app-file-name-wrap"><bdi>{item.n}</bdi></li>)}
        </ul>
      </div>
    ),
    confirmText: '移动',
  })
  signal.addEventListener('abort', dialog.destroy, { once: true })
  try {
    const outcome = await dialog.closed
    return !signal.aborted && outcome.reason === 'confirm'
  }
  finally {
    signal.removeEventListener('abort', dialog.destroy)
  }
}

/** 整批轮询不含逐项结果。用同一 ID 的当前父目录核对，未知项不能按失败自动重发。 */
export async function reconcileMove(cid: string, items: Share.Entity.FilesItem[], signal: AbortSignal) {
  const moved: Share.Entity.FilesItem[] = []
  let unknown = 0
  let index = 0
  async function check() {
    while (index < items.length && !signal.aborted) {
      const item = items[index++]
      const id = getFilesItemId(item)
      const result = await drive115.file.getFileInfo({ cid: id }, signal).catch(() => undefined)
      const info = result?.data
      if (!result?.state || !info || info.file_id !== id || info.availability_state || info.file_category !== item.fc)
        unknown++
      else if (info.parent_id === cid)
        moved.push(item)
      else if (info.parent_id !== getFilesItemParent(item))
        unknown++
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, check))
  return { moved, unknown }
}
