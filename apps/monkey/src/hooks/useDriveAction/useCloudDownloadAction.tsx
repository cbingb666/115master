import type { Share } from '@115master/drive115'
import type { CloudDownloadNotice } from '@/components/CloudDownload/CloudDownload'
import { Core } from '@115master/drive115'
import { flyBadge, resolveDialogOrigin } from '@115master/ui'
import { ref, shallowRef } from 'vue'
import { useAppModal } from '@/app/modal'
import {
  CloudDownload,
  useFileBrowserDialog,
  useToast,
} from '@/components'
import CloudDownloadDestination from '@/components/CloudDownload/CloudDownloadDestination'
import CloudDownloadQuota from '@/components/CloudDownload/CloudDownloadQuota'
import TorrentDownload from '@/components/CloudDownload/TorrentDownload'
import { notifyOfflineTasksChanged } from '@/components/OfflineTasks/runtime'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { ToastContainer } from '@/components/Toast'
import { ALL_FILES_LABEL } from '@/constants'
import { useOfflineQuotaPackageInfoStore } from '@/store/offlineQuotaPackageInfo'
import { isDownloadLink } from '@/utils/downloadLink'
import { drive115 } from '@/utils/drive115Instance'
import { summarizeErrors } from './helpers'
import { useTorrentDownload } from './useTorrentDownload'

type Path = InstanceType<typeof CloudDownloadDestination>['$props']['path']

