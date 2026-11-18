import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { ref } from 'vue'
import { useAppModal } from '@/app/modal'
import {
  CloudDownload,
  useFileBrowserDialog,
  useToast,
} from '@/components'
import CloudDownloadDestination from '@/components/CloudDownload/CloudDownloadDestination'
import CloudDownloadQuota from '@/components/CloudDownload/CloudDownloadQuota'
import TorrentDownload from '@/components/CloudDownload/TorrentDownload'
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
        close: false,
        completed: false,
        message: res.message || '添加离线任务失败',
        urls: [] as string[],
      }
    }

    const success = res.result.filter(r => r.state).length
    const total = res.result.length

    if (success === total) {
      toast.success(`成功添加 ${success} 个离线任务`)
      return { close: true, completed: true, message: '', urls: [] as string[] }
    }

    if (success > 0) {
      toast.success(`成功添加 ${success}/${total} 个离线任务`)
      const failed = res.result.filter(r => !r.state)
      return {
        close: false,
        completed: true,
        // r.error_msg: res.result[] 中的项是原始后端数据，未经 normalizeResponse 处理
        message: `部分任务添加失败：${summarizeErrors(failed.map(r => r.error_msg))}`,
        urls: failed.map(r => r.url),
      }
    }

    return {
      close: false,
      completed: false,
      // r.error_msg: res.result[] 中的项是原始后端数据，未经 normalizeResponse 处理
      message: `添加任务失败：${summarizeErrors(res.result.map(r => r.error_msg))}`,
      urls: [] as string[],
    }
  }

  /** 离线下载 */
  async function cloudDownload(pid: string = '', path: Share.Entity.PathItem[] = [], urls: string = '', signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted)
      return false
    const input = ref(urls)
    const busy = ref(false)
    const error = ref('')
    const torrent = useTorrentDownload()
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
        headerActions: () => <CloudDownloadQuota surplus={quota.state?.surplus} count={quota.state?.count} />,
        closeOnBackdrop: true,
        history: true,
        size: 'lg',
        confirmOnEnter: false,
        onCancel: torrent.dispose,
        get showConfirm() { return !torrent.state.filename || torrent.state.phase === 'ready' || torrent.state.phase === 'submitting' },
        confirmText: '开始下载',
        actions: () => (
          <CloudDownloadDestination
            disabled={busy.value}
            path={directory.value.path}
            onSelectDirectory={() => picker(directory.value.cid, directory, signal)}
          />
        ),
        content: () => (
          <CloudDownload
            disabled={busy.value}
            error={error.value || (!torrent.state.filename && !input.value.trim() ? torrent.state.error : '')}
            hasTorrent={!!torrent.state.filename}
            v-slots={{ torrent: () => (
              <TorrentDownload
                state={torrent.state}
                disabled={busy.value}
                onSelect={(file: File) => {
                  if (input.value.trim())
                    return
                  error.value = ''
                  torrent.select(file)
                  void torrent.prepare(directory.value.cid, directory.value.path[directory.value.path.length - 1]?.name || ALL_FILES_LABEL)
                }}
                onRemove={() => {
                  error.value = ''
                  torrent.select()
                }}
                onPrepare={() => torrent.prepare(directory.value.cid, directory.value.path[directory.value.path.length - 1]?.name || ALL_FILES_LABEL)}
                onSelection={(value: number[]) => torrent.state.selected = value}
                onName={(value: string) => torrent.state.savepath = value}
              />
            ) }}
            inputValue={input.value}
            onInput={(value) => {
              if (!torrent.state.filename) {
                error.value = ''
                input.value = value
              }
            }}
          />
        ),
        onConfirm: async () => {
          if (signal?.aborted)
            return false
          error.value = ''
          const lines = input.value
            .split('\n')
            .map(url => url.trim())
          const parsed = lines.filter(url => url.length > 0)

          if (parsed.length === 0 && !torrent.state.filename) {
            error.value = '请输入下载链接或选择种子文件'
            return false
          }

          const invalid = lines.findIndex(url => url.length > 0 && !isDownloadLink(url))
          if (invalid !== -1) {
            error.value = `第 ${invalid + 1} 行下载链接格式不正确，请输入 HTTP、HTTPS、FTP、磁力链或电驴链接`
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
              torrent.select()
              toast.success('成功添加 1 个离线任务')
              void quota.execute()
            }
            if (parsed.length > 0) {
              const response = await submit(parsed, directory.value.cid)
              if (signal?.aborted)
                return false
              const result = feedback(response)
              completed ||= result.completed
              if (!result.close) {
                error.value = result.message
                if (result.urls.length > 0)
                  input.value = result.urls.join('\n')
                return false
              }
            }
            if (resolved)
              return
            resolved = true
            resolve(true)
          }
          catch (failure) {
            const result = Core.toDrive115Error(failure)
            error.value = failure instanceof SyntaxError || result.cause instanceof SyntaxError
              ? '服务器返回了无法识别的响应，请稍后重试'
              : `添加离线任务失败: ${result.message}`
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
