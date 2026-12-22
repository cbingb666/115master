import type { Listing } from './service'
import { provideToastService } from '@115master/ui'
import { addIcon } from '@iconify/vue'
import { createApp, onMounted, ref, shallowRef } from 'vue'
import CloudDownload from '@/components/CloudDownload/CloudDownload'
import FileBrowserLocations from '@/components/FileBroswer/locations/FileBrowserLocations'
import FolderIcon from '@/icons/custom/folder.svg'
import { isDownloadLink } from '@/utils/downloadLink'
import { hasActiveMagnetDialog, registerActiveMagnetDialog } from './dialogState'
import styles from './download.css?inline'
import { dismissStaticMagnetToasts, feedback, toast, trackStaticToast } from './feedback'
import { getNatives } from './natives'
import { magnetService } from './service'
import { applyShadowStyles, isolateHostElement } from './styles'

// 离线注册剪贴板图标，避免严格 connect-src CSP 的第三方站点触发外部 Iconify 请求
addIcon('ion:clipboard-outline', {
  width: 512,
  height: 512,
  body: '<path fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="32" d="M336 64h32a48 48 0 0 1 48 48v320a48 48 0 0 1-48 48H144a48 48 0 0 1-48-48V112a48 48 0 0 1 48-48h32"/><rect width="160" height="64" x="176" y="32" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="32" rx="26.13" ry="26.13"/>',
})

export interface OpenDialogOptions {
  onFault?: (error: unknown, fatal: boolean) => void
}

/** 文件夹名由伪元素渲染，避免将网盘目录名暴露给页面文本选取或全局文本检索。 */
function folderName(name: string) {
  return <bdi data-folder={name} />
}