/** 离线下载操作 */
export function useCloudDownloadAction() {
  const modal = useAppModal()
  const toast = useToast()
  const fileBrowser = useFileBrowserDialog()
  const openPreferences = usePreferencesDialog()

  /** 目录选择对话框 */
  async function picker(
    pid: string,
    directory: ReturnType<typeof ref<{ cid: string, path: Path }>>,
    signal?: AbortSignal,
  ) {
    const result = await fileBrowser.pick({
      intent: 'save',
      initialCid: pid ?? '0',
      signal,
    })

    if (!result || signal?.aborted)
      return

    directory.value = {
      cid: result.cid,
      path: result.path,
    }
  }

  /** 提交离线任务 */
  async function submit(urls: string[], pid: string) {
    return drive115.offline.postOfflineAddUrls({
      ...Object.assign({}, ...urls.map((url, index) => ({ [`url[${index}]`]: url }))),
      wp_path_id: pid,
    })
  }

  /** 处理提交结果反馈 */
  function feedback(res: Awaited<ReturnType<typeof submit>>) {
    if (!res.state || !res.result || res.result.length === 0) {
      return {
        kind: 'error' as const,
        message: res.message || '添加离线任务失败',
      }
    }

    const success = res.result.filter(r => r.state).length
    const total = res.result.length

    if (success === total)
      return { kind: 'success' as const, count: success }

    if (success > 0) {
      const failed = res.result.filter(r => !r.state)
      return {
        kind: 'partial' as const,
        count: success,
        // r.error_msg: res.result[] 中的项是原始后端数据，未经 normalizeResponse 处理
        message: `已添加 ${success}/${total} 个任务。失败原因：${summarizeErrors(failed.map(r => r.error_msg))}`,
        urls: failed.map(r => r.url),
      }
    }

    return {
      kind: 'error' as const,
      // r.error_msg: res.result[] 中的项是原始后端数据，未经 normalizeResponse 处理
      message: `添加任务失败：${summarizeErrors(res.result.map(r => r.error_msg))}`,
    }
  }

  /** 离线下载 */
  async function cloudDownload(
    pid: string = '',
    path: Share.Entity.PathItem[] = [],
    urls: string = '',
    signal?: AbortSignal,
    notifySuccess: (message: string) => void = toast.success,
  ): Promise<boolean> {
    if (signal?.aborted)
      return false
    const input = ref(urls)
    const busy = ref(false)
    const linkError = ref('')
    const notice = shallowRef<CloudDownloadNotice>()
    const cloudDownloadRef = shallowRef<{ $el?: Node }>()
    function flyOfflineBadge(count: number) {
      flyBadge({
        origin: resolveDialogOrigin(cloudDownloadRef.value?.$el),
        target: '[data-offline-task-button]',
        surface: '[data-offline-task-shell]',
        badge: '[data-task-badge]',
        count,
      })
    }
    function reportError(message: string) {
      notice.value = { type: 'error', message }
    }
    const torrent = useTorrentDownload({ onError: reportError })
    const quota = useOfflineQuotaPackageInfoStore()

    // 打开后如果是根目录则默认选择云下载目录，否则保持原目录
    pid = pid === '0' ? '' : pid
    const isEmpty = pid === ''
    const target = isEmpty
      ? (await drive115.offline.getOfflineDownloadPath().catch(() => undefined))?.data?.[0]
      : undefined
    if (signal?.aborted) {
      torrent.dispose()
      return false
    }
    const defaultPid = target?.file_id || pid || '0'
    const defaultPath = isEmpty
      ? [
          {
            cid: '0',
            name: ALL_FILES_LABEL,
          },
          ...(target && target.file_id !== '0'
            ? [{
                cid: target.file_id,
                name: target.file_name,
              }]
            : []),
        ]
      : path.map(item => item.cid === '0' ? { ...item, name: ALL_FILES_LABEL } : item)

    const directory = ref<{
      cid: string
      path: Partial<Share.Entity.PathItem>[]
    }>({
      cid: defaultPid,
      path: defaultPath,
    })

    return new Promise<boolean>((resolve) => {
      let resolved = false
      let completed = false

      const instance = modal.open({
        title: '离线下载',
        closeOnBackdrop: true,
        history: true,
        size: 'lg',
        confirmOnEnter: false,
        onCancel: torrent.dispose,
        get showConfirm() { return !torrent.state.filename || torrent.state.phase === 'ready' || torrent.state.phase === 'submitting' },
        confirmText: '开始下载',
        actions: () => (
          <>
            <CloudDownloadDestination
              disabled={busy.value}
              path={directory.value.path}
              onSelectDirectory={() => picker(directory.value.cid, directory, signal)}
            />
            <CloudDownloadQuota surplus={quota.state?.surplus} count={quota.state?.count} />
          </>
        ),
        content: () => (
          <ToastContainer inDialog>
            <CloudDownload
              ref={cloudDownloadRef}
              disabled={busy.value}
              notice={notice.value}
              linkError={linkError.value}
              hasTorrent={!!torrent.state.filename}
              v-slots={{ torrent: () => (
                <TorrentDownload
                  state={torrent.state}
                  disabled={busy.value}
                  onSelect={(file: File) => {
                    if (input.value.trim())
                      return
                    linkError.value = ''
                    torrent.select(file)
                    void torrent.prepare(directory.value.cid, directory.value.path[directory.value.path.length - 1]?.name || ALL_FILES_LABEL)
                  }}
                  onRemove={() => torrent.select()}
                  onPrepare={() => torrent.prepare(directory.value.cid, directory.value.path[directory.value.path.length - 1]?.name || ALL_FILES_LABEL)}
                  onSelection={(value: number[]) => torrent.state.selected = value}
                  onName={(value: string) => torrent.state.savepath = value}
                />
              ) }}
              inputValue={input.value}
              onInput={(value) => {
                if (!torrent.state.filename) {
                  linkError.value = ''
                  input.value = value
                }
              }}
              onOpenMagnetSettings={() => {
                void instance.closed.then(() => openPreferences(['offline']))
                instance.close()
              }}
            />
          </ToastContainer>
        ),
        onConfirm: async () => {
          if (signal?.aborted)
            return false
          const lines = input.value
            .split('\n')
            .map(url => url.trim())
          const parsed = lines.filter(url => url.length > 0)

          if (parsed.length === 0 && !torrent.state.filename) {
            linkError.value = '请输入下载链接或选择种子文件'
            reportError(linkError.value)
            return false
          }

          const invalid = lines.findIndex(url => url.length > 0 && !isDownloadLink(url))
          if (invalid !== -1) {
            linkError.value = `第 ${invalid + 1} 行下载链接格式不正确`
            reportError(linkError.value)
            return false
          }

          busy.value = true
          try {
            if (torrent.state.filename) {
              if (!await torrent.submit(directory.value.cid))
                return false
              if (signal?.aborted)
                return false
              completed = true
              notifyOfflineTasksChanged()
              flyOfflineBadge(1)
              torrent.select()
              notifySuccess('成功添加 1 个离线任务')
              void quota.execute()
            }
            if (parsed.length > 0) {
              const response = await submit(parsed, directory.value.cid)
              if (signal?.aborted)
                return false
              const result = feedback(response)
              if (result.kind === 'error') {
                reportError(result.message)
                return false
              }
              completed = true
              notifyOfflineTasksChanged()
              flyOfflineBadge(result.count)
              if (result.kind === 'partial') {
                notice.value = { type: 'warning', message: result.message }
                input.value = result.urls.join('\n')
                return false
              }
              notifySuccess(`成功添加 ${result.count} 个离线任务`)
            }
            if (resolved)
              return
            resolved = true
            resolve(true)
          }
          catch (failure) {
            const result = Core.toDrive115Error(failure)
            reportError(failure instanceof SyntaxError || result.cause instanceof SyntaxError
              ? '服务器返回了无法识别的响应，请稍后重试'
              : `添加离线任务失败：${result.message}`)
            return false
          }
          finally {
            busy.value = false
          }
        },
      })

      const cancel = () => {
        torrent.dispose()
        instance.close()
      }
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted)
        cancel()
      void instance.closed.then(() => {
        signal?.removeEventListener('abort', cancel)
        torrent.dispose()
        if (resolved)
          return
        resolved = true
        resolve(completed)
      }, () => {
        signal?.removeEventListener('abort', cancel)
        torrent.dispose()
        if (resolved)
          return
        resolved = true
        resolve(completed)
      })
    })
  }

  return {
    cloudDownload,
  }
}
