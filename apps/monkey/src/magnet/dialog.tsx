import type { SubmitGuard, SubmitResult } from './service'
import type { MagnetTheme } from './theme'
import type { CloudDownloadNotice } from '@/components/CloudDownload/CloudDownload'
import type { FileBrowserPathSelection } from '@/components/FileBroswer/openFileBrowserDialog'
import { createModalService, createToastService, DndRoot, ModalHost, PopupHost, privateFileTextKey, provideToastService, ToastHost } from '@115master/ui'
import { createApp, ref, shallowRef } from 'vue'
import CloudDownload from '@/components/CloudDownload/CloudDownload'
import cloudDownloadStyles from '@/components/CloudDownload/CloudDownload.css?inline'
import CloudDownloadDestinationCard from '@/components/CloudDownload/CloudDownloadDestinationCard'
import { createLocationCatalog } from '@/components/FileBroswer/locations/locationCatalog'
import {
  createDefaultLocationSource,
  createRecentLocationSource,
  createRootLocationSource,
  createShortcutLocationSource,
  shareOfflineDownloadPath,
} from '@/components/FileBroswer/locations/locationSources'
import { openFileBrowserDialog } from '@/components/FileBroswer/openFileBrowserDialog'
import filePathStyles from '@/components/FilePath/FilePath.css?inline'
import { useStackNav } from '@/hooks/useDriveNav/useStackNav'
import { isDownloadLink } from '@/utils/downloadLink'
import dialogHostStyles from './dialog-host.css?inline'
import { hasActiveMagnetDialog, registerActiveMagnetDialog } from './dialogState'
import { dismissStaticMagnetToasts, feedback, toast, trackStaticToast } from './feedback'
import { createOffsiteFileBrowserRuntime } from './fileBrowserAdapter'
import { getNatives } from './natives'
import { registerOfflineMagnetIcons } from './offlineIcons'
import { PrivateField } from './PrivateField'
import { magnetService } from './service'
import { applyShadowStyles, isolateHostElement } from './styles'

export interface OpenDialogOptions {
  guard?: SubmitGuard
  onClose?: (result?: { uid: string, destination: string, accepted: boolean }) => void
  theme?: MagnetTheme
  uid?: string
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
    return options.onClose?.()

  // 打开选目录弹窗前清理旧的静态警告/重复提示 Toast，保留仍在进行中的加载回执
  dismissStaticMagnetToasts()
  registerOfflineMagnetIcons()

