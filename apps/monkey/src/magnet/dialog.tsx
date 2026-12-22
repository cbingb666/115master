import type { SubmitResult } from './service'
import type { CloudDownloadNotice } from '@/components/CloudDownload/CloudDownload'
import type { FolderPickerSelection } from '@/components/FileBroswer/FolderPickerPanel'
import { createModalService, createToastService, ModalHost, PopupHost, provideToastService, ToastHost } from '@115master/ui'
import { createApp, ref, shallowRef } from 'vue'
import CloudDownload from '@/components/CloudDownload/CloudDownload'
import CloudDownloadDestinationCard from '@/components/CloudDownload/CloudDownloadDestinationCard'
import FolderPickerPanel from '@/components/FileBroswer/FolderPickerPanel'
import { createLocationCatalog } from '@/components/FileBroswer/locations/locationCatalog'
import {
  createDefaultLocationSource,
  createRecentLocationSource,
  createRootLocationSource,
  createShortcutLocationSource,
  shareOfflineDownloadPath,
} from '@/components/FileBroswer/locations/locationSources'
import { isDownloadLink } from '@/utils/downloadLink'
import dialogHostStyles from './dialog-host.css?inline'
import { hasActiveMagnetDialog, registerActiveMagnetDialog } from './dialogState'
import { dismissStaticMagnetToasts, feedback, toast, trackStaticToast } from './feedback'
import { getNatives } from './natives'
import { registerOfflineMagnetIcons } from './offlineIcons'
import { magnetService } from './service'
import { applyShadowStyles, isolateHostElement } from './styles'

export interface OpenDialogOptions {
  onFault?: (error: unknown, fatal: boolean) => void
}

function summarizeBatchToast(reply: SubmitResult): { type: 'success' | 'info', message: string } {
  if (reply.accepted === 0 && reply.exists > 0) {
    return {
      type: 'info',
      message: reply.exists === 1 ? feedback.exists[1] : '这些任务已在离线列表中',
    }
  }
  if (reply.exists > 0) {
    return {
      type: 'success',
      message: `已添加 ${reply.accepted} 个任务，另有 ${reply.exists} 个已存在`,
    }
  }
  return {
    type: 'success',
    message: reply.accepted === 1 ? feedback.accepted[1] : `已添加 ${reply.accepted} 个离线任务`,
  }
}

function summarizePartialFailure(reply: SubmitResult, total: number): string {
  if (reply.accepted > 0 && reply.exists > 0)
    return `已添加 ${reply.accepted} 个任务，${reply.exists} 个已存在，仅保留失败链接`
  if (reply.accepted > 0)
    return `已添加 ${reply.accepted}/${total} 个任务，仅保留失败链接`
  if (reply.exists > 0)
    return `有 ${reply.exists} 个任务已存在，仅保留失败链接`
  return reply.failureReason ? feedback[reply.failureReason][1] : feedback.rejected[1]
}

