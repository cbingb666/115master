import type { Listing } from './channel'
import { provideToastService } from '@115master/ui'
import { createApp, onMounted, ref, shallowRef } from 'vue'
import CloudDownload from '@/components/CloudDownload/CloudDownload'
import FileBrowserLocations from '@/components/FileBroswer/locations/FileBrowserLocations'
import { isDownloadLink } from '@/utils/downloadLink'
import FolderIcon from '../icons/custom/folder.svg'
import styles from './download.css?inline'
import { feedback, toast } from './feedback'
import { available, exchange } from './transfer'

/** 目录名不放入可选取、查找的文本节点。 */
function folderName(name: string) {
  return <bdi data-folder={name} />
}

let open = false

/** 仅使用站内选择器的只读位置导航，不在资源页挂载网盘路由、缩略图、存储或文件操作。 */
export function chooseLocation(raw: string) {
  if (open || !available())
    return
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = styles
  const dialog = document.createElement('dialog')
  root.append(style, dialog)
  document.documentElement.append(host)
  const controller = new AbortController()
  const { signal } = controller
  const submitting = ref(false)
  const route = location.href
  const live = () => !signal.aborted && host.parentNode === document.documentElement && location.href === route
  function close() {
    if (signal.aborted)
      return
    controller.abort()
    dialog.close()
    host.remove()
    open = false
  }
  dialog.oncancel = (event) => {
    event.preventDefault()
    if (!submitting.value)
      close()
  }
  window.addEventListener('pagehide', close, { signal })
  let down: { x: number, y: number, button: HTMLButtonElement | null } | undefined
  let keyboard: EventTarget | null = null
  dialog.onpointerdown = (e) => {
    down = e.isTrusted && e.button === 0 && e.target instanceof Element ? { x: e.clientX, y: e.clientY, button: e.target.closest('button') } : undefined
    keyboard = null
  }
  dialog.onkeydown = (e) => {
    keyboard = e.isTrusted && !e.repeat && (e.key === 'Enter' || e.key === ' ') ? e.target : null
  }
  dialog.addEventListener('click', (e) => {
    const button = e.target instanceof Element && e.target.closest('button')
    if (!button)
      return
    const rect = button.getBoundingClientRect()
    const trusted = e.detail
      ? down?.button === button && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6
      : keyboard === button && root.activeElement === button
    down = undefined
    keyboard = null
    if (e.detail > 1 || !live() || !trusted || !e.isTrusted || e.defaultPrevented || !document.hasFocus()
      || document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== host) {
      e.stopImmediatePropagation()
    }
  }, true)
  dialog.ondrop = e => e.preventDefault()
  dialog.ondragstart = e => e.preventDefault()
  const app = createApp({
    setup() {
      provideToastService(toast())
      const listing = shallowRef<Listing>()
      const loading = ref(false)
      const picking = ref(true)
      const input = ref(raw)
      const message = ref('')
      async function browse(cid = '0', offset = 0) {
        if (loading.value || submitting.value || !live())
          return
        loading.value = true
        message.value = ''
        const current = listing.value
        const reply = await exchange({ kind: 'list', cid, offset, uid: current?.uid })
        loading.value = false
        if (!live())
          return
        if (typeof reply === 'string' || !('folders' in reply)) {
          message.value = typeof reply === 'string' ? feedback[reply][1] : '读取目录失败'
          return
        }
        if (offset && current)
          reply.folders = current.folders.concat(reply.folders)
        listing.value = reply
      }
      async function submit() {
        const current = listing.value
        if (!current || submitting.value || !live() || picking.value)
          return
        const urls = [...new Set(input.value.split('\n').map(line => line.trim()).filter(Boolean))]
        const invalid = urls.findIndex(url => !isDownloadLink(url))
        if (!urls.length || invalid >= 0) {
          message.value = urls.length ? `第 ${invalid + 1} 条下载链接格式不正确` : '请输入下载链接'
          return
        }
        message.value = ''
        submitting.value = true
        const reply = await exchange({ kind: 'submit', uid: current.uid, cid: current.path[current.path.length - 1]!.cid, urls })
        submitting.value = false
        if (!live())
          return
        if (typeof reply === 'string') {
          message.value = feedback[reply][1]
        }
        else if ('accepted' in reply) {
          if (reply.failed.length) {
            input.value = reply.failed.map(index => urls[index]).join('\n')
            message.value = `已受理 ${reply.accepted}/${urls.length} 个离线任务，已保留失败链接`
          }
          else {
            close()
            toast().success(`已受理 ${reply.accepted} 个离线任务，下载进度请查看任务列表`)
          }
        }
      }
      onMounted(() => browse())
      return () => {
        const current = listing.value
        const target = current?.path[current.path.length - 1]
        const busy = loading.value || submitting.value
        return (
          <>
            <header>
              <strong>{picking.value ? '保存到' : '离线下载'}</strong>
              <small>115Master · 仅本次使用</small>
            </header>
            {picking.value
              ? (
                  <main>
                    {current && target && (
                      <>
                        <div class="path">
                          {current.path.map(part => <button key={part.cid} disabled={busy} onClick={() => browse(part.cid)}>{folderName(part.name)}</button>)}
                        </div>
                        <FileBrowserLocations
                          key={target.cid}
                          activeCid={target.cid}
                          variant="rail"
                          groups={[{ key: 'folders', label: '子文件夹', state: 'ready', order: 1, items: current.folders.map(f => ({ key: f.cid, cid: f.cid, label: f.name })) }]}
                          v-slots={{ label: ({ label }: { label: string }) => (
                            <>
                              <FolderIcon />
                              {folderName(label)}
                            </>
                          ) }}
                          onOpen={cid => browse(cid)}
                        />
                        {!current.folders.length && <p>没有子文件夹，可保存到这里</p>}
                        {current.nextOffset !== undefined && <button disabled={busy} onClick={() => browse(target.cid, current.nextOffset)}>加载更多</button>}
                      </>
                    )}
                    {loading.value && <p>正在读取目录…</p>}
                  </main>
                )
              : (
                  <>
                    <CloudDownload
                      inputValue={input.value}
                      disabled={busy}
                      onInput={(value) => {
                        message.value = ''
                        input.value = value
                      }}
                    />
                    <button class="destination" disabled={busy} onClick={() => picking.value = true}>
                      <FolderIcon />
                      <span>保存到</span>
                      {current && folderName(current.path.map(f => f.name).join(' / '))}
                    </button>
                  </>
                )}
            {message.value && <p role="alert">{message.value}</p>}
            <footer>
              <button disabled={submitting.value} onClick={close}>取消</button>
              {picking.value
                ? <button key="choose" disabled={busy || !target || !!message.value} onClick={() => picking.value = false}>保存到此目录</button>
                : <button key="submit" disabled={busy} onClick={submit}>{submitting.value ? '正在提交…' : '开始下载'}</button>}
            </footer>
          </>
        )
      }
    },
  })
  app.mount(dialog)
  dialog.showModal()
  open = true
  const timer = setInterval(() => {
    if (!live())
      close()
  }, 300)
  signal.addEventListener('abort', () => {
    clearInterval(timer)
    app.unmount()
  })
}