  const natives = getNatives()
  const host = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
  const controller = new natives.AbortController()
  const { signal } = controller
  let app: ReturnType<typeof createApp> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let completed: Parameters<NonNullable<OpenDialogOptions['onClose']>>[0]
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
    options.onClose?.(completed)
  }

  try {
    isolateHostElement(host, options.theme)
    const shadow = natives.call.call(natives.attachShadow, host, { mode: 'closed' }) as ShadowRoot
    applyShadowStyles(shadow, [dialogHostStyles, cloudDownloadStyles, filePathStyles])
    const mountRoot = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
    mountRoot.setAttribute('data-theme', options.theme ?? 'light')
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
          toast(options.theme).error('下载窗口异常关闭，请重试')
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
          <DndRoot>
            <PopupHost>
              <ModalHost service={modal}>
                <ToastHost service={dialogToast} hostIsolated />
              </ModalHost>
            </PopupHost>
          </DndRoot>
        )
      },
    })

    app.config.errorHandler = (error) => {
      close()
      try {
        toast(options.theme).error('下载窗口异常关闭，请重试')
      }
      catch {}
      options.onFault?.(error, true)
    }

    app.provide(privateFileTextKey, true)
    app.mount(mountRoot)

    let sessionUid: string | undefined
    let accountRequest: Promise<string | null> | undefined

    function ensureAccount(): Promise<string | null> {
      if (!live())
        return Promise.resolve(null)
      if (!accountRequest) {
        accountRequest = magnetService.account().then((uid) => {
          if (!live())
            return null
          if ((options.uid && uid !== options.uid) || (sessionUid && uid !== sessionUid)) {
            close()
            trackStaticToast(toast(options.theme).warning(uid ? feedback.account[1] : feedback.login[1]))
            return null
          }
          if (uid)
            sessionUid = uid
          return uid
        }).finally(() => {
          accountRequest = undefined
        })
      }
      return accountRequest
    }

    async function verifyAccountForWrite(): Promise<'ok' | 'login' | 'switched' | 'error'> {
      try {
        const currentUid = await magnetService.account()
        if (!currentUid)
          return 'login'
        if ((options.uid && currentUid !== options.uid) || (sessionUid && currentUid !== sessionUid))
          return 'switched'
        sessionUid = currentUid
        return 'ok'
      }
      catch {
        return 'error'
      }
    }

    const { runtime, prefs } = createOffsiteFileBrowserRuntime({
      ensureAccount,
      verifyAccountForWrite,
    })

    async function checkedFolders(load: typeof magnetService.recentFolders) {
      const uid = await ensureAccount()
      if (!uid)
        return []
      const folders = await load()
      return await ensureAccount() === uid ? folders : []
    }

    function createOffsiteLocations() {
      const sharedOffline = shareOfflineDownloadPath({
        async getOfflineDownloadPath() {
          const folders = await checkedFolders(magnetService.recentFolders)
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
          const folders = await checkedFolders(magnetService.shortcuts)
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

    async function pickFolder(initialCid: string, confirmText: string): Promise<FileBrowserPathSelection | null> {
      if (!live())
        return null
      const locations = createOffsiteLocations()
      const picked = await openFileBrowserDialog(
        {
          intent: 'save',
          initialCid,
          title: '选择保存位置',
          confirmText,
          emptyTitle: '没有子文件夹',
          signal,
        },
        {
          modal,
          runtime,
          locations,
          pageSize: prefs.pageSize,
          loadMode: prefs.loadMode,
          createNav: ({ defaultCid }) => useStackNav(defaultCid),
        },
      ).catch(() => false as const)

      if (!live() || !picked || 'fc' in picked || !await ensureAccount())
        return null
      return picked
    }

    async function openBatchDownload(initialSelection: FileBrowserPathSelection): Promise<void> {
      if (!live())
        return
      const directory = ref<FileBrowserPathSelection>(initialSelection)
      const input = ref(raw)
      const ready = ref(false)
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
        get showConfirm() { return ready.value },
        actions: () => (
          <CloudDownloadDestinationCard
            disabled={busy.value}
            path={directory.value.path}
            onSelectDirectory={() => void reselectFolder()}
          />
        ),
        content: () => (
          <CloudDownload
            disabled={busy.value || !ready.value}
            notice={notice.value}
            linkError={linkError.value}
            placeholder="支持 HTTP、HTTPS、FTP、磁力链和电驴链接，一行一个"
            v-slots={{
              field: () => (
                <PrivateField
                  label="下载链接"
                  value={input.value}
                  disabled={busy.value}
                  invalid={!!linkError.value}
                  placeholder="支持 HTTP、HTTPS、FTP、磁力链和电驴链接，一行一个"
                  onChange={(value: string) => {
                    linkError.value = ''
                    input.value = value
                  }}
                  onCancel={close}
                  onReady={() => { ready.value = true }}
                  onBlocked={() => {
                    ready.value = false
                    reportNotice('warning', '本站限制了安全输入，请在 115 内编辑链接。')
                  }}
                />
              ),
            }}
            inputValue={input.value}
            onInput={(value) => {
              linkError.value = ''
              input.value = value
            }}
          />
        ),
        onConfirm: async () => {
          if (!live() || busy.value || !ready.value)
            return false
          const urls = [...new Set(input.value.split('\n').map(line => line.trim()).filter(Boolean))]
          const invalid = urls.findIndex(url => !isDownloadLink(url))
          if (!urls.length || invalid >= 0) {
            linkError.value = urls.length ? `第 ${invalid + 1} 条链接格式有误` : '请输入下载链接'
            reportNotice('error', linkError.value)
            return false
          }
          const uid = sessionUid ?? await ensureAccount()
          if (!uid) {
            reportNotice('warning', feedback.login[1])
            return false
          }
          busy.value = true
          try {
            const reply = await magnetService.submitBatch(uid, directory.value.cid, urls, {
              beforeSubmit: id => live() ? options.guard?.beforeSubmit(id) : 'unknown',
            })
            if (!live())
              return false
            if (typeof reply === 'string') {
              if (reply === 'account') {
                close()
                return false
              }
              if ((reply === 'exists' || reply === 'duplicate') && urls.length === 1 && urls[0] === raw && options.onClose) {
                completed = { uid, destination: '', accepted: false }
                return
              }
              const [type, message] = feedback[reply]
              reportNotice(type === 'error' ? 'error' : 'warning', message)
              return false
            }
            if (reply.failed.length > 0) {
              input.value = reply.failed.map(index => urls[index]).join('\n')
              reportNotice(reply.accepted > 0 || reply.exists > 0 ? 'warning' : 'error', summarizePartialFailure(reply, urls.length))
              return false
            }
            if (urls.length === 1 && urls[0] === raw && options.onClose) {
              completed = { uid, destination: directory.value.path.slice(-1)[0]?.name || '所选目录', accepted: reply.accepted === 1 }
              return
            }
            const summary = summarizeBatchToast(reply)
            try {
              trackStaticToast(toast(options.theme)[summary.type](summary.message))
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