export function openMagnetDialog(raw: string, options: OpenDialogOptions = {}): void {
  if (hasActiveMagnetDialog())
    return

  // 打开选目录弹窗前清理旧的静态警告/重复提示 Toast，保留仍在进行中的加载回执
  dismissStaticMagnetToasts()
  registerOfflineMagnetIcons()

  const natives = getNatives()
  const host = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
  const controller = new natives.AbortController()
  const { signal } = controller
  let app: ReturnType<typeof createApp> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let unregisterDialog: (() => void) | undefined

  const close = () => {
    if (signal.aborted)
      return
    controller.abort()
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
    try {
      app?.unmount()
    }
    catch {}
    try {
      host.remove()
    }
    catch {}
    unregisterDialog?.()
    unregisterDialog = undefined
  }

  try {
    isolateHostElement(host)
    const shadow = natives.call.call(natives.attachShadow, host, { mode: 'closed' }) as ShadowRoot
    applyShadowStyles(shadow, dialogHostStyles)
    const mountRoot = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
    mountRoot.setAttribute('data-theme', 'light')
    mountRoot.className = 'text-base-content font-sans antialiased'
    shadow.append(mountRoot)
    document.documentElement.append(host)

    const route = location.href
    const live = () => !signal.aborted && location.href === route && host.parentNode === document.documentElement

    unregisterDialog = registerActiveMagnetDialog(close)
    for (const type of ['pagehide', 'popstate', 'hashchange'])
      natives.windowAddEventListener(type, close, { signal })

    const dialogToast = createToastService()
    const modal = createModalService({
      messages: {
        confirm: '确认',
        cancel: '取消',
        inputLabel: '输入',
        requiredError: '此项为必填。',
      },
      onError: (error) => {
        close()
        try {
          toast().error('下载窗口异常关闭，请重试')
        }
        catch {}
        options.onFault?.(error, true)
      },
    })

    app = createApp({
      name: 'MagnetModalRoot',
      setup() {
        provideToastService(dialogToast)
        return () => (
          <PopupHost>
            <ModalHost service={modal}>
              <ToastHost service={dialogToast} />
            </ModalHost>
          </PopupHost>
        )
      },
    })

    app.config.errorHandler = (error) => {
      close()
      try {
        toast().error('下载窗口异常关闭，请重试')
      }
      catch {}
      options.onFault?.(error, true)
    }

    app.mount(mountRoot)

    let sessionUid: string | undefined

    function createOffsiteLocations() {
      const sharedOffline = shareOfflineDownloadPath({
        async getOfflineDownloadPath() {
          const folders = await magnetService.recentFolders()
          return {
            state: true,
            data: folders.map(folder => ({ file_id: folder.cid, file_name: folder.name })),
          }
        },
      })
      const shortcutStore = {
        items: [] as Array<{ id: string, name: string }>,
        error: null as Error | null,
        async load() {
          const folders = await magnetService.shortcuts()
          shortcutStore.items = folders.map(folder => ({ id: folder.cid, name: folder.name }))
        },
      }
      const catalog = createLocationCatalog([
        createRootLocationSource(),
        createDefaultLocationSource(sharedOffline),
        createShortcutLocationSource(shortcutStore),
        createRecentLocationSource(sharedOffline),
      ])
      void catalog.load()
      return catalog
    }

    async function pickFolder(initialCid: string, confirmText: string): Promise<FolderPickerSelection | null> {
      if (!live())
        return null
      const state = shallowRef<{ selection?: FolderPickerSelection, busy: boolean, error: string }>({
        busy: true,
        error: '',
      })
      const locations = createOffsiteLocations()
      let chosen: FolderPickerSelection | null = null

      const instance = modal.open({
        label: '选择保存位置',
        confirmText,
        showConfirm: true,
        showCancel: true,
        confirmOnEnter: false,
        closeOnBackdrop: true,
        size: 'xl',
        immersive: 'translucent',
        inset: false,
        initialFocus: '[data-file-browser-title]',
        content: () => (
          <FolderPickerPanel
            title="选择保存位置"
            initialCid={initialCid}
            emptyTitle="没有子文件夹"
            locations={locations}
            load={async (cid, offset) => {
              const reply = await magnetService.browseFolders(cid, offset, sessionUid)
              if (typeof reply === 'string') {
                if (reply === 'unknown')
                  return '目录读取失败，请重试'
                if (reply === 'directory')
                  return '目录不可用，请重新选择'
                return feedback[reply][1]
              }
              sessionUid = reply.uid
              return {
                path: reply.path,
                folders: reply.folders,
                nextOffset: reply.nextOffset,
              }
            }}
            onStateChange={(next) => {
              state.value = next
            }}
          />
        ),
        onConfirm: () => {
          if (!live() || state.value.busy || state.value.error || !state.value.selection)
            return false
          chosen = state.value.selection
        },
      })

      const outcome = await instance.closed.catch(() => null)
      if (!live() || !outcome || outcome.reason !== 'confirm')
        return null
      return chosen
    }

    async function openBatchDownload(initialSelection: FolderPickerSelection): Promise<void> {
      if (!live())
        return
      const directory = ref<FolderPickerSelection>(initialSelection)
      const input = ref(raw)
      const busy = ref(false)
      const linkError = ref('')
      const notice = shallowRef<CloudDownloadNotice>()

      function reportNotice(type: 'error' | 'warning', message: string) {
        notice.value = { type, message }
      }

      async function reselectFolder() {
        if (busy.value || !live())
          return
        const next = await pickFolder(directory.value.cid, '保存到此目录')
        if (next && live())
          directory.value = next
      }

      const instance = modal.open({
        title: '离线下载',
        closeOnBackdrop: true,
        size: 'lg',
        confirmOnEnter: false,
        confirmText: '开始下载',
        actions: () => (
          <CloudDownloadDestinationCard
            disabled={busy.value}
            path={directory.value.path}
            onSelectDirectory={() => void reselectFolder()}
          />
        ),
        content: () => (
          <CloudDownload
            disabled={busy.value}
            notice={notice.value}
            linkError={linkError.value}
            placeholder="每行一个链接，支持磁力、电驴、HTTP、HTTPS 和 FTP"
            textareaClass="font-mono break-all text-xs leading-relaxed"
            inputValue={input.value}
            onInput={(value) => {
              linkError.value = ''
              input.value = value
            }}
          />
        ),
        onConfirm: async () => {
          if (!live() || busy.value)
            return false
          const urls = [...new Set(input.value.split('\n').map(line => line.trim()).filter(Boolean))]
          const invalid = urls.findIndex(url => !isDownloadLink(url))
          if (!urls.length || invalid >= 0) {
            linkError.value = urls.length ? `第 ${invalid + 1} 条链接格式有误` : '请输入下载链接'
            reportNotice('error', linkError.value)
            return false
          }
          if (!sessionUid) {
            reportNotice('warning', feedback.account[1])
            return false
          }
          busy.value = true
          try {
            const reply = await magnetService.submitBatch(sessionUid, directory.value.cid, urls)
            if (!live())
              return false
            if (typeof reply === 'string') {
              const [type, message] = feedback[reply]
              reportNotice(type === 'error' ? 'error' : 'warning', message)
              return false
            }
            if (reply.failed.length > 0) {
              input.value = reply.failed.map(index => urls[index]).join('\n')
              reportNotice(reply.accepted > 0 || reply.exists > 0 ? 'warning' : 'error', summarizePartialFailure(reply, urls.length))
              return false
            }
            const summary = summarizeBatchToast(reply)
            try {
              trackStaticToast(toast()[summary.type](summary.message))
            }
            catch {}
          }
          catch {
            if (live())
              reportNotice('warning', feedback.unknown[1])
            return false
          }
          finally {
            if (live())
              busy.value = false
          }
        },
      })

      await instance.closed.catch(() => undefined)
    }

    timer = setInterval(() => {
      if (!live())
        close()
    }, 300)

    void (async () => {
      try {
        const picked = await pickFolder('0', '下一步')
        if (!picked || !live())
          return
        await openBatchDownload(picked)
      }
      finally {
        close()
      }
    })()
  }
  catch (error) {
    close()
    options.onFault?.(error, true)
  }
}
