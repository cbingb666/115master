import { Button, FieldGroup, useToast } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { directoryKey, origin115, probeEvent, probePath, randomId, stateEvent, validCid, version } from '@/magnetHelper/channel'
import { drive115 } from '@/utils/drive115Instance'

interface State {
  release: string
  supported: boolean
  version: number
}

async function account() {
  const result = await drive115.user.getUserAq().catch(() => null)
  const uid = String(result?.data?.uid)
  return result?.state && !result.code && /^[1-9]\d*$/.test(uid) ? uid : undefined
}

export default defineComponent({
  name: 'MagnetPreferences',
  setup() {
    const installer = import.meta.env.MAGNET_INSTALL_URL
    const archive = installer?.startsWith('data:application/zip;base64,')
    const instructions = archive
      ? 'PR 测试版附带同版本助手。请在脚本猫 1.5.2 或更高版本的管理面板「工具」中导入 ZIP 并确认安装，返回本页会自动检测。'
      : '使用桌面 Chrome 和脚本猫 1.5.2 或更高版本安装助手，返回本页会自动检测。'
    const state = ref<State>()
    const checking = ref(true)
    const picker = useFileBrowserDialog()
    const toast = useToast()
    const custom = ref<string | null>(null)
    const label = ref('')
    const busy = ref(false)
    let uid: string | undefined
    let generation = 0
    async function refresh() {
      const seq = ++generation
      const current = await account()
      if (seq !== generation)
        return
      uid = current
      custom.value = uid ? localStorage.getItem(directoryKey(uid)) : null
      label.value = uid ? '跟随当前账号的云下载目录' : '请先登录 115'
      const cid = custom.value
      if (cid === null)
        return
      label.value = '正在核对目录…'
      const result = validCid(cid) && await drive115.file.getFiles({ aid: 1, cid, offset: 0, limit: 1, show_dir: 1 }).catch(() => null)
      if (seq !== generation)
        return
      const last = result && result.state && result.path?.[result.path.length - 1]
      label.value = last && String(last.cid) === cid ? cid === '0' ? '全部文件' : last.name : '目录不可用，请重新选择或恢复默认'
    }
    async function change(reset: boolean) {
      const owner = uid
      if (busy.value || !owner)
        return
      busy.value = true
      try {
        const selection = !reset && await picker.pick({ intent: 'save', initialCid: '0' })
        if (!reset && !selection)
          return
        if (owner !== await account()) {
          toast.warning('登录账号已改变，请重新选择')
          return
        }
        if (selection)
          localStorage.setItem(directoryKey(owner), selection.cid)
        else
          localStorage.removeItem(directoryKey(owner))
      }
      catch {
        toast.error('未能更新一键下载目录')
      }
      finally {
        busy.value = false
        void refresh()
      }
    }

    let deadline: ReturnType<typeof setTimeout>
    let retry: ReturnType<typeof setTimeout>
    let frame: HTMLIFrameElement | undefined
    let nonce = ''
    function clear() {
      clearTimeout(deadline)
      clearTimeout(retry)
      frame?.remove()
      frame = undefined
    }
    function update(data: State) {
      if (typeof data?.release !== 'string' || !/^\d+\.\d+\.\d[\w.-]{0,80}$/.test(data.release)
        || typeof data.supported !== 'boolean' || !Number.isInteger(data.version)) {
        return
      }
      state.value = data
      checking.value = false
      clear()
    }
    function samePage(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string' || event.detail.length > 250)
        return
      try {
        update(JSON.parse(event.detail))
      }
      catch {}
    }
    function freshPage(event: MessageEvent) {
      if (frame && event.origin === origin115 && event.source === frame.contentWindow && event.data?.nonce === nonce)
        update(event.data)
    }
    let followUntil = Date.now() + 120000
    function check(quiet = false) {
      clear()
      if (!quiet) {
        followUntil = Date.now() + 120000
        void refresh()
        checking.value = true
      }
      deadline = setTimeout(() => {
        state.value = undefined
        checking.value = false
        clear()
        // 部分脚本管理器安装窗口关闭后不会触发页面 focus。
        if (Date.now() < followUntil)
          retry = setTimeout(() => !document.hidden && check(true), 2400)
      }, 2000)
      // 安装前打开的文档没有助手。用同源新文档探测，响应只用于展示。
      retry = setTimeout(() => {
        nonce = randomId()
        frame = document.createElement('iframe')
        frame.hidden = true
        frame.src = origin115 + probePath + nonce
        document.body.append(frame)
      }, 150)
      document.dispatchEvent(new Event(probeEvent))
    }
    function returned() {
      if (!document.hidden)
        check()
    }
    onMounted(() => {
      document.addEventListener(stateEvent, samePage)
      window.addEventListener('message', freshPage)
      window.addEventListener('focus', returned)
      document.addEventListener('visibilitychange', returned)
      check()
    })
    onBeforeUnmount(() => {
      generation++
      clear()
      window.removeEventListener('message', freshPage)
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
      document.removeEventListener(stateEvent, samePage)
    })
    return () => {
      const current = state.value
      const incompatible = current && current.version !== version
      const guide = !current || incompatible
      const status = checking.value ? '正在检测…' : !current ? '未检测到助手' : incompatible ? '版本不兼容' : !current.supported ? '当前环境不支持直提' : '已安装'
      return (
        <FieldGroup label="磁力助手">
          <div class="flex flex-col gap-3 p-4 text-sm">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <strong class="font-medium">
                115Master Magnet Helper
                {current && ` v${current.release}`}
              </strong>
              <span class="ui-text-muted text-xs" role="status">{status}</span>
            </div>
            {!checking.value && (
              <>
                <p class="ui-text-muted leading-relaxed">
                  {guide
                    ? instructions
                    : !current.supported
                        ? '请使用脚本猫 1.5.2 或更高版本。'
                        : '在网页上点击 Magnet 或 ED2K 链接即可一键下载。选择位置下载时可编辑和追加链接，所选目录仅本次生效。'}
                </p>
                <div class="flex flex-wrap items-center gap-2">
                  {guide && (installer
                    ? archive
                      ? <a class="btn btn-primary btn-sm" href={installer} download="115master-magnet.zip">下载助手 ZIP</a>
                      : <a class="btn btn-primary btn-sm" href={installer} target="_blank" rel="noopener noreferrer">下载安装</a>
                    : <span class="ui-text-muted text-xs">当前构建未提供安装地址</span>)}
                  <Button size="sm" onClick={() => check()}>重新检测</Button>
                </div>
                {!guide && current.supported && (
                  <>
                    <strong class="font-medium">一键下载目录</strong>
                    <span class="ui-text-muted wrap-anywhere">{label.value}</span>
                    <div class="flex flex-wrap gap-2">
                      <Button size="sm" disabled={!uid || busy.value} onClick={() => change(false)}>选择目录</Button>
                      <Button size="sm" disabled={custom.value === null || busy.value} onClick={() => change(true)}>恢复默认</Button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </FieldGroup>
      )
    }
  },
})
