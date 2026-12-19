import type { Share } from '@115master/drive115'
import type { CloudDownloadNotice } from '@/components/CloudDownload/CloudDownload'
import type { TransferTarget } from '@/components/TransferDestination/target'
import { Core } from '@115master/drive115'
import { Button, flyBadge, resolveDialogOrigin, useToast } from '@115master/ui'
import { computed, ref, shallowRef } from 'vue'
import { useAppModal } from '@/app/modal'
import {
  CloudDownload,
  useFileBrowserDialog,
} from '@/components'
import CloudDownloadDestination from '@/components/CloudDownload/CloudDownloadDestination'
import CloudDownloadQuota from '@/components/CloudDownload/CloudDownloadQuota'
import TorrentDownload from '@/components/CloudDownload/TorrentDownload'
import { notifyOfflineTasksChanged } from '@/components/OfflineTasks/runtime'
import { snapshotTarget } from '@/components/TransferDestination/target'
import { ALL_FILES_LABEL } from '@/constants'
import { useOfflineQuotaPackageInfoStore } from '@/store/offlineQuotaPackageInfo'
import { destinationIssue } from '@/transfers/destination'
import { writeDenied } from '@/transfers/writeDenied'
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

  async function legacyDirectory(pid: string, path: Share.Entity.PathItem[]) {
    if (pid && pid !== '0')
      return { cid: pid, path: path.map(item => item.cid === '0' ? { ...item, name: ALL_FILES_LABEL } : item) }

    const target = (await drive115.offline.getOfflineDownloadPath().catch(() => undefined))?.data?.[0]
    const root = { cid: '0', name: ALL_FILES_LABEL }
    if (!target?.file_id || target.file_id === '0')
      return { cid: '0', path: [root] }
    return { cid: target.file_id, path: [root, { cid: target.file_id, name: target.file_name }] }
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
    target: string | TransferTarget = '',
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
    const retryError = ref('')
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
    const quota = useOfflineQuotaPackageInfoStore()

    const entry = typeof target === 'string' ? undefined : snapshotTarget(target)
    const blocked = shallowRef(entry?.blocked)
    const initial = shallowRef<{ cid: string, path: Path } | null | undefined>(typeof target === 'string' ? await legacyDirectory(target, path) : entry?.directory)
    if (signal?.aborted)
      return false

    const selected = shallowRef<{ cid: string, path: Path }>()
    const directoryError = ref('')
    const directory = computed(() => directoryError.value ? undefined : selected.value ?? initial.value)
    function reportError(message: string, code?: number) {
      if (signal?.aborted)
        return
      if (typeof target !== 'string' && busy.value && writeDenied(message, code) && directory.value) {
        rejectDirectory(directory.value.cid, message)
        return
      }
      if (typeof target !== 'string' && busy.value)
        retryError.value = message
      else
        notice.value = { type: 'error', message }
    }
    const torrent = useTorrentDownload({ onError: reportError })
    const ready = computed(() => !torrent.state.filename || torrent.state.phase === 'ready' || torrent.state.phase === 'submitting')
    const canSubmit = computed(() => !!directory.value && (!entry || !!torrent.state.filename || !!input.value.trim()))

    function rejectDirectory(cid: string, message: string) {
      directoryError.value = message
      blocked.value = { cid, message }
      if (initial.value?.cid === cid)
        initial.value = undefined
    }

    function choose(value?: { cid: string, path: Path }) {
      if (value && value.cid === blocked.value?.cid)
        return
      if (entry && value && value.cid === initial.value?.cid) {
        initial.value = value
        selected.value = undefined
      }
      else {
        selected.value = value
      }
      directoryError.value = ''
      retryError.value = ''
    }

    async function picker() {
      const result = await fileBrowser.pick({
        intent: 'save',
        initialCid: directory.value?.cid ?? '0',
        transfer: !!entry,
        blocked: blocked.value,
        signal,
      })
      if (result && !signal?.aborted)
        choose(result)
    }

    function prepare() {
      const folder = directory.value
      if (folder)
        void torrent.prepare(folder.cid, folder.path[folder.path.length - 1]?.name || ALL_FILES_LABEL)
    }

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
        get showConfirm() { return ready.value && canSubmit.value },
        confirmText: () => retryError.value ? '重试' : '开始下载',
        actions: () => (
          <>
            <CloudDownloadDestination
              disabled={busy.value}
              path={directory.value?.path ?? []}
              source={entry?.source}
              manual={!!selected.value}
              error={directory.value ? undefined : directoryError.value || entry?.error}
              onSelectDirectory={picker}
              onReset={entry && initial.value && selected.value && !directoryError.value ? () => choose() : undefined}
            />
            {retryError.value && <p role="alert" class="bg-error/10 text-error w-full rounded-lg p-2 text-sm">{`${retryError.value}。已保留内容和目录，请重试。`}</p>}
            {ready.value && !canSubmit.value && (
              <Button class="order-last sm:rounded-lg" color="primary" variant="solid" disabled>开始下载</Button>
            )}
            <CloudDownloadQuota surplus={quota.state?.surplus} count={quota.state?.count} />
          </>
        ),
        content: () => (
          <CloudDownload
            ref={cloudDownloadRef}
            disabled={busy.value}
            notice={notice.value}
            linkError={linkError.value}
            hasTorrent={!!torrent.state.filename}
            v-slots={{ torrent: () => (
              <TorrentDownload
                state={torrent.state}
                disabled={busy.value || !directory.value}
                onSelect={(file: File) => {
                  if (input.value.trim() || !directory.value)
                    return
                  linkError.value = ''
                  torrent.select(file)
                  prepare()
                }}
                onRemove={() => torrent.select()}
                onPrepare={prepare}
                onSelection={(value: number[]) => torrent.state.selected = value}
                onName={(value: string) => torrent.state.savepath = value}
              />
            ) }}
            inputValue={input.value}
            onInput={(value) => {
              if (!torrent.state.filename) {
                linkError.value = ''
                retryError.value = ''
                input.value = value
              }
            }}
          />
        ),
        onConfirm: async () => {
          const folder = directory.value
          if (signal?.aborted || !folder)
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

          retryError.value = ''
          busy.value = true
          try {
            if (entry) {
              const issue = await destinationIssue(entry.source, folder.cid, folder.path.map(item => item.name).join(' / '), signal)
              if (signal?.aborted || resolved)
                return false
              if (issue) {
                if (issue.kind === 'retry')
                  retryError.value = issue.message
                else if (issue.kind === 'denied')
                  rejectDirectory(folder.cid, issue.message)
                else
                  directoryError.value = issue.message
                return false
              }
            }
            if (torrent.state.filename) {
              if (!await torrent.submit(folder.cid))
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
              const response = await submit(parsed, folder.cid)
              if (signal?.aborted)
                return false
              const result = feedback(response)
              if (result.kind === 'error') {
                reportError(result.message, response.code)
                return false
              }
              completed = true
              notifyOfflineTasksChanged()
              flyOfflineBadge(result.count)
              if (result.kind === 'partial') {
                notice.value = { type: 'warning', message: result.message }
                input.value = result.urls.join('\n')
                if (entry && writeDenied(result.message, response.code))
                  rejectDirectory(folder.cid, result.message)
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
            if (signal?.aborted || resolved)
              return false
            const result = Core.toDrive115Error(failure)
            reportError(failure instanceof SyntaxError || result.cause instanceof SyntaxError
              ? '服务器返回了无法识别的响应，请稍后重试'
              : `添加离线任务失败：${result.message}`, result.code)
            return false
          }
          finally {
            busy.value = false
          }
        },
      })

      const cancel = () => {
        input.value = ''
        initial.value = undefined
        selected.value = undefined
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