export function openMagnetDialog(raw: string, options: OpenDialogOptions = {}): void {
  if (hasActiveMagnetDialog())
    return

  // 打开选目录弹窗前清理旧的静态警告/重复提示 Toast，保留仍在进行中的加载回执
  dismissStaticMagnetToasts()

  const natives = getNatives()
  const host = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
  const controller = new natives.AbortController()
  const { signal } = controller
  let app: ReturnType<typeof createApp> | undefined
  let dialog: HTMLDialogElement | undefined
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
      if (dialog?.open)
        dialog.close()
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
    applyShadowStyles(shadow, styles)
    dialog = natives.call.call(natives.createElement, document, 'dialog') as HTMLDialogElement
    dialog.setAttribute('aria-label', '选择位置下载')
    shadow.append(dialog)
    document.documentElement.append(host)

    const route = location.href
    const live = () => !signal.aborted && location.href === route && host.parentNode === document.documentElement

    unregisterDialog = registerActiveMagnetDialog(close)
    for (const type of ['pagehide', 'popstate', 'hashchange'])
      natives.windowAddEventListener(type, close, { signal })
    natives.call.call(natives.addEventListener, dialog, 'cancel', (e: Event) => {
      e.preventDefault()
      close()
    }, { signal })

    app = createApp({
      name: 'MagnetLocationDownload',
      setup() {
        provideToastService(toast())
        const listing = shallowRef<Listing>()
        const loading = ref(false)
        const submitting = ref(false)
        const picking = ref(true)
        const input = ref(raw)
        const message = ref('')

        async function browse(cid = '0', offset = 0) {
          if (loading.value || submitting.value || !live())
            return
          loading.value = true
          message.value = ''
          const current = listing.value
          try {
            const reply = await magnetService.browseFolders(cid, offset, current?.uid)
            if (!live())
              return
            if (typeof reply === 'string') {
              if (reply === 'unknown')
                message.value = '目录读取失败，请重试'
              else if (reply === 'directory')
                message.value = '目录不可用，请重新选择'
              else
                message.value = feedback[reply][1]
              return
            }
            if (offset > 0 && current)
              reply.folders = current.folders.concat(reply.folders)
            listing.value = reply
          }
          catch {
            if (live())
              message.value = '目录读取失败，请重试'
          }
          finally {
            if (live())
              loading.value = false
          }
        }

        async function submit() {
          const current = listing.value
          if (!current || submitting.value || !live() || picking.value)
            return
          const urls = [...new Set(input.value.split('\n').map(line => line.trim()).filter(Boolean))]
          const invalid = urls.findIndex(url => !isDownloadLink(url))
          if (!urls.length || invalid >= 0) {
            message.value = urls.length ? `第 ${invalid + 1} 条链接格式有误` : '请输入下载链接'
            return
          }
          message.value = ''
          submitting.value = true
          try {
            const targetCid = current.path[current.path.length - 1]!.cid
            const reply = await magnetService.submitBatch(current.uid, targetCid, urls)
            if (!live())
              return
            if (typeof reply === 'string') {
              message.value = feedback[reply][1]
            }
            else if (reply.failed.length) {
              input.value = reply.failed.map(index => urls[index]).join('\n')
              message.value = `已受理 ${reply.accepted}/${urls.length} 个任务，仅保留失败链接`
            }
            else {
              close()
              const text = reply.accepted === 1 ? '已受理离线任务' : `已受理 ${reply.accepted} 个离线任务`
              trackStaticToast(toast().success(text))
            }
          }
          catch {
            if (live())
              message.value = feedback.unknown[1]
          }
          finally {
            if (live())
              submitting.value = false
          }
        }

        onMounted(() => {
          void browse()
        })

        return () => {
          const current = listing.value
          const target = current?.path[current.path.length - 1]
          const busy = loading.value || submitting.value
          return (
            <>
              <header>
                <strong>{picking.value ? '选择保存位置' : '离线下载'}</strong>
              </header>
              {picking.value
                ? (
                    <main>
                      {current && target && (
                        <>
                          <div class="path">
                            {current.path.map(part => (
                              <button key={part.cid} type="button" disabled={busy} onClick={() => void browse(part.cid)}>
                                {folderName(part.name)}
                              </button>
                            ))}
                          </div>
                          <FileBrowserLocations
                            key={target.cid}
                            activeCid={target.cid}
                            variant="rail"
                            groups={[{
                              key: 'folders',
                              label: '子文件夹',
                              state: 'ready',
                              order: 1,
                              items: current.folders.map(f => ({ key: f.cid, cid: f.cid, label: f.name })),
                            }]}
                            v-slots={{
                              label: ({ label }: { label: string }) => (
                                <>
                                  <FolderIcon />
                                  {folderName(label)}
                                </>
                              ),
                            }}
                            onOpen={cid => void browse(cid)}
                          />
                          {!current.folders.length && <p>没有子文件夹</p>}
                          {current.nextOffset !== undefined && (
                            <button type="button" disabled={busy} onClick={() => void browse(target.cid, current.nextOffset)}>
                              加载更多
                            </button>
                          )}
                        </>
                      )}
                      {loading.value && <p>正在读取目录…</p>}
                    </main>
                  )
                : (
                    <>
                      <CloudDownload
                        inputValue={input.value}
                        placeholder="每行一个链接，支持磁力、电驴、HTTP、HTTPS 和 FTP"
                        disabled={busy}
                        onInput={(value) => {
                          message.value = ''
                          input.value = value
                        }}
                      />
                      <button type="button" class="destination" disabled={busy} onClick={() => { picking.value = true }}>
                        <FolderIcon />
                        <span>保存到</span>
                        {current && folderName(current.path.map(f => f.name).join(' / '))}
                      </button>
                    </>
                  )}
              {message.value && <p role="alert">{message.value}</p>}
              <footer>
                <button type="button" disabled={submitting.value} onClick={close}>取消</button>
                {picking.value
                  ? (
                      <button
                        key="choose"
                        type="button"
                        disabled={busy || !target || !!message.value}
                        onClick={() => { picking.value = false }}
                      >
                        下一步
                      </button>
                    )
                  : (
                      <button key="submit" type="button" disabled={busy} onClick={() => void submit()}>
                        {submitting.value ? '正在提交…' : '开始下载'}
                      </button>
                    )}
              </footer>
            </>
          )
        }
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

    app.mount(dialog)
    dialog.showModal()
    timer = setInterval(() => {
      if (!live())
        close()
    }, 300)
  }
  catch (error) {
    close()
    options.onFault?.(error, true)
  }
}
