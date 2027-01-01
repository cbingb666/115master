import type { ActionMenuItem } from '@115master/ui'
import type { Ref } from 'vue'
import type { DriveStore } from '@/store/driveList'
import { useToast } from '@115master/ui'
import { promise } from '@115master/utils'
import { computed, inject, onScopeDispose, watch } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import { requestDriveListFocus } from '@/app/driveListFocus'
import { useAppModal } from '@/app/modal'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useLockFn } from '@/hooks/useLockFn'
import { I } from '@/icons'
import { historySessionSignal, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { actionIcon } from '@/utils/action'
import { currentFolder, verifyFolder } from './currentFolder'

export function useDeleteCurrentFolder(store: DriveStore, account: Ref<string>): ActionMenuItem {
  const router = useRouter()
  const history = inject(driveHistoryKey, undefined)
  const modal = useAppModal()
  const toast = useToast()
  const { deleteVerified } = useDeleteAction()
  const target = computed(() => {
    const { keyword, type, suffix, date, star, tags } = store.query
    if (!store.active || store.route.name !== 'drive' || store.nav.area !== 'all'
      || keyword || type || suffix || date || star || tags || store.loading || store.refreshing || store.error) {
      return
    }
    return currentFolder(account.value, store.nav.cid, store.path)
  })
  let pending: AbortController | undefined
  const cancel = () => pending?.abort()
  watch([target, historySessionSignal, () => store.route.fullPath], cancel, { flush: 'sync' })
  onScopeDispose(cancel)

  const remove = useLockFn(async () => {
    const folder = target.value
    if (!folder)
      return
    pending = new AbortController()
    const { signal } = pending
    let verified: Awaited<ReturnType<typeof verifyFolder>>
    const dialog = modal.open({
      title: '删除上级目录',
      content: () => (
        <div class="app-file-name-wrap space-y-3">
          <p>
            确定将当前文件夹「
            <bdi>{folder.name}</bdi>
            」及其全部内容移入回收站吗？
          </p>
          <p class="ui-text-muted text-sm"><bdi>{folder.path.map(item => item.name).join(' / ')}</bdi></p>
        </div>
      ),
      confirmText: '删除整个文件夹',
      confirmColor: 'error',
      confirmOnEnter: false,
      onConfirm: async () => {
        const user = await verifyHistoryAccount()
        if (signal.aborted || user?.uid !== folder.uid)
          return
        await promise.promiseDelay(1000)
        verified = await verifyFolder(folder, signal).catch(() => undefined)
        if (verified)
          await promise.promiseDelay(1000)
      },
    })
    signal.addEventListener('abort', dialog.destroy, { once: true })
    try {
      const outcome = await dialog.closed
      if (signal.aborted || outcome.reason !== 'confirm')
        return
      if (!verified) {
        toast.error('无法核实账号或文件夹位置，未删除。请刷新后重试。')
        return
      }
      if (!await deleteVerified(folder.parent, [folder]) || signal.aborted)
        return
      history?.discardDirectory(folder.parent)
      await promise.promiseDelay(1000)
      if (signal.aborted)
        return
      const { focus } = verified
      const failure = await router.replace({
        name: 'drive',
        params: { cid: folder.parent === '0' ? '' : folder.parent },
        query: focus ? { locate: focus, locateKind: 'folder', focus: '1' } : {},
      })
      if (!failure && !focus)
        requestDriveListFocus(router.currentRoute.value.fullPath)
    }
    finally {
      signal.removeEventListener('abort', dialog.destroy)
      pending = undefined
    }
  })
  return {
    id: 'delete-current-folder',
    label: '删除上级目录',
    leading: actionIcon(I.DELETE_FOLDER),
    tone: 'destructive',
    visible: () => !!target.value,
    onSelect: remove,
  }
}
